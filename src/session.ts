/**
 * The captions session: what the source's `watch` runs. Every `tickMs` it
 * asks whether a captions widget is on a panel right now (seen.ts) and
 * whether it may listen at this hour; when both, it starts the engine, then
 * opens the capture; when either stops being true, or Kiosko stops the
 * source (the panel went away, the widget was removed), it closes the
 * capture at once, forgets the audio and stops the engine.
 *
 * The audio only ever lives in the capture pipe, the chunker's buffers
 * (vad.ts) and the body of the request to the engine (engine.ts); each
 * utterance's samples are zeroed once transcribed. What is kept is the
 * text, in memory, for `forgetAfterMs`.
 */
import { hanScript, type Workday } from '@kiosko/sdk';
import type { CaptureSpec, CaptureTool, Input, Platform } from './capture.ts';
import type { Capture } from './capture-process.ts';
import type { Engine, LocalServer, Spawn } from './engine.ts';
import { ENGINE_NAMES } from './guard.ts';
import { urlRefused } from './hosts.ts';
import { mayListen, nextStart } from './hours.ts';
import type { ModelId } from './models.ts';
import { SEEN_GRACE_MS, type SeenKind } from './seen.ts';
import { llmTranslate } from './translate.ts';
import type { AudioDevice, Caption, CaptionsData, CaptionState } from './types.ts';
import { Chunker, type Chunk } from './vad.ts';

export interface SessionOptions {
  input: Input;
  device: string;
  tool: CaptureTool;
  language: string;
  chineseScript: 'auto' | 'hans' | 'hant';
  model: ModelId;
  modelPath: string;
  enginePath: string;
  serverUrl: string;
  threads: number;
  fitContext: boolean;
  sensitivity: number;
  /** Transcribe the sentence being spoken every second or so, so words show as they come (more CPU). */
  showPartial: boolean;
  translateWith: 'whisper' | 'llm';
  translateTo: string;
  llmUrl: string;
  llmModel: string;
  allowLan: boolean;
  listenFrom: string;
  listenTo: string;
  onlyWorkHours: boolean;
  forgetAfterMs: number;
}

export interface SessionDeps {
  now: () => number;
  platform: Platform;
  env: NodeJS.ProcessEnv;
  /** How often it checks whether to run. */
  tickMs: number;
  seen: (kind: SeenKind) => number;
  which: (name: string) => string | null;
  spawn: Spawn;
  ensureModel: (id: string, o: { signal: AbortSignal; onProgress: (p: number) => void }) => Promise<string>;
  startServer: (o: { bin: string; model: string; threads: number; signal: AbortSignal }) => Promise<Pick<LocalServer, 'url' | 'stop'>>;
  engineFor: (url: string) => Engine;
  openCapture: (spec: CaptureSpec) => Capture | null;
  listDevices: () => Promise<{ inputs: AudioDevice[]; outputs: AudioDevice[] }>;
  fetch: typeof fetch;
  cpus: number;
  log: (m: string) => void;
  locale: string;
  workday?: Workday;
}

/** How long the text stays (and the most lines) kept in memory. */
const MAX_LINES = 40;
/** Sentences waiting for the engine, at most: the oldest goes when it falls further behind. */
export const MAX_PENDING = 4;
/** The most audio taken from the pipe at once (2 s). */
export const MAX_BACKLOG_BYTES = 2 * 16_000 * 2;
const RETRY_MS = { error: 15_000, 'no-engine': 30_000, 'no-capture': 30_000 } as const;

const LANG_NAMES: Record<string, string> = { en: 'English', es: 'Spanish', de: 'German', zh: 'Chinese', fr: 'French', it: 'Italian', pt: 'Portuguese', ca: 'Catalan', eu: 'Basque', gl: 'Galician', nl: 'Dutch', pl: 'Polish', ru: 'Russian', uk: 'Ukrainian', ja: 'Japanese', ko: 'Korean', ar: 'Arabic', hi: 'Hindi', tr: 'Turkish', sv: 'Swedish' };

export const threadsFor = (o: Pick<SessionOptions, 'threads'>, cpus: number): number => (o.threads > 0 ? o.threads : Math.max(1, Math.min(4, Math.floor(cpus / 2))));

