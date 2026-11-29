/**
 * The engine: whisper.cpp's `whisper-server`, on this machine.
 *
 * Either one the plugin starts itself, listening on 127.0.0.1 on a free
 * port with the chosen model, for as long as captions run (`startServer`),
 * or one of yours already running (`serverUrl`, this machine or, if you
 * allow it, the local network). Each utterance goes to it as a WAV in the
 * body of one HTTP request (`POST /inference`, multipart), built in memory;
 * whisper-server reads uploads from memory too (it only writes a temporary
 * file with `--convert`, which the plugin never passes, see guard.ts).
 */
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { languageCode } from './i18n.ts';
import { check } from './guard.ts';
import { wavBytes } from './wav.ts';

export interface Transcript {
  text: string;
  /** ISO 639-1, when the engine says. */
  lang?: string;
  /** A speaker change is marked in it (tinydiarize models). */
  turn?: boolean;
  /** How long the engine took. */
  ms: number;
}

export interface TranscribeOptions {
  /** `auto` or a code. */
  language: string;
  translate?: boolean;
  /** Text that came before (continuity), or a hint of the script for Chinese. */
  prompt?: string;
  /** Encode only about as much as was said (faster on short utterances). */
  fitContext?: boolean;
  signal?: AbortSignal;
}

export interface Engine {
  transcribe(samples: Int16Array, o: TranscribeOptions): Promise<Transcript>;
}

/**
 * Whisper encodes 30 s windows (1500 positions, 50 per second) however short
 * the audio; telling it how much there is (`audio_ctx`) makes a 3 s
 * utterance several times cheaper. A second of margin, in steps of 64.
 */
export function audioCtx(samples: number, rate = 16_000): number {
  const seconds = samples / rate + 1;
  return Math.max(256, Math.min(1500, Math.ceil((seconds * 50) / 64) * 64));
}

/** What Whisper says over silence, noise or music: subtitle credits of the videos it learnt from, sound labels. */
const HALLUCINATIONS = [
  /amara\.org/i,
  /untertitel (im auftrag|der amara|von stephanie)/i,
  /^(thanks|thank you) for watching[.!]?$/i,
  /^(subtítulos|subtitulado) (realizados )?por/i,
  /^gracias por ver( el v[ií]deo)?[.!]?$/i,
  /字幕(由|提供|制作|製作)/,
  /请不吝点赞|請不吝點贊|订阅.*转发|訂閱.*轉發/,
  /^(\s*[[(（【].*[\])）】]\s*)+$/,
  /^[\s.…。,，!?¡¿-]*$/,
];

/** "A. A." → "A.": Whisper sometimes says a sentence twice, or loops on a phrase. */
export function collapseRepeats(text: string): string {
  let t = text.trim();
  const chars = [...t];
  for (let n = Math.floor(chars.length / 2); n >= 4; n--) {
    const a = chars.slice(0, n).join('').trim();
    const rest = chars.slice(n).join('').trim();
    if (a && rest === a) return a;
  }
  // A phrase of 2+ words (or 2+ CJK characters) repeated 3 times or more in a row: once.
  t = `${t} `.replace(/((?:\S+\s+){2,8}?)\1{2,}/g, '$1').replace(/([\u3400-\u9fff，、]{2,12})\1{2,}/g, '$1');
  return t.trim();
}

export function cleanText(text: string): string {
  const t = collapseRepeats(text)
    .replace(/\[SPEAKER_TURN\]/g, ' ')
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SOUND|silence)[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return HALLUCINATIONS.some((r) => r.test(t)) ? '' : t;
}

interface VerboseJson {
  text?: string;
  language?: string;
  detected_language?: string;
  segments?: { text?: string; no_speech_prob?: number; speaker?: string }[];
  error?: string;
}

/** whisper-server's `verbose_json` answer as a transcript: probable non-speech segments and known hallucinations dropped. */
export function parseInference(j: VerboseJson, ms: number): Transcript {
  const raw = j.text ?? '';
  const segments = Array.isArray(j.segments) ? j.segments : null;
  const kept = segments ? segments.filter((s) => (s.no_speech_prob ?? 0) < 0.8).map((s) => s.text ?? '').join('') : raw;
  const speakers = segments ? new Set(segments.map((s) => s.speaker).filter(Boolean)) : new Set();
  const lang = languageCode(j.language ?? j.detected_language);
  return { text: cleanText(kept), ...(lang ? { lang } : {}), ...(raw.includes('[SPEAKER_TURN]') || speakers.size > 1 ? { turn: true } : {}), ms };
}

