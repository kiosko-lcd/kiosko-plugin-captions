/**
 * Against a real whisper.cpp, only where there is one: `whisper-server` on
 * the PATH (or KIOSKO_CAPTIONS_WHISPER_SERVER) and a ggml model in
 * KIOSKO_CAPTIONS_MODEL. Elsewhere (CI) it is skipped. The test recordings
 * are synthetic speech (src/fixtures/README.md), never a microphone.
 *
 *   KIOSKO_CAPTIONS_WHISPER_SERVER=/path/whisper-server KIOSKO_CAPTIONS_MODEL=/path/ggml-base-q5_1.bin npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeCapture } from './capture-process.ts';
import { startServer, which, whisperClient } from './engine.ts';
import { startSession, type SessionOptions } from './session.ts';
import type { CaptionsData } from './types.ts';
import { pcmOf } from './wav.ts';

const bin = process.env.KIOSKO_CAPTIONS_WHISPER_SERVER || which('whisper-server');
const model = process.env.KIOSKO_CAPTIONS_MODEL;
const skip = !bin || !model || !existsSync(model) ? 'needs whisper-server and KIOSKO_CAPTIONS_MODEL' : false;
const fixture = (name: string) => join(import.meta.dirname, 'fixtures', name);
const samplesOf = (name: string) => {
  const pcm = pcmOf(new Uint8Array(readFileSync(fixture(name))));
  return new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
};

test('a real whisper-server transcribes the English and Spanish recordings', { skip, timeout: 120_000 }, async () => {
  const s = await startServer({ bin: bin!, model: model!, threads: 4, cwd: tmpdir(), signal: new AbortController().signal });
  try {
    const c = whisperClient(s.url);
    const en = await c.transcribe(samplesOf('en.wav'), { language: 'auto' });
    assert.equal(en.lang, 'en');
    assert.match(en.text.toLowerCase(), /good morning,? everyone.*weekly meeting/);
    const es = await c.transcribe(samplesOf('es.wav'), { language: 'auto' });
    assert.equal(es.lang, 'es');
    assert.match(es.text.toLowerCase(), /buenos días a todos.*semanal/);
    const tr = await c.transcribe(samplesOf('es.wav'), { language: 'es', translate: true });
    assert.match(tr.text.toLowerCase(), /good morning/);
  } finally {
    await s.stop();
  }
});

test('the whole pipeline: the recording as the microphone, the voice detector, a real engine, a caption', { skip, timeout: 120_000 }, async () => {
  const o: SessionOptions = {
    input: 'microphone', device: '', tool: 'auto', language: 'auto', chineseScript: 'auto', model: 'base-q5_1', modelPath: model!, enginePath: bin!, serverUrl: '',
    threads: 4, fitContext: true, sensitivity: 50, showPartial: true, translateWith: 'whisper', translateTo: 'en', llmUrl: '', llmModel: '', allowLan: false,
    listenFrom: '', listenTo: '', onlyWorkHours: false, forgetAfterMs: 0,
  };
  const ac = new AbortController();
  let last: CaptionsData | undefined;
  startSession(o, ac.signal, (d) => (last = d), {
    now: Date.now, platform: process.platform as 'linux', env: {}, tickMs: 100, seen: () => Date.now(), which: () => null,
    spawn: () => { throw new Error('unused'); },
    ensureModel: async () => model!,
    startServer: (x) => startServer({ ...x, cwd: tmpdir() }),
    engineFor: (u) => whisperClient(u),
    openCapture: () => fakeCapture(fixture('es.wav'), { speed: 2 }),
    listDevices: async () => ({ inputs: [], outputs: [] }),
    fetch, cpus: cpus().length, log: () => {}, locale: 'es',
  });
  try {
    const end = Date.now() + 60_000;
    while (!last?.lines.length && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    assert.match(last!.lines.map((l) => l.text).join(' ').toLowerCase(), /buenos días a todos/);
    assert.equal(last!.listening, true);
  } finally {
    ac.abort();
  }
  assert.equal(last!.listening, false);
});
