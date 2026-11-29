/**
 * Voice activity detection and chunking, in memory: raw 16-bit samples come
 * in from the capture pipe, utterances go out. An utterance starts when the
 * level rises a margin over the room's noise floor for a few frames (with a
 * little audio from just before, so the first syllable isn't cut), and ends
 * after a pause (`hangMs`) or at `maxUtteranceMs`. While it lasts, the
 * audio so far is handed out every `partialMs` too, so the words show as
 * they are said; the end hands out the whole of it once more, as final.
 *
 * Silence is never handed out, so the engine works only while someone
 * speaks. The buffers are fixed-size typed arrays, overwritten as it goes
 * and zeroed by `reset`: nothing of the audio outlives an utterance.
 */
export interface ChunkerOptions {
  rate?: number;
  /** Analysis frame. */
  frameMs?: number;
  /** 0..100: higher hears quieter voices (and more noise). */
  sensitivity?: number;
  /** A pause this long ends an utterance. */
  hangMs?: number;
  /** Shorter bursts (a cough, a click) are dropped. */
  minSpeechMs?: number;
  /** Longer speech is cut into utterances of this length. */
  maxUtteranceMs?: number;
  /** Audio kept from before the start. */
  preRollMs?: number;
  /** How often the utterance so far is handed out while it lasts. 0: never. */
  partialMs?: number;
  /** How far back the noise floor looks. */
  floorWindowMs?: number;
}

export interface Chunk {
  kind: 'partial' | 'final';
  /** A copy, for the caller to keep while it's transcribed. */
  samples: Int16Array;
  /** In ms of audio since the start of the stream. */
  startMs: number;
  endMs: number;
  /** How long it has been quiet at its end, in ms (a partial taken in a pause may be the end). */
  silentMs: number;
}

export const LEVEL_FLOOR_DB = -100;

/** Level of a frame in dBFS. */
export function levelDb(s: Int16Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) {
    const v = s[i]!;
    sum += v * v;
  }
  const n = to - from;
  if (n <= 0 || sum === 0) return LEVEL_FLOOR_DB;
  return Math.max(LEVEL_FLOOR_DB, 20 * Math.log10(Math.sqrt(sum / n) / 32768));
}

export class Chunker {
  private readonly rate: number;
  private readonly frame: number;
  private readonly margin: number;
  private readonly hang: number;
  private readonly minSpeech: number;
  private readonly maxLen: number;
  private readonly pre: number;
  private readonly partialEvery: number;
  private readonly onChunk: (c: Chunk) => void;

  /** Samples of the frame being filled. */
  private readonly frameBuf: Int16Array;
  private frameFill = 0;
  /** A byte left over from an odd-sized read. */
  private odd: number | null = null;
  /** The last `pre` samples, as a ring. */
  private readonly ring: Int16Array;
  private ringPos = 0;
  private ringFill = 0;
  /** The utterance. */
  private readonly utt: Int16Array;
  private uttLen = 0;
  private uttStart = 0;
  private speechFrames = 0;
  private silent = 0;
  private sinceSpeech = 0;
  private lastPartial = 0;
  private inSpeech = false;
  private floor = -70;
  private total = 0;
  /**
   * The level of every frame of the last few seconds (fixed size): the
   * floor is their minimum ("minimum statistics"), so it follows a fan or
   * a hum that is there from the start, while speech, which always dips
   * between syllables and words, keeps it low.
   */
  private readonly history: Float32Array;
  private historyPos = 0;
  private historyFill = 0;

  constructor(o: ChunkerOptions, onChunk: (c: Chunk) => void) {
    this.rate = o.rate ?? 16_000;
    const ms = (x: number) => Math.round((x * this.rate) / 1000);
    this.frame = ms(o.frameMs ?? 20);
    const sens = Math.max(0, Math.min(100, o.sensitivity ?? 50));
    this.margin = 18 - sens * 0.12;
    this.hang = ms(o.hangMs ?? 700);
    this.minSpeech = ms(o.minSpeechMs ?? 300);
    this.maxLen = ms(o.maxUtteranceMs ?? 10_000);
    this.pre = ms(o.preRollMs ?? 300);
    this.partialEvery = ms(o.partialMs ?? 1000);
    this.onChunk = onChunk;
    this.frameBuf = new Int16Array(this.frame);
    this.ring = new Int16Array(Math.max(1, this.pre));
    this.utt = new Int16Array(this.maxLen + this.pre + this.frame);
    this.history = new Float32Array(Math.round((o.floorWindowMs ?? 4000) / (o.frameMs ?? 20)));
  }

  /** The most audio this chunker ever holds, in samples (the utterance buffer, the pre-roll and a frame): fixed at construction. */
  get capacity(): number {
    return this.utt.length + this.ring.length + this.frameBuf.length;
  }

  /** Whether someone is speaking now. */
  get speaking(): boolean {
    return this.inSpeech;
  }

  /** Where the noise floor is, in dBFS (for tests and the log). */
  get noiseFloorDb(): number {
    return this.floor;
  }

