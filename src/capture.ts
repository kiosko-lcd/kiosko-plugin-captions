/**
 * How the audio is captured: a program that records from the microphone (or
 * the computer's own sound) and writes raw samples to its standard output,
 * 16 kHz, mono, signed 16-bit little-endian, read by the plugin through a
 * pipe. Never a file: no command built here names an output file, and the
 * guard (guard.ts) refuses any that would.
 *
 * - Linux: PipeWire's `pw-record`, PulseAudio's `parec` (also on PipeWire,
 *   with pipewire-pulse), ALSA's `arecord`, or `ffmpeg -f pulse`. "This
 *   computer's sound" is the monitor of an output: `pw-record` with
 *   `stream.capture.sink`, `parec` with `@DEFAULT_MONITOR@` or a
 *   `….monitor` source.
 * - macOS: `ffmpeg -f avfoundation`. The computer's sound needs a loopback
 *   device (BlackHole, Loopback): pick it as the device.
 * - Windows: `ffmpeg -f dshow`. The computer's sound needs a capture device
 *   for it ("Stereo Mix", or VB-Audio's "CABLE Output").
 *
 * Listing devices never opens one: `pw-dump` (or `pactl list short
 * sources`) reads PipeWire's graph, ffmpeg's `-list_devices` only
 * enumerates.
 */
import type { AudioDevice } from './types.ts';

export const RATE = 16_000;
/** The node name the capture stream has, so the system's sound settings say who records. */
export const NODE_NAME = 'kiosko-captions';

export type Platform = 'linux' | 'darwin' | 'win32';
export const CAPTURE_TOOLS = ['auto', 'pw-record', 'parec', 'arecord', 'ffmpeg'] as const;
export type CaptureTool = (typeof CAPTURE_TOOLS)[number];
export type Input = 'microphone' | 'monitor';

export interface Command {
  cmd: string;
  args: string[];
}

export interface CaptureSpec {
  platform: Platform;
  tool: CaptureTool;
  input: Input;
  /** Empty: the system's default input (or output, for its sound). */
  device: string;
  /** The devices seen, to pick a loopback one on macOS and Windows. */
  devices?: { inputs: AudioDevice[]; outputs: AudioDevice[] };
}

/** Tools to try, in order, on each system. */
export function toolsFor(platform: Platform, tool: CaptureTool): Exclude<CaptureTool, 'auto'>[] {
  if (tool !== 'auto') return [tool];
  return platform === 'linux' ? ['pw-record', 'parec', 'arecord', 'ffmpeg'] : ['ffmpeg'];
}

/** A device on macOS or Windows that carries the computer's own sound, by its usual names. */
const LOOPBACK = /blackhole|loopback|soundflower|stereo ?mix|mezcla est[eé]reo|stereomix|what u hear|cable output|virtual-audio-capturer|立体声混音|立體聲混音/i;

export function loopbackDevice(devices: AudioDevice[] | undefined): string | undefined {
  return devices?.find((d) => LOOPBACK.test(d.label) || LOOPBACK.test(d.value))?.value;
}

