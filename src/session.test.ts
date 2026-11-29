/**
 * The session with a fake runtime: Kiosko's part (start the source while a
 * captions widget is on an enabled screen whose panel is there, abort it
 * when the panel goes) and the panel's (paint the widget while its page is
 * on show, not while the screen is off or another page shows). The
 * microphone is a fake one. Also: nothing of the audio reaches the disk, and
 * half an hour of speech keeps memory flat.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { createBaseContext, defaultsOf, THEMES } from '@kiosko/sdk';
import { fakeCapture, type Capture } from './capture-process.ts';
import { whisperClient, type Engine } from './engine.ts';
import { resetSeen, lastSeen } from './seen.ts';
import { MAX_PENDING, startSession, type SessionDeps, type SessionOptions } from './session.ts';
import { SOURCE } from './draw.ts';
import type { CaptionsData } from './types.ts';
import { live } from './widget-live.ts';

const OPTIONS: SessionOptions = {
  input: 'microphone', device: '', tool: 'auto', language: 'auto', chineseScript: 'auto', model: 'base-q5_1', modelPath: '', enginePath: '', serverUrl: '',
  threads: 2, fitContext: true, sensitivity: 50, showPartial: true, translateWith: 'whisper', translateTo: 'en', llmUrl: 'http://127.0.0.1:11434/v1', llmModel: 'x', allowLan: false,
  listenFrom: '', listenTo: '', onlyWorkHours: false, forgetAfterMs: 600_000,
};

/** A microphone that only says what it's told, and remembers being opened and closed. */
class FakeMic {
  opened = 0;
  closed = 0;
  private cb: ((b: Uint8Array) => void) | null = null;
  get open() {
    return this.opened > this.closed;
  }
  capture(): Capture {
    this.opened++;
    let on = true;
    return {
      what: 'fake mic',
      onData: (cb) => void (this.cb = cb),
      onExit: () => {},
      stop: () => {
        if (on) this.closed++;
        on = false;
        this.cb = null;
      },
    };
  }
  say(b: Uint8Array) {
    this.cb?.(b);
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`);
    await wait(5);
  }
}

function harness(over: Partial<SessionDeps> = {}, opts: Partial<SessionOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'captions-session-'));
  const cacheDir = join(dir, 'cache');
  mkdirSync(cacheDir);
  let clock = Date.parse('2026-11-29T10:00:00');
  const mic = new FakeMic();
  const order: string[] = [];
  const engine: Engine = { transcribe: async () => ({ text: 'Hello there.', lang: 'en', ms: 3 }) };
  const deps: SessionDeps = {
    now: () => clock,
    platform: 'linux',
    env: {},
    tickMs: 10_000,
    seen: (k) => lastSeen(cacheDir, k),
    which: (n) => (n === 'whisper-server' ? '/opt/whisper/whisper-server' : null),
    spawn: () => {
      throw new Error('nothing is spawned in these tests');
    },
    ensureModel: async () => '/models/ggml-base-q5_1.bin',
    startServer: async () => (order.push('engine'), { url: 'http://127.0.0.1:1', stop: async () => void order.push('engine stopped') }),
    engineFor: () => engine,
    openCapture: () => (order.push('mic'), mic.capture()),
    listDevices: async () => ({ inputs: [], outputs: [] }),
    fetch,
    cpus: 8,
    log: () => {},
    locale: 'en',
    ...over,
  };
  let data: CaptionsData | undefined;
  let host: AbortController | null = null;
  let session: ReturnType<typeof startSession> | null = null;
  /** Kiosko: the source runs while the screen is enabled and its panel there. */
  const screen = { present: true, enabled: true, off: false, pageShown: true };
  const refresh = () => {
    const wanted = screen.present && screen.enabled;
    if (wanted && !host) {
      host = new AbortController();
      session = startSession({ ...OPTIONS, ...opts }, host.signal, (d) => (data = d), deps);
    } else if (!wanted && host) {
      host.abort();
      host = null;
    }
  };
  /** The panel: one frame, painting the widget only if its page is on show on a screen that paints. */
  const frame = (o: { preview?: boolean } = {}) => {
    if (!o.preview && !(screen.present && screen.enabled && !screen.off && screen.pageShown)) return [];
    const texts: string[] = [];
    const spy = { ...kit, drawTracked: (g: never, t: string, x: number, y: number, f: never) => (texts.push(t), kit.drawTracked(g, t, x, y, f)) };
    const g = createCanvas(480, 240).getContext('2d');
    const theme = THEMES[0]!;
    live.render(g as never, { ...createBaseContext({ now: clock, locale: 'en', cacheDir }), options: defaultsOf(live.options as never), data: undefined, sources: { [SOURCE]: data }, working: true, box: { x: 0, y: 0, w: 480, h: 240 }, theme, fonts: theme.fonts, kit: spy, canvas: { createCanvas }, preview: !!o.preview } as never);
    return texts;
  };
  const tick = async () => {
    session?.tick();
    await wait(5);
  };
  return {
    mic, order, screen, refresh, frame, tick, cacheDir,
    get data() { return data; },
    get session() { return session!; },
    advance: (ms: number) => void (clock += ms),
    done: () => { host?.abort(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('it listens only while the widget is painted on a panel that is there, and closes the microphone as soon as it is not', async () => {
  resetSeen();
  const h = harness();
  try {
    h.screen.pageShown = false;
    h.refresh();
    await h.tick();
    // Kiosko runs the source (the widget is on an enabled screen), but no frame has shown it: the microphone stays shut.
    assert.equal(h.mic.opened, 0);
    assert.equal(h.data?.state, 'idle');
    // The editor's preview paints it too: that is not a panel.
    h.frame({ preview: true });
    await h.tick();
    assert.equal(h.mic.opened, 0);

    // Its page comes on: painted, so the engine starts, then the microphone.
    h.screen.pageShown = true;
    h.frame();
    await h.tick();
    await until(() => h.mic.open, 'the microphone opens');
    assert.deepEqual(h.order, ['engine', 'mic']);
    assert.equal(h.data?.listening, true);
    // Every frame while it listens says so.
    assert.ok(h.frame().includes('Listening'));

    // Another page shows: no more frames of it; a moment later the microphone is shut and the engine stopped.
    h.screen.pageShown = false;
    h.advance(1000);
    await h.tick();
    assert.ok(h.mic.open, 'a missed frame or two is not enough');
    h.advance(2000);
    await h.tick();
    assert.equal(h.mic.open, false);
    assert.equal(h.data?.listening, false);
    assert.equal(h.data?.state, 'idle');
    assert.deepEqual(h.order, ['engine', 'mic', 'engine stopped']);

    // Back on show: listening again. The screen switched off (black): it stops again.
    h.screen.pageShown = true;
    h.frame();
    await h.tick();
    await until(() => h.mic.open, 'it listens again');
    h.screen.off = true;
    h.advance(3000);
    h.frame();
    await h.tick();
    assert.equal(h.mic.open, false);

    // On again, then the panel is unplugged: Kiosko stops the source, and the microphone is shut at that very moment.
    h.screen.off = false;
    h.frame();
    await h.tick();
    await until(() => h.mic.open, 'it listens again');
    h.screen.present = false;
    h.refresh();
    assert.equal(h.mic.open, false, 'shut synchronously, not on the next tick');
    assert.equal(h.mic.opened, 3);
    assert.equal(h.mic.closed, 3);
  } finally {
    h.done();
  }
});

test('at hours it may not listen it does not, and says when it will', async () => {
  resetSeen();
  const h = harness({}, { listenFrom: '14:00', listenTo: '18:00' });
  try {
    h.refresh();
    h.frame();
    await h.tick();
    assert.equal(h.mic.opened, 0);
    assert.equal(h.data?.state, 'hours');
    assert.equal(h.data?.until, '14:00');
    assert.ok(h.frame().some((t) => /Listens again at/.test(t)));
    h.advance(4.5 * 3_600_000);
    h.frame();
    await h.tick();
    await until(() => h.mic.open, 'it listens at 14:30');
    h.advance(4 * 3_600_000);
    h.frame();
    await h.tick();
    assert.equal(h.mic.open, false, 'and stops at 18:00');
  } finally {
    h.done();
  }
});

test('without whisper.cpp or a capture program it says so, and opens nothing', async () => {
  resetSeen();
  const noEngine = harness({ which: () => null });
  try {
    noEngine.refresh();
    noEngine.frame();
    await noEngine.tick();
    await until(() => noEngine.data?.state === 'no-engine', 'no engine');
    assert.equal(noEngine.mic.opened, 0);
    assert.equal(noEngine.order.length, 0);
    assert.ok(noEngine.frame().some((t) => /whisper/.test(t)));
  } finally {
    noEngine.done();
  }
  resetSeen();
  const noCapture = harness({ openCapture: () => null }, { input: 'monitor' });
  try {
    noCapture.refresh();
    noCapture.frame();
    await noCapture.tick();
    await until(() => noCapture.data?.state === 'no-capture', 'no capture');
    assert.deepEqual(noCapture.order, ['engine', 'engine stopped']);
    assert.equal(noCapture.data?.listening, false);
  } finally {
    noCapture.done();
  }
});

test('a server of yours: on this machine only, unless the local network is allowed; never the internet', async () => {
  resetSeen();
  for (const [url, lan, ok] of [['http://127.0.0.1:8080', false, true], ['http://192.168.1.5:8080', false, false], ['http://192.168.1.5:8080', true, true], ['https://stt.example.com', true, false]] as const) {
    const h = harness({}, { serverUrl: url, allowLan: lan });
    try {
      h.refresh();
      h.frame();
      await h.tick();
      await until(() => h.data?.state === (ok ? 'listening' : 'error'), `${url} ${ok}`);
      assert.equal(h.order.includes('engine'), false, 'no local engine with a server of yours');
      assert.equal(h.mic.opened, ok ? 1 : 0);
    } finally {
      h.done();
    }
    resetSeen();
  }
});

/** Every file under `dir`, with its size and time. */
function files(dir: string, out = new Map<string, string>()): Map<string, string> {
  let list: string[];
  try {
    list = readdirSync(dir);
  } catch {
    return out;
  }
  for (const f of list) {
    const p = join(dir, f);
    const s = statSync(p);
    if (s.isDirectory()) files(p, out);
    else out.set(p, `${s.size}:${s.mtimeMs}`);
  }
  return out;
}

test('no audio is written to disk: the data and cache folders, the temp folder and the working folder hold none afterwards', async () => {
  resetSeen();
  const tmp = mkdtempSync(join(tmpdir(), 'captions-nodisk-'));
  const oldTmp = process.env.TMPDIR;
  // A whisper-server look-alike that only counts the WAVs it is sent (in memory).
  let wavs = 0;
  const srv = createServer((req, res) => {
    let n = 0;
    req.on('data', (b: Buffer) => (n += b.length));
    req.on('end', () => {
      if (n > 44) wavs++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ language: 'english', text: ' Good morning everyone.' }));
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const watched = [tmp, process.cwd()];
  let real: Capture | null = null;
  const h = harness({ startServer: async () => ({ url, stop: async () => {} }), engineFor: (u) => whisperClient(u), openCapture: () => (real = fakeCapture(join(import.meta.dirname, 'fixtures', 'en.wav'), { speed: 8 })) });
  watched.push(h.cacheDir);
  // From here on, whatever asks for a temporary folder gets this empty one.
  process.env.TMPDIR = tmp;
  const before = new Map([...watched.flatMap((d) => [...files(d)])]);
  try {
    h.refresh();
    h.frame();
    await h.tick();
    await until(() => (h.data?.lines.length ?? 0) > 0, 'a caption from the recording', 5000);
    assert.ok(wavs > 0);
    assert.equal(h.data!.lines[0]!.text, 'Good morning everyone.');
  } finally {
    (real as Capture | null)?.stop();
    h.screen.present = false;
    h.refresh();
    await new Promise<void>((r) => srv.close(() => r()));
  }
  const after = new Map([...watched.flatMap((d) => [...files(d)])]);
  const changed = [...after].filter(([p, v]) => before.get(p) !== v).map(([p]) => p);
  // Only the "seen" mark: a number, in the RAM cache folder.
  assert.deepEqual(changed.map((p) => p.slice(h.cacheDir.length + 1)), ['seen-live']);
  assert.match(readFileSync(changed[0]!, 'utf8'), /^\d+$/);
  for (const p of after.keys()) {
    if (p.includes(`${join('src', 'fixtures')}`) || p.includes('node_modules') || p.includes('.git')) continue;
    const head = readFileSync(p).subarray(0, 12).toString('latin1');
    assert.ok(!(head.startsWith('RIFF') && head.endsWith('WAVE')), `a WAV on disk: ${p}`);
  }
  assert.equal(files(tmp).size, 0, 'nothing in the temp folder');
  if (oldTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = oldTmp;
  h.done();
  rmSync(tmp, { recursive: true, force: true });
});

test('half an hour of speech through the whole pipeline, with an engine that falls behind: memory stays flat and every buffer within its limit', async (t) => {
  resetSeen();
  const RATE = 16_000;
  // An engine slower than real time: it falls behind, and the oldest sentences are dropped instead of piling up.
  let calls = 0;
  const engine: Engine = { transcribe: (s) => (calls++, new Promise((r) => setTimeout(() => r({ text: `sentence of ${s.length} samples`, lang: 'en', ms: 150 }), 150))) };
  const h = harness({ engineFor: () => engine });
  try {
    h.refresh();
    h.frame();
    await h.tick();
    await until(() => h.mic.open, 'the microphone opens');
    if (global.gc) global.gc();
    const heap0 = process.memoryUsage().heapUsed;
    const rss0 = process.memoryUsage().rss;
    const capacity = h.session.held().chunkerCapacity;
    let maxPending = 0;
    let maxSamples = 0;
    let seed = 1;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
    // 30 min, made a second at a time and never stored: 6 s of talk, 2 s of pause, over a quiet room.
    const second = new Int16Array(RATE);
    for (let s = 0; s < 30 * 60; s++) {
      const talking = s % 8 < 6;
      for (let i = 0; i < RATE; i++) {
        const t = (s * RATE + i) / RATE;
        const env = talking ? 0.03 + 0.97 * Math.abs(Math.sin(Math.PI * 4 * t)) ** 2 : 0;
        second[i] = Math.round(rnd() * 20 + env * 3000 * (Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t)));
      }
      h.mic.say(new Uint8Array(second.buffer));
      const held = h.session.held();
      maxPending = Math.max(maxPending, held.pending);
      maxSamples = Math.max(maxSamples, held.samples);
      assert.equal(held.chunkerCapacity, capacity, 'the chunker never grows');
      // The panel keeps painting it (a frame a second of audio), the engine works in between.
      if (s % 2 === 0) {
        h.advance(1000);
        h.frame();
        await h.tick();
      }
    }
    if (global.gc) global.gc();
    const heap = process.memoryUsage().heapUsed - heap0;
    const rss = process.memoryUsage().rss - rss0;
    t.diagnostic(`30 min of audio: heap +${(heap / 1048576).toFixed(1)} MB, RSS +${(rss / 1048576).toFixed(1)} MB, ${calls} engine requests for 225 sentences, at most ${maxPending} sentences (${(maxSamples / RATE).toFixed(1)} s of audio) waiting, chunker ${(capacity / RATE).toFixed(1)} s fixed`);
    assert.equal(maxPending, MAX_PENDING, 'it fell behind, up to the limit');
    assert.ok(calls < 225, `${calls} requests for 225 sentences: the oldest were dropped`);
    assert.ok(maxSamples <= (MAX_PENDING + 1) * 10 * RATE, `held ${maxSamples} samples`);
    assert.ok(heap < 40 * 1024 * 1024, `heap grew ${Math.round(heap / 1048576)} MB`);
    assert.ok(rss < 120 * 1024 * 1024, `RSS grew ${Math.round(rss / 1048576)} MB`);
    assert.ok((h.data?.lines.length ?? 0) <= 40, 'the text kept is capped too');
    assert.ok((h.data?.lines.length ?? 0) > 0);
  } finally {
    h.done();
  }
});
