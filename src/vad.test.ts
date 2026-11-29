/**
 * The voice detector and chunker on synthetic audio: a voiced, syllabic
 * signal for speech, white noise for the room, made here, never recorded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chunker, levelDb, type Chunk } from './vad.ts';

const RATE = 16_000;
/** Pseudo-random, repeatable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}
const amp = (db: number) => 32767 * 10 ** (db / 20);

/** Audio built from parts: speech-like (a 140 Hz voice with harmonics, syllables at 4 Hz), noise or silence. */
function audio(parts: { kind: 'speech' | 'noise' | 'silence'; ms: number; db?: number }[], floorDb = -70): Int16Array {
  const n = parts.reduce((a, p) => a + (p.ms * RATE) / 1000, 0);
  const out = new Int16Array(n);
  const r = rng(7);
  let i = 0;
  for (const p of parts) {
    const len = (p.ms * RATE) / 1000;
    for (let k = 0; k < len; k++, i++) {
      const t = k / RATE;
      let v = r() * amp(floorDb);
      if (p.kind === 'speech') {
        const env = 0.03 + 0.97 * Math.abs(Math.sin(Math.PI * 4 * t)) ** 2;
        const voice = Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t) + 0.3 * Math.sin(2 * Math.PI * 420 * t) + 0.2 * r();
        v += (voice / 1.6) * env * amp(p.db ?? -20);
      } else if (p.kind === 'noise') v += r() * amp(p.db ?? -40);
      out[i] = Math.max(-32768, Math.min(32767, Math.round(v)));
    }
  }
  return out;
}

function run(samples: Int16Array, o = {}): Chunk[] {
  const out: Chunk[] = [];
  const c = new Chunker(o, (x) => out.push(x));
  c.pushSamples(samples);
  return out;
}
const finals = (cs: Chunk[]) => cs.filter((c) => c.kind === 'final');
/** A cheap fingerprint of samples. */
const sum = (s: Int16Array) => s.reduce((a, v, i) => (a + v * ((i % 7) + 1)) | 0, 0);

test('levels: silence is the floor, a full-scale square wave 0 dBFS', () => {
  assert.equal(levelDb(new Int16Array(320), 0, 320), -100);
  assert.ok(Math.abs(levelDb(new Int16Array(320).fill(32767), 0, 320)) < 0.01);
});

test('one sentence between silences: one final, with a little before and after, and partials while it lasts', () => {
  const cs = run(audio([{ kind: 'silence', ms: 1000 }, { kind: 'speech', ms: 2500 }, { kind: 'silence', ms: 1500 }]));
  const f = finals(cs);
  assert.equal(f.length, 1);
  assert.ok(f[0]!.startMs >= 600 && f[0]!.startMs <= 1000, `starts at ${f[0]!.startMs}`);
  assert.ok(f[0]!.endMs >= 3400 && f[0]!.endMs <= 3800, `ends at ${f[0]!.endMs}`);
  assert.equal(f[0]!.samples.length, ((f[0]!.endMs - f[0]!.startMs) * RATE) / 1000);
  const partials = cs.filter((c) => c.kind === 'partial');
  // One a second of utterance (its 2.5 s, the pre-roll and the pause that ends it make 3.5 s).
  assert.equal(partials.length, 3, 'one a second');
  assert.ok(partials[0]!.samples.length < partials[1]!.samples.length);
  assert.ok(partials.every((p) => p.startMs === f[0]!.startMs), 'the same utterance');
});

test('a pause ends a sentence; a short breath does not', () => {
  const two = finals(run(audio([{ kind: 'speech', ms: 1500 }, { kind: 'silence', ms: 1200 }, { kind: 'speech', ms: 1500 }, { kind: 'silence', ms: 1000 }])));
  assert.equal(two.length, 2);
  const one = finals(run(audio([{ kind: 'speech', ms: 1500 }, { kind: 'silence', ms: 300 }, { kind: 'speech', ms: 1500 }, { kind: 'silence', ms: 1000 }])));
  assert.equal(one.length, 1);
  assert.ok(one[0]!.endMs - one[0]!.startMs > 3000);
});