export interface Session {
  stop(): void;
  /** For tests: the data now. */
  data(): CaptionsData;
  /** For tests: check now instead of waiting for the next tick. */
  tick(): void;
  /** For tests: how much audio is held, in samples (waiting for the engine, and the chunker's fixed buffers). */
  held(): { pending: number; partial: number; samples: number; chunkerCapacity: number };
}

export function startSession(o: SessionOptions, signal: AbortSignal, emit: (d: CaptionsData) => void, deps: SessionDeps): Session {
  const fake = !!deps.env.KIOSKO_CAPTIONS_FAKE_CAPTURE;
  let state: CaptionState = 'idle';
  let listening = false;
  let speaking = false;
  let error: string | undefined;
  let translateError: string | undefined;
  let progress: number | undefined;
  let heard: string | undefined;
  let stats: CaptionsData['stats'];
  let devices: CaptionsData['devices'] = { inputs: [], outputs: [] };
  let lines: Caption[] = [];
  let translated: Caption[] = [];
  let partial: Caption | undefined;
  let nextId = 1;
  let retryAt = 0;
  let run: AbortController | null = null;
  let capture: Capture | null = null;
  let server: Pick<LocalServer, 'url' | 'stop'> | null = null;
  let chunker: Chunker | null = null;
  let engine: Engine | null = null;
  let finals: { c: Chunk; wall: number }[] = [];
  let pendingPartial: Chunk | null = null;
  let busy = false;
  let lastPartialAt = 0;
  let lastPartialMs = 0;
  let wantTranslation = false;
  let ended = false;
  let emitTimer: ReturnType<typeof setTimeout> | undefined;

  const translateTo = o.translateWith === 'whisper' ? 'en' : o.translateTo;
  const data = (): CaptionsData => ({
    state,
    listening,
    ...(speaking ? { speaking } : {}),
    input: fake ? 'file' : o.input,
    model: o.serverUrl ? 'server' : o.modelPath ? 'custom' : o.model,
    language: o.language,
    ...(heard ? { heard } : {}),
    lines,
    ...(partial ? { partial } : {}),
    translated,
    translateWith: o.translateWith,
    translateTo,
    ...(translateError ? { translateError } : {}),
    ...(progress !== undefined && state === 'downloading' ? { progress } : {}),
    ...(error && (state === 'error' || state === 'no-capture' || state === 'no-engine') ? { error } : {}),
    ...(state === 'hours' && nextStart(o) ? { until: nextStart(o)! } : {}),
    devices,
    ...(stats ? { stats } : {}),
  }) as CaptionsData;
  const publish = (now = false) => {
    if (ended) return;
    if (now) {
      clearTimeout(emitTimer);
      emitTimer = undefined;
      emit(data());
      return;
    }
    if (emitTimer) return;
    emitTimer = setTimeout(() => {
      emitTimer = undefined;
      if (!ended) emit(data());
    }, 60);
  };
  const set = (s: CaptionState, extra: { error?: string } = {}) => {
    const changed = s !== state || extra.error !== error;
    state = s;
    error = extra.error;
    if (changed) publish(true);
  };

  /** Closes the capture first (the microphone is free at once), then the rest. */
  const stopRun = (next: CaptionState) => {
    const wasOn = listening;
    run?.abort();
    run = null;
    capture?.stop();
    capture = null;
    listening = false;
    speaking = false;
    chunker?.reset();
    chunker = null;
    for (const f of finals) f.c.samples.fill(0);
    finals = [];
    pendingPartial?.samples.fill(0);
    pendingPartial = null;
    partial = undefined;
    engine = null;
    const s = server;
    server = null;
    void s?.stop();
    if (wasOn) deps.log(`stopped listening (${next})`);
    set(next);
  };

  const script = (): 'hans' | 'hant' => (o.chineseScript !== 'auto' ? o.chineseScript : hanScript(deps.locale)?.startsWith('Hant') ? 'hant' : 'hans');
  const promptFor = (): string | undefined => {
    const lang = o.language !== 'auto' ? o.language : heard;
    // Chinese: only the hint of the script (the last sentence, in the other script, would undo it).
    if (lang === 'zh') return script() === 'hant' ? '以下是普通話的句子。' : '以下是普通话的句子。';
    const prev = lines.at(-1);
    return prev && deps.now() - prev.at < 30_000 && (!lang || prev.lang === lang) ? prev.text.slice(-160) : undefined;
  };

  const forget = () => {
    const cut = deps.now() - o.forgetAfterMs;
    if (o.forgetAfterMs > 0 && lines.length && lines[0]!.at < cut) {
      lines = lines.filter((l) => l.at >= cut);
      translated = translated.filter((l) => l.at >= cut);
      publish();
    }
  };

  async function translate(line: Caption, samples: Int16Array, sig: AbortSignal): Promise<void> {
    try {
      let text: string;
      if (line.lang === translateTo) text = line.text;
      else if (o.translateWith === 'whisper') {
        const r = await engine!.transcribe(samples, { language: o.language, translate: true, fitContext: o.fitContext, signal: sig });
        text = r.text;
      } else {
        const refused = urlRefused(o.llmUrl, o.allowLan);
        if (refused) throw new Error(refused);
        text = await llmTranslate(line.text, { url: o.llmUrl, model: o.llmModel, to: LANG_NAMES[translateTo] ?? translateTo, signal: AbortSignal.any([sig, AbortSignal.timeout(20_000)]), fetch: deps.fetch });
      }
      translateError = undefined;
      if (text) translated = [...translated, { id: line.id, at: line.at, text, lang: translateTo, ...(line.turn ? { turn: true } : {}) }].slice(-MAX_LINES);
    } catch (err) {
      if (sig.aborted) return;
      translateError = err instanceof Error ? err.message : String(err);
    }
    publish();
  }

  async function pump(sig: AbortSignal): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      while (!sig.aborted && engine && (finals.length || pendingPartial)) {
        const f = finals.shift();
        const c = f?.c ?? pendingPartial!;
        if (!f) pendingPartial = null;
        try {
          if (!f) lastPartialAt = deps.now();
          const r = await engine.transcribe(c.samples, { language: o.language, prompt: promptFor(), fitContext: o.fitContext, signal: sig });
          if (!f) lastPartialMs = r.ms;
          if (sig.aborted) return;
          if (r.lang) heard = r.lang;
          if (f) {
            partial = undefined;
            const latencyMs = Math.max(0, deps.now() - f.wall);
            stats = { latencyMs, rtf: Math.round((r.ms / Math.max(1, c.endMs - c.startMs)) * 100) / 100 };
            if (r.text) {
              const line: Caption = { id: nextId++, at: deps.now(), text: r.text, ...(r.lang ? { lang: r.lang } : {}), ...(r.turn ? { turn: true } : {}) };
              lines = [...lines, line].slice(-MAX_LINES);
              publish();
              if (wantTranslation) await translate(line, c.samples, sig);
            }
          } else if (r.text && !finals.length) {
            partial = { id: 0, at: deps.now(), text: r.text, ...(r.lang ? { lang: r.lang } : {}) };
          }
          publish();
        } catch (err) {
          if (sig.aborted) return;
          deps.log(`transcription failed: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          c.samples.fill(0);
        }
      }
    } finally {
      busy = false;
    }
  }

  async function start(): Promise<void> {
    const ac = new AbortController();
    run = ac;
    const sig = ac.signal;
    error = undefined;
    set('starting');
    try {
      devices = await deps.listDevices().catch(() => devices);
      if (sig.aborted) return;
      // The engine first: the microphone opens only once something can listen.
      if (o.serverUrl) {
        const refused = urlRefused(o.serverUrl, o.allowLan);
        if (refused) throw new Error(refused);
        engine = deps.engineFor(o.serverUrl);
      } else {
        const bin = o.enginePath.trim() || ENGINE_NAMES.map((n) => deps.which(n)).find((p): p is string => !!p);
        if (!bin) {
          run = null;
          retryAt = deps.now() + RETRY_MS['no-engine'];
          return set('no-engine', { error: 'whisper-server (whisper.cpp) not found' });
        }
        const model = o.modelPath.trim() || (await deps.ensureModel(o.model, { signal: sig, onProgress: (p) => ((progress = p), state !== 'downloading' ? set('downloading') : publish()) }));
        if (sig.aborted) return;
        set('starting');
        const s = await deps.startServer({ bin, model, threads: threadsFor(o, deps.cpus), signal: sig });
        if (sig.aborted) return void s.stop();
        server = s;
        engine = deps.engineFor(s.url);
      }
      const spec: CaptureSpec = { platform: deps.platform, tool: o.tool, input: o.input, device: o.device.trim(), devices };
      const cap = deps.openCapture(spec);
      if (!cap) {
        retryAt = deps.now() + RETRY_MS['no-capture'];
        stopRun('no-capture');
        error = o.input === 'monitor' ? 'no device for the computer\'s sound' : 'no program to capture audio with';
        return publish(true);
      }
      if (sig.aborted) return cap.stop();
      capture = cap;
      chunker = new Chunker({ sensitivity: o.sensitivity, partialMs: o.showPartial ? 1000 : 0 }, (c) => {
        speaking = chunker?.speaking ?? false;
        if (c.kind === 'final') {
          pendingPartial?.samples.fill(0);
          pendingPartial = null;
          finals.push({ c, wall: deps.now() });
          // Too far behind: the oldest goes (a live caption late by a minute helps no one).
          while (finals.length > MAX_PENDING) finals.shift()!.c.samples.fill(0);
        } else {
          // A partial costs as much as a final of its length: not more often than the engine can keep up with,
          // and never while a final waits.
          // In a pause the sentence may be ending: its final is coming, and a partial now would only delay it.
          if (finals.length || busy || c.silentMs >= 200 || deps.now() - lastPartialAt < Math.max(1000, lastPartialMs * 2)) return void c.samples.fill(0);
          pendingPartial?.samples.fill(0);
          pendingPartial = c;
        }
        void pump(sig);
      });
      let wasSpeaking = false;
      cap.onData((b) => {
        // The pipe is read as it comes (no queue in Node; the OS pipe holds 64 KB and the recorder drops
        // what doesn't fit). If the event loop was held up and a lot arrives at once, only the last
        // seconds are kept: late captions of old audio help no one.
        if (b.length > MAX_BACKLOG_BYTES) b = b.subarray((b.length - MAX_BACKLOG_BYTES + 1) & ~1);
        chunker?.push(b);
        const now = chunker?.speaking ?? false;
        if (now !== wasSpeaking) {
          wasSpeaking = now;
          speaking = now;
          publish();
        }
      });
      cap.onExit((why) => {
        if (sig.aborted) return;
        deps.log(why);
        retryAt = deps.now() + 5000;
        stopRun('error');
        error = why;
        publish(true);
      });
      listening = true;
      deps.log(`listening: ${cap.what}${o.device ? ` (${o.device})` : ''}, ${o.serverUrl ? `server ${o.serverUrl}` : `model ${o.modelPath || o.model}`}`);
      set('listening');
    } catch (err) {
      if (sig.aborted) return;
      const m = err instanceof Error ? err.message : String(err);
      deps.log(`can't start: ${m}`);
      retryAt = deps.now() + RETRY_MS.error;
      stopRun('error');
      error = m;
      publish(true);
    }
  }

  const tick = () => {
    if (ended) return;
    const now = deps.now();
    forget();
    const live = now - deps.seen('live') < SEEN_GRACE_MS;
    const tr = now - deps.seen('translated') < SEEN_GRACE_MS;
    wantTranslation = tr;
    const onPanel = live || tr;
    const allowed = mayListen(o, now, deps.workday);
    if (!onPanel || !allowed) {
      const next: CaptionState = onPanel ? 'hours' : 'idle';
      if (run) stopRun(next);
      else if (state !== next && !(state === 'error' && onPanel)) set(next);
      return;
    }
    if (!run && now >= retryAt) void start();
  };

  const timer = setInterval(tick, deps.tickMs);
  timer.unref?.();
  const end = () => {
    if (ended) return;
    clearInterval(timer);
    stopRun('idle');
    clearTimeout(emitTimer);
    ended = true;
    lines = [];
    translated = [];
  };
  signal.addEventListener('abort', end, { once: true });
  publish(true);
  tick();
  const held = () => {
    const pendingSamples = finals.reduce((a, f) => a + f.c.samples.length, 0) + (pendingPartial?.samples.length ?? 0);
    return { pending: finals.length, partial: pendingPartial ? 1 : 0, samples: pendingSamples, chunkerCapacity: chunker?.capacity ?? 0 };
  };
  return { stop: end, data, tick, held };
}