  /** Raw bytes from the capture pipe: s16le, mono. */
  push(bytes: Uint8Array): void {
    let i = 0;
    if (this.odd !== null && bytes.length) {
      this.sample(((bytes[0]! << 8) | this.odd) << 16 >> 16);
      this.odd = null;
      i = 1;
    }
    for (; i + 1 < bytes.length; i += 2) this.sample(((bytes[i + 1]! << 8) | bytes[i]!) << 16 >> 16);
    if (i < bytes.length) this.odd = bytes[i]!;
  }

  /** Samples, already as numbers (the tests). */
  pushSamples(s: Int16Array): void {
    for (let i = 0; i < s.length; i++) this.sample(s[i]!);
  }

  /** Forgets everything heard, zeroing the buffers. No chunk is handed out. */
  reset(): void {
    this.frameBuf.fill(0);
    this.ring.fill(0);
    this.utt.fill(0);
    this.frameFill = this.ringPos = this.ringFill = this.uttLen = 0;
    this.speechFrames = this.silent = this.sinceSpeech = this.lastPartial = 0;
    this.inSpeech = false;
    this.odd = null;
    this.history.fill(0);
    this.historyPos = this.historyFill = 0;
    this.floor = -70;
  }

  private sample(v: number): void {
    this.frameBuf[this.frameFill++] = v;
    if (this.frameFill === this.frame) {
      this.frameFill = 0;
      this.onFrame();
    }
  }

  private ms(samples: number): number {
    return (samples / this.rate) * 1000;
  }

  private onFrame(): void {
    const db = levelDb(this.frameBuf, 0, this.frame);
    this.track(db);
    const threshold = Math.max(this.floor + this.margin, -55);
    const loud = db > threshold;
    this.total += this.frame;
    if (!this.inSpeech) {
      this.speechFrames = loud ? this.speechFrames + 1 : 0;
      if (this.speechFrames >= 3) {
        // Start: the pre-roll first (it holds the frames that tipped it too).
        this.inSpeech = true;
        this.uttLen = 0;
        const n = this.ringFill;
        for (let k = 0; k < n; k++) this.utt[this.uttLen++] = this.ring[(this.ringPos - n + k + this.ring.length * 2) % this.ring.length]!;
        this.append();
        this.uttStart = this.total - this.uttLen;
        this.silent = 0;
        this.sinceSpeech = 0;
        this.lastPartial = this.uttLen;
        return;
      }
      this.toRing();
      return;
    }
    this.append();
    this.silent = loud ? 0 : this.silent + this.frame;
    if (loud) this.sinceSpeech = this.uttLen;
    if (this.silent >= this.hang) return this.end();
    if (this.uttLen >= this.maxLen) return this.end(true);
    if (this.partialEvery > 0 && this.uttLen - this.lastPartial >= this.partialEvery) {
      this.lastPartial = this.uttLen;
      this.emit('partial', this.uttLen);
    }
  }

  /** The floor: the quietest frame of the window (down at once, up as soon as the quiet part leaves the window). */
  private track(db: number): void {
    this.history[this.historyPos] = db;
    this.historyPos = (this.historyPos + 1) % this.history.length;
    this.historyFill = Math.min(this.history.length, this.historyFill + 1);
    if (db < this.floor) this.floor = Math.max(db, -90);
    else if (this.historyPos % 10 === 0) {
      let min = Infinity;
      for (let i = 0; i < this.historyFill; i++) if (this.history[i]! < min) min = this.history[i]!;
      this.floor = Math.max(min, -90);
    }
  }

  private toRing(): void {
    for (let k = 0; k < this.frame; k++) {
      this.ring[this.ringPos] = this.frameBuf[k]!;
      this.ringPos = (this.ringPos + 1) % this.ring.length;
    }
    this.ringFill = Math.min(this.ring.length, this.ringFill + this.frame);
  }

  private append(): void {
    this.utt.set(this.frameBuf, this.uttLen);
    this.uttLen += this.frame;
  }

  private emit(kind: Chunk['kind'], len: number): void {
    this.onChunk({ kind, samples: this.utt.slice(0, len), startMs: this.ms(this.uttStart), endMs: this.ms(this.uttStart + len), silentMs: this.ms(this.silent) });
  }

  /** The utterance ends: handed out as final unless it was a click. `cut`: it went on, too long. */
  private end(cut = false): void {
    // Keep a little of the pause after the last loud frame; trim the rest.
    const len = cut ? this.uttLen : Math.min(this.uttLen, this.sinceSpeech + Math.round(this.rate * 0.2));
    const speech = this.sinceSpeech - Math.min(this.ringFill, this.pre);
    if (cut || speech >= this.minSpeech) this.emit('final', len);
    this.utt.fill(0, 0, this.uttLen);
    this.uttLen = 0;
    this.ring.fill(0);
    this.ringFill = 0;
    this.silent = 0;
    this.speechFrames = 0;
    if (cut) {
      // Still speaking: the next utterance goes on from here.
      this.uttStart = this.total;
      this.sinceSpeech = 0;
      this.lastPartial = 0;
      return;
    }
    this.inSpeech = false;
  }
}
