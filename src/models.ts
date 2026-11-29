/**
 * The Whisper models (whisper.cpp's ggml files, multilingual), downloaded
 * once into the plugin's data folder (`dataDir/models`) from the
 * whisper.cpp model repository on Hugging Face, and checked against their
 * SHA-256 before use. A model is not audio: it is the only thing this
 * plugin writes to disk, and only when you pick one that isn't there.
 *
 * Sizes and hashes are those of huggingface.co/ggerganov/whisper.cpp
 * (`X-Linked-Size`, `X-Linked-ETag`), checked on 2026-11-29.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

export interface ModelInfo {
  id: string;
  bytes: number;
  sha256: string;
}

export const MODELS: readonly ModelInfo[] = [
  { id: 'tiny', bytes: 77_691_713, sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21' },
  { id: 'tiny-q5_1', bytes: 32_152_673, sha256: '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7' },
  { id: 'base', bytes: 147_951_465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' },
  { id: 'base-q5_1', bytes: 59_707_625, sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898' },
  { id: 'small', bytes: 487_601_967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' },
  { id: 'small-q5_1', bytes: 190_085_487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' },
];

export const MODEL_IDS = MODELS.map((m) => m.id) as unknown as readonly ['tiny', 'tiny-q5_1', 'base', 'base-q5_1', 'small', 'small-q5_1'];
export type ModelId = (typeof MODEL_IDS)[number];

export const MODEL_HOST = 'huggingface.co';
export const modelUrl = (id: string): string => `https://${MODEL_HOST}/ggerganov/whisper.cpp/resolve/main/ggml-${id}.bin`;
export const modelFile = (dataDir: string, id: string): string => join(dataDir, 'models', `ggml-${id}.bin`);
export const modelOf = (id: string): ModelInfo | undefined => MODELS.find((m) => m.id === id);

/** "60 MB" */
export const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export interface DownloadDeps {
  fetch: typeof fetch;
  signal: AbortSignal;
  /** 0..1 as it goes. */
  onProgress?: (p: number) => void;
}

/**
 * The model's path, downloading it first when it isn't there (to a `.part`
 * file, hashed as it comes, renamed only when the hash is right).
 */
export async function ensureModel(dataDir: string, id: string, deps: DownloadDeps): Promise<string> {
  const info = modelOf(id);
  if (!info) throw new Error(`unknown model ${id}`);
  const file = modelFile(dataDir, id);
  if (existsSync(file) && statSync(file).size === info.bytes) return file;
  await mkdir(join(dataDir, 'models'), { recursive: true });
  const part = `${file}.part`;
  const res = await deps.fetch(modelUrl(id), { signal: deps.signal, redirect: 'follow', headers: { 'user-agent': 'kiosko-plugin-captions' } });
  if (!res.ok || !res.body) throw new Error(`model download: HTTP ${res.status}`);
  const hash = createHash('sha256');
  const out = createWriteStream(part);
  let got = 0;
  let last = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
      const p = Math.min(1, got / info.bytes);
      if (p - last >= 0.01) {
        last = p;
        deps.onProgress?.(p);
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    await rm(part, { force: true });
    throw err;
  }
  const sum = hash.digest('hex');
  if (got !== info.bytes || sum !== info.sha256) {
    await rm(part, { force: true });
    throw new Error(`model download: ${id} came wrong (${got} bytes, sha256 ${sum.slice(0, 12)}…)`);
  }
  await rename(part, file);
  return file;
}
