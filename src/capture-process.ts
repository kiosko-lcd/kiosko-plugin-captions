/**
 * Opening the capture: the program chosen in capture.ts, its standard output
 * read as it comes (a pipe, in memory), stopped with SIGTERM the moment
 * captions should stop. Or, for tests and demos, a recording played as if it
 * were the microphone: `KIOSKO_CAPTIONS_FAKE_CAPTURE=/path/to/speech.wav`
 * (16 kHz mono 16-bit), at real speed, then silence (or again, with
 * `KIOSKO_CAPTIONS_FAKE_LOOP=1`). The fake capture reads that file; it
 * never writes one.
 */
import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { captureCommand, listCommands, parseFfmpegDevices, parsePactlSources, parsePwDump, RATE, type CaptureSpec, type Command, type Platform } from './capture.ts';
import type { Spawn } from './engine.ts';
import type { AudioDevice } from './types.ts';
import { pcmOf } from './wav.ts';

export interface Capture {
  /** What runs, for the log: `pw-record`, `file speech.wav`. */
  what: string;
  /** Bytes of s16le mono at 16 kHz. */
  onData(cb: (b: Uint8Array) => void): void;
  /** It ended by itself (the device went away, the program failed). */
  onExit(cb: (why: string) => void): void;
  /** Closes it now. */
  stop(): void;
}

/** The real one: a program with its output on a pipe. */
export function spawnCapture(c: Command, path: string, spawn: Spawn): Capture {
  const child: ChildProcess = spawn(path, c.args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  let stopped = false;
  child.stderr?.on('data', (b: Buffer) => (tail = (tail + b.toString('utf8')).slice(-600)));
  const exitCbs: ((why: string) => void)[] = [];
  const done = (why: string) => {
    if (stopped) return;
    stopped = true;
    for (const cb of exitCbs) cb(why);
  };
  child.once('error', (e) => done(`${c.cmd}: ${e.message}`));
  child.once('exit', (code, sig) => done(`${c.cmd} ended (${sig ?? `code ${code}`})${tail.trim() ? `: ${tail.trim().split(/\r?\n/).at(-1)}` : ''}`));
  return {
    what: c.cmd,
    onData: (cb) => void child.stdout?.on('data', (b: Buffer) => cb(b)),
    onExit: (cb) => void exitCbs.push(cb),
    stop() {
      stopped = true;
      child.stdout?.destroy();
      try {
        child.kill('SIGTERM');
      } catch {
        /* gone */
      }
      // A program that ignores SIGTERM doesn't keep the microphone.
      const t = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 500);
      t.unref?.();
    },
  };
}

/** A recording played at real speed through the same pipe-like interface. */
export function fakeCapture(file: string, o: { loop?: boolean; speed?: number; chunkMs?: number } = {}): Capture {
  const pcm = pcmOf(new Uint8Array(readFileSync(file)));
  const chunkMs = o.chunkMs ?? 40;
  const bytes = Math.round((RATE * 2 * chunkMs) / 1000) & ~1;
  const silence = new Uint8Array(bytes);
  const cbs: ((b: Uint8Array) => void)[] = [];
  let pos = 0;
  let gap = 0;
  const timer = setInterval(() => {
    let b: Uint8Array;
    if (pos < pcm.length) {
      b = pcm.subarray(pos, Math.min(pcm.length, pos + bytes));
      pos += bytes;
    } else {
      b = silence;
      // Again after 3 s of silence, with KIOSKO_CAPTIONS_FAKE_LOOP.
      if (o.loop && (gap += chunkMs) >= 3000) {
        pos = 0;
        gap = 0;
      }
    }
    for (const cb of cbs) cb(b);
  }, chunkMs / (o.speed ?? 1));
  return {
    what: `file ${file.split(/[\\/]/).at(-1)}`,
    onData: (cb) => void cbs.push(cb),
    onExit: () => {},
    stop: () => clearInterval(timer),
  };
}

export interface OpenDeps {
  platform: Platform;
  env: NodeJS.ProcessEnv;
  which: (name: string) => string | null;
  spawn: Spawn;
}

/** The capture for `spec`, or null when nothing installed can do it. */
export function openCapture(spec: CaptureSpec, deps: OpenDeps): Capture | null {
  const fake = deps.env.KIOSKO_CAPTIONS_FAKE_CAPTURE;
  if (fake) return fakeCapture(fake, { loop: deps.env.KIOSKO_CAPTIONS_FAKE_LOOP === '1', speed: Number(deps.env.KIOSKO_CAPTIONS_FAKE_SPEED) || 1 });
  const c = captureCommand(spec, (cmd) => !!deps.which(cmd));
  if (!c) return null;
  return spawnCapture(c, deps.which(c.cmd) ?? c.cmd, deps.spawn);
}

/** Runs a listing command and gives its output (stdout, or stderr for ffmpeg), '' when it can't. */
function runList(c: Command, deps: OpenDeps, timeoutMs = 4000): Promise<string> {
  const path = deps.which(c.cmd);
  if (!path) return Promise.resolve('');
  return new Promise((resolve) => {
    let out = '';
    let child: ChildProcess;
    try {
      child = deps.spawn(path, c.args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...deps.env, LC_ALL: 'C', LANG: 'C' } });
    } catch {
      return resolve('');
    }
    const t = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout?.on('data', (b: Buffer) => (out += b.toString('utf8')));
    child.stderr?.on('data', (b: Buffer) => {
      if (c.cmd === 'ffmpeg') out += b.toString('utf8');
    });
    child.once('error', () => (clearTimeout(t), resolve('')));
    child.once('close', () => (clearTimeout(t), resolve(out)));
  });
}

/** The inputs and outputs the system has, by name. Nothing is opened to list them. */
export async function listDevices(deps: OpenDeps): Promise<{ inputs: AudioDevice[]; outputs: AudioDevice[] }> {
  if (deps.env.KIOSKO_CAPTIONS_FAKE_CAPTURE) return { inputs: [], outputs: [] };
  for (const c of listCommands(deps.platform)) {
    const out = await runList(c, deps);
    if (!out) continue;
    const r = c.cmd === 'pw-dump' ? parsePwDump(out) : c.cmd === 'pactl' ? parsePactlSources(out) : parseFfmpegDevices(out, deps.platform);
    if (r.inputs.length || r.outputs.length) return r;
  }
  return { inputs: [], outputs: [] };
}
