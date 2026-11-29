/** What the `captions/captions` source hands to the widgets. Plain data: it crosses to the screens' threads by copy. */

export type CaptionState =
  /** Not running: no captions widget is on a panel right now. */
  | 'idle'
  /** Outside the hours it may listen. */
  | 'hours'
  /** No whisper.cpp `whisper-server` found, and no server URL set. */
  | 'no-engine'
  /** No program to capture audio with (or no device for "this computer's sound"). */
  | 'no-capture'
  /** Downloading the Whisper model (`progress`). */
  | 'downloading'
  /** Loading the model into the engine. */
  | 'starting'
  /** The microphone (or the computer's sound) is open and captions come. */
  | 'listening'
  /** Something failed (`error`); it tries again a little later. */
  | 'error';

export interface Caption {
  id: number;
  /** When the utterance ended (or, for the one in progress, when it was last heard), epoch ms. */
  at: number;
  text: string;
  /** The language heard, ISO 639-1 (`es`), when the engine says. */
  lang?: string;
  /** Another person starts speaking here (only engines that tell: whisper.cpp with a tinydiarize model). */
  turn?: boolean;
}

export interface AudioDevice {
  /** What the capture program takes (`alsa_input.pci-0000_00_1f.3.analog-stereo`, `MacBook Pro Microphone`). */
  value: string;
  label: string;
}

export interface CaptionsData {
  state: CaptionState;
  /** The microphone, or the computer's sound, is open right now: the panel shows "● Listening". */
  listening: boolean;
  /** Someone is speaking right now (the voice detector says so). */
  speaking?: boolean;
  /** What it listens to. `file`: a test recording given in KIOSKO_CAPTIONS_FAKE_CAPTURE. */
  input: 'microphone' | 'monitor' | 'file';
  /** The Whisper model in use (`base-q5_1`) or `server` for a server of yours. */
  model: string;
  /** The language set (`auto` or a code) and the last one heard. */
  language: string;
  heard?: string;
  /** What was said, oldest first (the last few minutes, in memory only). */
  lines: Caption[];
  /** The utterance being spoken now, as heard so far; replaced by a line when it ends. */
  partial?: Caption;
  /** Translations of `lines`, by the same ids, when a translated widget is on a panel. */
  translated: Caption[];
  translateWith: 'whisper' | 'llm';
  /** Target language of the translations (`en` with Whisper). */
  translateTo: string;
  translateError?: string;
  /** Download progress of the model, 0..1. */
  progress?: number;
  /** In English, for the log and the tile. */
  error?: string;
  /** With `hours`: when it may listen again, "HH:MM". */
  until?: string;
  /** Capture devices seen (never opened to list them): for the source's device option. */
  devices: { inputs: AudioDevice[]; outputs: AudioDevice[] };
  /** The latest utterance's latency (end of speech → text) and how long the engine took per second of audio. */
  stats?: { latencyMs: number; rtf: number };
}