test('a click is not speech; silence and steady noise hand out nothing', () => {
  assert.equal(finals(run(audio([{ kind: 'silence', ms: 500 }, { kind: 'speech', ms: 100 }, { kind: 'silence', ms: 1500 }]))).length, 0);
  assert.equal(run(audio([{ kind: 'silence', ms: 5000 }])).length, 0);
  // A fan that is on from the start: the floor rises to it within the window, and then nothing more.
  const fan = run(audio([{ kind: 'noise', ms: 30_000, db: -40 }], -40));
  assert.ok(fan.every((c) => c.startMs < 5000), `only the first seconds: ${fan.map((c) => c.startMs).join(', ')}`);
  assert.ok(finals(fan).length <= 1);
});

test('long speech is cut into utterances of at most maxUtteranceMs, without losing audio', () => {
  const f = finals(run(audio([{ kind: 'speech', ms: 25_000 }, { kind: 'silence', ms: 1000 }]), { maxUtteranceMs: 10_000 }));
  assert.equal(f.length, 3);
  for (const x of f) assert.ok(x.endMs - x.startMs <= 10_000 + 1);
  for (let i = 1; i < f.length; i++) assert.equal(f[i]!.startMs, f[i - 1]!.endMs, 'back to back');
});

test('in a noisy room the floor rises with the noise and speech over it is still heard', () => {
  const out: Chunk[] = [];
  const c = new Chunker({}, (x) => out.push(x));
  c.pushSamples(audio([{ kind: 'noise', ms: 3000, db: -38 }], -38));
  assert.ok(c.noiseFloorDb > -45, `floor ${c.noiseFloorDb}`);
  c.pushSamples(audio([{ kind: 'speech', ms: 2000, db: -12 }, { kind: 'noise', ms: 1500, db: -38 }], -38));
  assert.equal(finals(out).length, 1);
});

test('sensitivity: a quiet voice is heard at 100 %, not at 0 %', () => {
  const quiet = audio([{ kind: 'silence', ms: 2000 }, { kind: 'speech', ms: 2000, db: -46 }, { kind: 'silence', ms: 1500 }], -62);
  assert.equal(finals(run(quiet, { sensitivity: 100 })).length, 1);
  assert.equal(finals(run(quiet, { sensitivity: 0 })).length, 0);
});

test('bytes from the pipe, split anywhere (odd sizes too), give the same as the samples', () => {
  const s = audio([{ kind: 'silence', ms: 800 }, { kind: 'speech', ms: 2000 }, { kind: 'silence', ms: 1200 }]);
  const bytes = new Uint8Array(s.buffer.slice(0));
  const viaBytes: Chunk[] = [];
  const c = new Chunker({}, (x) => viaBytes.push(x));
  const r = rng(3);
  for (let i = 0; i < bytes.length; ) {
    const n = 1 + Math.floor(Math.abs(r()) * 3001);
    c.push(bytes.subarray(i, i + n));
    i += n;
  }
  const viaSamples = run(s);
  assert.equal(viaBytes.length, viaSamples.length);
  viaBytes.forEach((x, i) => assert.deepEqual([x.kind, x.startMs, x.endMs, x.samples.length], [viaSamples[i]!.kind, viaSamples[i]!.startMs, viaSamples[i]!.endMs, viaSamples[i]!.samples.length]));
  // Compared as a hash, never with deepEqual: a failing diff of two 50 000-sample arrays takes gigabytes.
  assert.equal(sum(viaBytes.at(-1)!.samples), sum(viaSamples.at(-1)!.samples));
});

test('reset forgets the sentence in progress: its buffers are zeroed and nothing is handed out', () => {
  const out: Chunk[] = [];
  const c = new Chunker({ partialMs: 0 }, (x) => out.push(x));
  c.pushSamples(audio([{ kind: 'silence', ms: 500 }, { kind: 'speech', ms: 1500 }]));
  assert.equal(c.speaking, true);
  c.reset();
  assert.equal(c.speaking, false);
  const inside = c as unknown as { utt: Int16Array; ring: Int16Array; frameBuf: Int16Array };
  for (const buf of [inside.utt, inside.ring, inside.frameBuf]) assert.ok(buf.every((v) => v === 0));
  c.pushSamples(audio([{ kind: 'silence', ms: 1500 }]));
  assert.equal(out.length, 0);
});
