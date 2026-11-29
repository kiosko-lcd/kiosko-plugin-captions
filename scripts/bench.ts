/**
 * Runs the whole pipeline on a recording, as if it were the microphone: the
 * fake capture at real speed, the voice detector, a real whisper-server
 * started by the plugin, and prints each caption as it arrives with its
 * latency (end of speech → text), and the CPU the engine and Node used.
 * Never touches a microphone.
 *
 *   node --conditions=source scripts/bench.ts <speech.wav> <whisper-server> <model.bin> [threads] [language] [--translate]
 */
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fakeCapture } from '../src/capture-process.ts';
import { startServer, whisperClient, type LocalServer } from '../src/engine.ts';
import { startSession, type SessionOptions } from '../src/session.ts';
import type { CaptionsData } from '../src/types.ts';

const [wav, bin, model, threadsArg = '4', language = 'auto', ...rest] = process.argv.slice(2);
if (!wav || !bin || !model) {
  console.error('usage: bench.ts <speech.wav> <whisper-server> <model.bin> [threads] [language] [--translate] [--no-partial]');
  process.exit(2);
}
const translate = rest.includes('--translate');
const ticks = (pid: number) => {
  try {
    const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ');
    return Number(f[11]) + Number(f[12]);
  } catch {
    return 0;
  }
};
const HZ = 100;
let server: LocalServer | undefined;
const o: SessionOptions = {
  input: 'microphone', device: '', tool: 'auto', language, chineseScript: 'auto', model: 'base-q5_1', modelPath: model, enginePath: bin, serverUrl: '',
  threads: Number(threadsArg), fitContext: !rest.includes('--full-context'), sensitivity: 50, showPartial: !rest.includes('--no-partial'), translateWith: 'whisper', translateTo: 'en', llmUrl: '', llmModel: '', allowLan: false,
  listenFrom: '', listenTo: '', onlyWorkHours: false, forgetAfterMs: 0,
};
const ac = new AbortController();
const seen = Date.now;
let lastLines = 0;
let lastTr = 0;
let lastPartial = '';
const t0 = Date.now();
const latencies: number[] = [];
let loadMs = 0;
let listeningAt = 0;
const s = startSession(o, ac.signal, (d: CaptionsData) => {
  const at = ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
  if (d.state === 'listening' && !listeningAt) {
    listeningAt = Date.now();
    console.log(`${at}s  listening (engine ready in ${loadMs} ms)`);
  }
  if (rest.includes('--no-partial') ? false : d.partial && d.partial.text !== lastPartial) {
    lastPartial = d.partial!.text;
    console.log(`${at}s  … ${lastPartial}`);
  }
  for (const l of d.lines.slice(lastLines)) {
    latencies.push(d.stats?.latencyMs ?? 0);
    console.log(`${at}s  ✓ [${l.lang ?? '?'}] ${l.text}   (latency ${d.stats?.latencyMs} ms, engine ${d.stats?.rtf}× real time)`);
  }
  lastLines = d.lines.length;
  for (const l of d.translated.slice(lastTr)) console.log(`${at}s  → ${l.text}`);
  lastTr = d.translated.length;
  if (d.state === 'error') console.log(`error: ${d.error}`);
}, {
  now: Date.now,
  platform: 'linux',
  env: {},
  tickMs: 100,
  seen: (k) => (k === 'translated' && !translate ? 0 : seen()),
  which: () => null,
  spawn: () => {
    throw new Error('no spawn');
  },
  ensureModel: async () => model,
  startServer: async (x) => {
    const a = Date.now();
    server = await startServer({ ...x, cwd: '/tmp' });
    loadMs = Date.now() - a;
    return server;
  },
  engineFor: (url) => whisperClient(url),
  openCapture: () => fakeCapture(wav),
  listDevices: async () => ({ inputs: [], outputs: [] }),
  fetch,
  cpus: cpus().length,
  log: (m) => console.log(`        log: ${m}`),
  locale: 'en',
});
const dur = readFileSync(wav).length / 32000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
while (!listeningAt) await wait(50);
const pid = server!.child.pid!;
const c0 = ticks(pid);
const n0 = process.cpuUsage();
const w0 = Date.now();
await wait(dur * 1000 + 4000);
const wall = (Date.now() - w0) / 1000;
const engineCpu = (ticks(pid) - c0) / HZ;
const rss = (() => {
  try {
    return Math.round(Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024);
  } catch {
    return 0;
  }
})();
const n = process.cpuUsage(n0);
s.stop();
ac.abort();
const avg = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
console.log(`\naudio ${dur.toFixed(1)} s, wall ${wall.toFixed(1)} s; engine CPU ${engineCpu.toFixed(1)} s (${Math.round((engineCpu / wall) * 100)} % of one core on average), node ${((n.user + n.system) / 1e6).toFixed(2)} s; engine memory peak ${rss} MB`);
console.log(`latency per sentence: avg ${avg} ms, max ${Math.max(0, ...latencies)} ms (${latencies.length} sentences)`);
await wait(1500);
process.exit(0);
