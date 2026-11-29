/**
 * The engine client against a fake whisper-server (what it sends, in
 * memory; what it makes of the answers), and starting/stopping a local
 * server, with a stand-in program named whisper-server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioCtx, cleanText, collapseRepeats, parseInference, startServer, whisperClient } from './engine.ts';
import { llmTranslate } from './translate.ts';

const body = (req: IncomingMessage) => new Promise<Buffer>((r) => { const parts: Buffer[] = []; req.on('data', (b: Buffer) => parts.push(b)); req.on('end', () => r(Buffer.concat(parts))); });

/** A whisper-server look-alike on a free local port. */
async function fakeServer(answer: (fields: Record<string, string>, wav: Buffer) => { status?: number; json: unknown }) {
  const seen: { fields: Record<string, string>; wav: Buffer }[] = [];
  const srv = createServer(async (req, res) => {
    const raw = await body(req);
    const form = await new Request('http://x', { method: 'POST', body: raw, headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData();
    const fields: Record<string, string> = {};
    let wav = Buffer.alloc(0);
    for (const [k, v] of form) {
      if (typeof v === 'string') fields[k] = v;
      else wav = Buffer.from(await v.arrayBuffer());
    }
    seen.push({ fields, wav });
    const a = answer(fields, wav);
    res.writeHead(a.status ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(a.json));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

test('each utterance goes as a WAV in the request body, with the language, the prompt and the context to encode', async () => {
  const s = await fakeServer(() => ({ json: { task: 'transcribe', language: 'spanish', text: ' Buenos días a todos.\n', segments: [{ text: ' Buenos días a todos.', no_speech_prob: 0.01 }] } }));
  try {
    const samples = new Int16Array(16_000 * 2).map((_, i) => Math.round(Math.sin(i / 10) * 1000));
    const r = await whisperClient(s.url).transcribe(samples, { language: 'es', prompt: 'Hola.' });
    assert.equal(r.text, 'Buenos días a todos.');
    assert.equal(r.lang, 'es');
    const [{ fields, wav }] = s.seen as [{ fields: Record<string, string>; wav: Buffer }];
    assert.deepEqual(fields, { response_format: 'verbose_json', temperature: '0', language: 'es', translate: 'false', prompt: 'Hola.', audio_ctx: String(audioCtx(samples.length)) });
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
    assert.equal(wav.subarray(8, 12).toString(), 'WAVE');
    assert.equal(wav.readUInt32LE(24), 16_000);
    assert.equal(wav.length, 44 + samples.length * 2);
    assert.equal(wav.readInt16LE(44 + 2 * 100), samples[100]);
  } finally {
    await s.close();
  }
});

test('translate asks for it; a server error is an error', async () => {
  const s = await fakeServer((f) => (f.translate === 'true' ? { json: { language: 'spanish', text: ' Good morning, everyone.' } } : { status: 500, json: { error: 'failed to read audio data' } }));
  try {
    const c = whisperClient(`${s.url}/`);
    assert.equal((await c.transcribe(new Int16Array(16_000), { language: 'auto', translate: true })).text, 'Good morning, everyone.');
    await assert.rejects(c.transcribe(new Int16Array(16_000), { language: 'auto' }), /failed to read audio data/);
  } finally {
    await s.close();
  }
});

test('what Whisper makes up over silence is dropped, repeats are said once, unlikely speech left out', () => {
  assert.equal(cleanText(' Subtítulos realizados por la comunidad de Amara.org'), '');
  assert.equal(cleanText('[BLANK_AUDIO]'), '');
  assert.equal(cleanText('(music)'), '');
  assert.equal(cleanText('字幕由Amara.org社区提供'), '');
  assert.equal(cleanText('Thank you for watching!'), '');
  assert.equal(cleanText('  Hello   there. '), 'Hello there.');
  assert.equal(collapseRepeats('这个屏幕显示实时字幕。这个屏幕显示实时字幕。'), '这个屏幕显示实时字幕。');
  assert.equal(collapseRepeats('We are over budget. We are over budget.'), 'We are over budget.');
  // Whisper's loops ("no no no no no no…") are cut to one round of the phrase.
  assert.equal(collapseRepeats('no no no no no no wait'), 'no no wait');
  assert.equal(collapseRepeats('thank you so much thank you so much thank you so much '), 'thank you so much');
  const t = parseInference({ language: 'english', text: ' Hi. Ghost.', segments: [{ text: ' Hi.', no_speech_prob: 0.1 }, { text: ' Ghost.', no_speech_prob: 0.95 }] }, 12);
  assert.deepEqual(t, { text: 'Hi.', lang: 'en', ms: 12 });
  assert.equal(parseInference({ text: ' A [SPEAKER_TURN] B' }, 1).turn, true);
  assert.equal(parseInference({ text: 'x', segments: [{ text: 'a', speaker: '0' }, { text: 'b', speaker: '1' }] }, 1).turn, true);
});

test('the context to encode fits the utterance: a second of margin, at least 256, at most the 30 s window', () => {
  assert.equal(audioCtx(16_000), 256);
  assert.equal(audioCtx(16_000 * 5), 320);
  assert.equal(audioCtx(16_000 * 60), 1500);
});

test('an LLM translates the text (never audio), through the OpenAI-compatible chat endpoint', async () => {
  let sent: { model: string; messages: { role: string; content: string }[] } | undefined;
  const srv = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    sent = JSON.parse((await body(req)).toString());
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '<think>hmm</think>"Guten Morgen zusammen."' } }] }));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  try {
    const port = (srv.address() as { port: number }).port;
    assert.equal(await llmTranslate('Good morning everyone.', { url: `http://127.0.0.1:${port}/v1`, model: 'qwen2.5:3b', to: 'German' }), 'Guten Morgen zusammen.');
    assert.equal(sent!.model, 'qwen2.5:3b');
    assert.match(sent!.messages[0]!.content, /into German/);
    assert.equal(sent!.messages[1]!.content, 'Good morning everyone.');
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

// A stand-in for whisper-server: a Node script with that name that answers /health once "loaded".
const STANDIN = `#!/usr/bin/env node
const http = require('node:http');
const a = process.argv.slice(2);
const port = Number(a[a.indexOf('--port') + 1]);
if (a[a.indexOf('-m') + 1].includes('missing')) { console.error('error: failed to open model'); process.exit(1); }
if (a[a.indexOf('--host') + 1] !== '127.0.0.1') process.exit(3);
setTimeout(() => http.createServer((q, r) => r.end(q.url === '/health' ? '{"status":"ok"}' : '{}')).listen(port, '127.0.0.1'), 300);
`;

test('starting a local whisper-server: on 127.0.0.1, ready when it answers, gone when stopped', { skip: process.platform === 'win32' && 'a shebang script stands in for it' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'captions-engine-'));
  const bin = join(dir, 'whisper-server');
  writeFileSync(bin, STANDIN);
  writeFileSync(join(dir, 'package.json'), '{"type":"commonjs"}');
  chmodSync(bin, 0o755);
  try {
    const s = await startServer({ bin, model: join(dir, 'ggml-base.bin'), threads: 2, cwd: dir, signal: new AbortController().signal });
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(`${s.url}/health`)).status, 200);
    await s.stop();
    assert.ok(s.child.exitCode !== null || s.child.signalCode !== null);
    await assert.rejects(fetch(`${s.url}/health`));
    // Left running when the process ends (Kiosko stopped without stopping its sources): killed with it.
    const script = `import { startServer } from ${JSON.stringify(join(import.meta.dirname, 'engine.ts'))};
const s = await startServer({ bin: ${JSON.stringify(bin)}, model: ${JSON.stringify(join(dir, 'ggml-base.bin'))}, threads: 1, cwd: ${JSON.stringify(dir)}, signal: new AbortController().signal });
console.log(s.child.pid); process.exit(0);`;
    const { execFileSync } = await import('node:child_process');
    const pid = Number(execFileSync(process.execPath, ['--conditions=source', '--input-type=module', '-e', script], { encoding: 'utf8' }).trim());
    assert.ok(pid > 0);
    await new Promise((r) => setTimeout(r, 300));
    assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the engine went with the process that started it');
    await assert.rejects(startServer({ bin, model: join(dir, 'missing.bin'), threads: 2, cwd: dir, signal: new AbortController().signal }), /failed to open model/);
    // Through the allowlist: a server on all addresses is never started.
    await assert.rejects(startServer({ bin: join(dir, 'whisper-cli'), model: join(dir, 'ggml-base.bin'), threads: 2, cwd: dir, signal: new AbortController().signal }), /not allowed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