/** A client of a whisper-server at `base` (`http://127.0.0.1:8080`). */
export function whisperClient(base: string, fetchImpl: typeof fetch = fetch): Engine {
  const url = `${base.replace(/\/+$/, '')}/inference`;
  return {
    async transcribe(samples, o) {
      const form = new FormData();
      // The audio goes in the request body, from memory: it is never a file.
      form.append('file', new Blob([wavBytes(samples).buffer as ArrayBuffer], { type: 'audio/wav' }), 'speech.wav');
      form.append('response_format', 'verbose_json');
      form.append('temperature', '0');
      form.append('language', o.language || 'auto');
      form.append('translate', o.translate ? 'true' : 'false');
      if (o.prompt) form.append('prompt', o.prompt);
      if (o.fitContext !== false) form.append('audio_ctx', String(audioCtx(samples.length)));
      const t0 = performance.now();
      const res = await fetchImpl(url, { method: 'POST', body: form, ...(o.signal ? { signal: o.signal } : {}) });
      const body = (await res.json().catch(() => ({}))) as VerboseJson;
      if (!res.ok || body.error) throw new Error(`whisper-server: ${body.error ?? `HTTP ${res.status}`}`);
      return parseInference(body, Math.round(performance.now() - t0));
    },
  };
}

/* ---------- finding and starting whisper-server ---------- */

/** Where to look besides the PATH (Homebrew, a user's own build). */
const EXTRA_DIRS: Record<string, string[]> = {
  darwin: ['/opt/homebrew/bin', '/usr/local/bin'],
  linux: ['/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin'],
  win32: [],
};

/** The full path of a program on the PATH (and the usual extra places), or null. */
export function which(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const dirs = [...(env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter), ...(EXTRA_DIRS[platform] ?? [])].filter(Boolean);
  const exts = platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const d of dirs)
    for (const e of exts) {
      const p = join(d, name + e);
      try {
        if (existsSync(p) && statSync(p).isFile()) return p;
      } catch {
        /* unreadable: skip */
      }
    }
  return null;
}

export type Spawn = (cmd: string, args: string[], o: { stdio: ('ignore' | 'pipe')[]; cwd?: string; env?: NodeJS.ProcessEnv }) => ChildProcess;

/** The real spawn, behind the allowlist (guard.ts). No shell. */
export const guardedSpawn: Spawn = (cmd, args, o) => {
  check(cmd, args);
  return nodeSpawn(cmd, args, { ...o, shell: false, windowsHide: true });
};

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

/**
 * Engines started by this process: stopped with it, however it ends (an
 * `exit` handler runs even when Kiosko stops without stopping its sources
 * first), so no whisper-server is left behind holding the model in memory.
 * The capture programs need nothing of the kind: their output is a pipe to
 * this process, and they end as soon as it is gone.
 */
const running = new Set<ChildProcess>();
let exitHook = false;
function track(child: ChildProcess): void {
  running.add(child);
  child.once('exit', () => running.delete(child));
  if (exitHook) return;
  exitHook = true;
  process.once('exit', () => {
    for (const c of running) {
      try {
        c.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }
  });
}

export interface LocalServer {
  url: string;
  child: ChildProcess;
  stop(): Promise<void>;
}

/** Ends a program: SIGTERM, and SIGKILL if it is still there after `graceMs`. */
export function endProcess(child: ChildProcess, graceMs = 800): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }, graceMs);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(t);
      resolve();
    }
  });
}

/**
 * Starts `bin` (whisper-server) with `model` on 127.0.0.1 and waits until it
 * answers (loading a model takes a second or two). Its output is not kept,
 * only the last lines of its errors, in memory, to say why it failed.
 */
export async function startServer(o: { bin: string; model: string; threads: number; cwd: string; spawn?: Spawn; fetch?: typeof fetch; signal: AbortSignal; timeoutMs?: number }): Promise<LocalServer> {
  const port = await freePort();
  const args = ['-m', o.model, '--host', '127.0.0.1', '--port', String(port), '-t', String(o.threads), '-nlp'];
  // OpenMP's threads otherwise spin between requests, a whole core each, while nobody speaks.
  const child = (o.spawn ?? guardedSpawn)(o.bin, args, { stdio: ['ignore', 'ignore', 'pipe'], cwd: o.cwd, env: { ...process.env, OMP_WAIT_POLICY: 'PASSIVE' } });
  track(child);
  let tail = '';
  child.stderr?.on('data', (b: Buffer) => {
    tail = (tail + b.toString('utf8')).slice(-1500);
  });
  const url = `http://127.0.0.1:${port}`;
  const stop = () => endProcess(child);
  let exited = false;
  child.once('exit', () => (exited = true));
  let spawnError: Error | undefined;
  child.once('error', (e) => (spawnError = e));
  const until = Date.now() + (o.timeoutMs ?? 120_000);
  const f = o.fetch ?? fetch;
  while (Date.now() < until) {
    if (o.signal.aborted) {
      await stop();
      throw new Error('stopped');
    }
    if (spawnError) throw spawnError;
    if (exited) throw new Error(`whisper-server ended: ${lastLine(tail) || 'no reason given'}`);
    try {
      const r = await f(`${url}/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return { url, child, stop };
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  await stop();
  throw new Error('whisper-server did not start in time');
}

const lastLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter((l) => /error|fail|unable|not found|invalid/i.test(l)).at(-1) ?? s.trim().split(/\r?\n/).at(-1) ?? '';
