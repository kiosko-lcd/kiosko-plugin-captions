/**
 * Every program the plugin runs goes through `allowed`: a short list of
 * programs, each with the exact shape of arguments the plugin builds,
 * checked before anything is spawned. What it guarantees:
 *
 * - capture programs write to their standard output and nowhere else: no
 *   output file (`pw-record … -`, `ffmpeg … pipe:1`, no positional word for
 *   `parec` and `arecord`, which would be one);
 * - ffmpeg only reads a capture device (`-f avfoundation|dshow|pulse`),
 *   never a file or a URL;
 * - whisper-server listens on 127.0.0.1 only, loads a `.bin` model, and is
 *   never given `--convert` (which writes the audio to a temporary file),
 *   `--tmp-dir` or `--public`;
 * - device listing is read-only (`pw-dump`, `pactl list short sources`,
 *   ffmpeg's `-list_devices`).
 *
 * Anything else, including a flag not in the list, is refused.
 */
import { NODE_NAME, RATE } from './capture.ts';

export class NotAllowed extends Error {
  constructor(cmd: string, args: string[]) {
    super(`not allowed: ${[cmd, ...args].join(' ').slice(0, 200)}`);
    this.name = 'NotAllowed';
  }
}

/** Names whisper.cpp's server is installed under (Homebrew, distributions, a build). */
export const ENGINE_NAMES = ['whisper-server', 'whisper-cpp-server'];
export const PROGRAMS = ['pw-record', 'pw-dump', 'parec', 'pactl', 'arecord', 'ffmpeg', ...ENGINE_NAMES];

/** A device name: printable, not a flag, no path or URL. */
const DEVICE = /^(?!-)[^\0\r\n/\\]{1,200}$/;
const programOf = (cmd: string) => (cmd.split(/[\\/]/).at(-1) ?? '').replace(/\.exe$/i, '').toLowerCase();

function pwRecord(a: string[]): boolean {
  if (a.at(-1) !== '-') return false;
  const fixed: Record<string, string> = { '--rate': String(RATE), '--channels': '1', '--format': 's16' };
  for (let i = 0; i < a.length - 1; i++) {
    const f = a[i]!;
    const v = a[i + 1];
    if (f === '--raw') continue;
    if (f in fixed) {
      if (v !== fixed[f]) return false;
    } else if (f === '--latency') {
      if (!/^\d{1,4}ms$/.test(v ?? '')) return false;
    } else if (f === '--target') {
      if (!DEVICE.test(v ?? '')) return false;
    } else if (f === '-P') {
      const re = new RegExp(`^\\{ node\\.name = "${NODE_NAME}", node\\.description = "Kiosko captions"(, stream\\.capture\\.sink = true)? \\}$`);
      if (!re.test(v ?? '')) return false;
    } else return false;
    i++;
  }
  return a.includes('--raw');
}

function parec(a: string[]): boolean {
  const ok = [/^--format=s16le$/, new RegExp(`^--rate=${RATE}$`), /^--channels=1$/, /^--latency-msec=\d{1,4}$/, /^--client-name=Kiosko captions$/, new RegExp(`^--stream-name=${NODE_NAME}$`), /^--device=(?!-)[^\0\r\n/\\]{1,200}$/];
  return a.every((x) => ok.some((r) => r.test(x)));
}

function arecord(a: string[]): boolean {
  if (a.length === 1 && a[0] === '-L') return true;
  const fixed: Record<string, string> = { '-t': 'raw', '-f': 'S16_LE', '-r': String(RATE), '-c': '1' };
  for (let i = 0; i < a.length; i++) {
    const f = a[i]!;
    if (f === '-q') continue;
    const v = a[i + 1];
    if (f in fixed) {
      if (v !== fixed[f]) return false;
    } else if (f === '-D') {
      if (!DEVICE.test(v ?? '')) return false;
    } else return false;
    i++;
  }
  return true;
}

const FFMPEG_HEAD = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
const FFMPEG_OUT = ['-ac', '1', '-ar', String(RATE), '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1'];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function ffmpeg(a: string[]): boolean {
  if (same(a, ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''])) return true;
  if (same(a, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'])) return true;
  if (a.length !== FFMPEG_HEAD.length + 4 + FFMPEG_OUT.length) return false;
  if (!same(a.slice(0, 4), FFMPEG_HEAD) || !same(a.slice(8), FFMPEG_OUT)) return false;
  const [f, fmt, i, input] = a.slice(4, 8) as [string, string, string, string];
  if (f !== '-f' || i !== '-i') return false;
  if (fmt === 'avfoundation') return /^:[^\0\r\n]{1,200}$/.test(input) && !input.includes('://');
  if (fmt === 'dshow') return /^audio=[^\0\r\n"]{1,200}$/.test(input) && !input.includes('://');
  if (fmt === 'pulse' || fmt === 'alsa') return DEVICE.test(input) && !input.includes(':/');
  return false;
}

function engine(a: string[]): boolean {
  if (!a.includes('--host') || !a.includes('-m')) return false;
  for (let i = 0; i < a.length; i++) {
    const f = a[i]!;
    const v = a[i + 1] ?? '';
    if (f === '-nlp' || f === '-ng' || f === '-nfa') continue;
    if (f === '-m') {
      if (!/\.bin$/i.test(v) || v.startsWith('-')) return false;
    } else if (f === '--host') {
      if (v !== '127.0.0.1') return false;
    } else if (f === '--port' || f === '-t') {
      if (!/^\d{1,5}$/.test(v)) return false;
    } else return false;
    i++;
  }
  return true;
}

/** Whether a command is one the plugin may run. */
export function allowed(cmd: string, args: string[]): boolean {
  switch (programOf(cmd)) {
    case 'pw-record':
      return pwRecord(args);
    case 'pw-dump':
      return args.length === 0;
    case 'pactl':
      return same(args, ['list', 'short', 'sources']);
    case 'parec':
      return parec(args);
    case 'arecord':
      return arecord(args);
    case 'ffmpeg':
      return ffmpeg(args);
    case 'whisper-server':
    case 'whisper-cpp-server':
      return engine(args);
    default:
      return false;
  }
}

/** Throws `NotAllowed` unless `allowed`. */
export function check(cmd: string, args: string[]): void {
  if (!allowed(cmd, args)) throw new NotAllowed(cmd, args);
}