/** The command for one tool, or null when it can't do what is asked (arecord and the computer's sound). */
export function commandFor(tool: Exclude<CaptureTool, 'auto'>, spec: CaptureSpec): Command | null {
  const { platform, input, device } = spec;
  const monitor = input === 'monitor';
  switch (tool) {
    case 'pw-record': {
      if (platform !== 'linux') return null;
      const props = `{ node.name = "${NODE_NAME}", node.description = "Kiosko captions"${monitor ? ', stream.capture.sink = true' : ''} }`;
      return {
        cmd: 'pw-record',
        args: ['--raw', '--rate', String(RATE), '--channels', '1', '--format', 's16', '--latency', '40ms', ...(device ? ['--target', device] : []), '-P', props, '-'],
      };
    }
    case 'parec': {
      if (platform !== 'linux') return null;
      const dev = device ? (monitor && !device.endsWith('.monitor') ? `${device}.monitor` : device) : monitor ? '@DEFAULT_MONITOR@' : '@DEFAULT_SOURCE@';
      return { cmd: 'parec', args: ['--format=s16le', `--rate=${RATE}`, '--channels=1', '--latency-msec=40', '--client-name=Kiosko captions', `--stream-name=${NODE_NAME}`, `--device=${dev}`] };
    }
    case 'arecord': {
      if (platform !== 'linux' || monitor) return null;
      return { cmd: 'arecord', args: ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', String(RATE), '-c', '1', ...(device ? ['-D', device] : [])] };
    }
    case 'ffmpeg': {
      const out = ['-ac', '1', '-ar', String(RATE), '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1'];
      const head = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
      if (platform === 'darwin') {
        const dev = device || (monitor ? loopbackDevice(spec.devices?.inputs) : 'default');
        if (!dev) return null;
        return { cmd: 'ffmpeg', args: [...head, '-f', 'avfoundation', '-i', `:${dev}`, ...out] };
      }
      if (platform === 'win32') {
        const dev = device || (monitor ? loopbackDevice(spec.devices?.inputs) : spec.devices?.inputs[0]?.value);
        if (!dev) return null;
        return { cmd: 'ffmpeg', args: [...head, '-f', 'dshow', '-i', `audio=${dev}`, ...out] };
      }
      const dev = device ? (monitor && !device.endsWith('.monitor') ? `${device}.monitor` : device) : monitor ? '@DEFAULT_MONITOR@' : 'default';
      return { cmd: 'ffmpeg', args: [...head, '-f', 'pulse', '-i', dev, ...out] };
    }
  }
}

/** The first tool that is installed and can do it. */
export function captureCommand(spec: CaptureSpec, installed: (cmd: string) => boolean): Command | null {
  for (const tool of toolsFor(spec.platform, spec.tool)) {
    if (!installed(tool)) continue;
    const c = commandFor(tool, spec);
    if (c) return c;
  }
  return null;
}

/* ---------- listing devices (nothing is opened) ---------- */

export function listCommands(platform: Platform): Command[] {
  if (platform === 'linux') return [{ cmd: 'pw-dump', args: [] }, { cmd: 'pactl', args: ['list', 'short', 'sources'] }];
  if (platform === 'darwin') return [{ cmd: 'ffmpeg', args: ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''] }];
  return [{ cmd: 'ffmpeg', args: ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'] }];
}

interface PwObject {
  type?: string;
  info?: { props?: Record<string, unknown> };
}

/** PipeWire's graph (`pw-dump`): its audio inputs and outputs, by node name. */
export function parsePwDump(text: string): { inputs: AudioDevice[]; outputs: AudioDevice[] } {
  const inputs: AudioDevice[] = [];
  const outputs: AudioDevice[] = [];
  let list: PwObject[];
  try {
    list = JSON.parse(text) as PwObject[];
  } catch {
    return { inputs, outputs };
  }
  if (!Array.isArray(list)) return { inputs, outputs };
  for (const o of list) {
    if (o?.type !== 'PipeWire:Interface:Node') continue;
    const p = o.info?.props ?? {};
    const cls = String(p['media.class'] ?? '');
    const name = String(p['node.name'] ?? '');
    if (!name || name === NODE_NAME) continue;
    const label = String(p['node.description'] ?? p['node.nick'] ?? name);
    if (cls === 'Audio/Source' || cls === 'Audio/Source/Virtual') inputs.push({ value: name, label });
    else if (cls === 'Audio/Sink') outputs.push({ value: name, label });
  }
  return { inputs, outputs };
}

/** `pactl list short sources`: "index name driver format state"; monitors are the outputs. */
export function parsePactlSources(text: string): { inputs: AudioDevice[]; outputs: AudioDevice[] } {
  const inputs: AudioDevice[] = [];
  const outputs: AudioDevice[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.split('\t')[1]?.trim();
    if (!name) continue;
    if (name.endsWith('.monitor')) outputs.push({ value: name.slice(0, -'.monitor'.length), label: name });
    else inputs.push({ value: name, label: name });
  }
  return { inputs, outputs };
}

/** ffmpeg's `-list_devices` (stderr): audio devices of avfoundation (macOS) or dshow (Windows). */
export function parseFfmpegDevices(text: string, platform: Platform): { inputs: AudioDevice[]; outputs: AudioDevice[] } {
  const inputs: AudioDevice[] = [];
  const lines = text.split(/\r?\n/);
  if (platform === 'darwin') {
    let audio = false;
    for (const l of lines) {
      if (/AVFoundation audio devices/i.test(l)) audio = true;
      else if (/AVFoundation video devices/i.test(l)) audio = false;
      else if (audio) {
        const m = /\]\s*\[(\d+)\]\s*(.+?)\s*$/.exec(l);
        if (m) inputs.push({ value: m[2]!, label: m[2]! });
      }
    }
  } else {
    for (const l of lines) {
      const m = /"([^"]+)"\s*\(audio\)/.exec(l);
      if (m) inputs.push({ value: m[1]!, label: m[1]! });
    }
  }
  return { inputs, outputs: [] };
}
