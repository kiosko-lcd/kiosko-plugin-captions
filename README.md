# kiosko-plugin-captions

Live captions on the panel: what is said in the room or in a call, transcribed on this machine by Whisper (whisper.cpp), and translated if you want. For people who hear badly, and meetings in another language. It listens only while a captions widget is on a panel, shows "● Listening" whenever it does, and the audio never leaves this computer nor is written to disk.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![Live captions](docs/live.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-captions`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-captions
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then install the engine, whisper.cpp (see *Requirements*).

## What it does on your machine

- **Microphone**: records from the microphone, or from this computer's sound if you choose, **only while a captions widget is on a panel**, with "● Listening" on it the whole time. See *Privacy* below.
- **Runs**: `whisper-server`, `pw-record`, `pw-dump`, `parec`, `pactl`, `arecord`, `ffmpeg`.
- **Internet**: `huggingface.co`, once, to download the Whisper model you pick. Nothing else; never the audio or the text.
- **Local network**: only if you turn it on, for a whisper-server or an LLM of yours on another computer at home.

## Requirements

- **whisper.cpp's `whisper-server`** (MIT), on the PATH or set in
  **whisper-server program**:
  - macOS: `brew install whisper-cpp` (installs `whisper-server`).
  - Linux: your distribution's whisper.cpp package if it has one, or build it:
    `git clone https://github.com/ggml-org/whisper.cpp && cd whisper.cpp && cmake -B build && cmake --build build -j --config Release`,
    then put `build/bin/whisper-server` on the PATH.
  - Windows: the `whisper-bin-x64.zip` of a
    [release](https://github.com/ggml-org/whisper.cpp/releases), unzipped
    anywhere; point **whisper-server program** at `whisper-server.exe`.
  - Or one you already run: **whisper-server already running**
    (`http://127.0.0.1:8080`).
- **Something to capture audio with**: Linux has it already (PipeWire's
  `pw-record`, or `parec`/`arecord`); macOS and Windows need
  [`ffmpeg`](https://ffmpeg.org) on the PATH (`brew install ffmpeg`,
  `winget install ffmpeg`).
- The model (below) is downloaded by the plugin the first time captions
  start.

### Why whisper.cpp's server

It is the most practical engine on all three systems: one native program,
no Python, CPU-only by default (Metal, CUDA or Vulkan if built with them),
installable from Homebrew, distributions and release zips. Its server keeps
the model loaded, so each sentence costs only its own transcription; the
plugin starts it on `127.0.0.1` only while captions run, and stops it with
them. `whisper-stream` would do the capture itself (SDL2, no device
choice, no "this computer's sound" on Linux) and could not be shared by the
two widgets; faster-whisper is faster on some machines but needs Python and
CTranslate2 installed. Speaker changes are marked when the engine gives
them (a `tdrz` tinydiarize model, English only).

## Models, CPU and latency

Multilingual whisper.cpp models, downloaded once into the plugin's data
folder (`…/kiosko/data/captions/models`) from huggingface.co and checked
against their SHA-256:

| Model | Download | Engine memory | CPU, language set | CPU, detected | Latency per sentence | Quality |
|---|---|---|---|---|---|---|
| `tiny` | 78 MB | ~130 MB | ~10 % of a core | ~30 % | ~0.3–0.5 s | rough; misses words |
| `tiny-q5_1` | 32 MB | | | | | like `tiny`, smaller |
| `base-q5_1` **(default)** | 60 MB | ~130 MB | ~25 % | ~70 % | ~0.8 s | good for English and Spanish |
| `base` | 148 MB | ~215 MB | ~25 % | ~65 % | ~0.8 s | the same as `base-q5_1` |
| `small-q5_1` | 190 MB | ~310 MB | ~90 % | ~280 % | 2.5–5 s | best; good Chinese |
| `small` | 488 MB | | | | | like `small-q5_1`, larger |

Measured on an Intel Core i9-11900KB (8 cores, 16 threads, AVX2, no GPU),
whisper.cpp 1.9.6, 4 threads, while someone speaks (6 s of talk, 2 s of
pause), with **Show words as they are heard** off. With it on (the
default), the sentence in progress is transcribed again about once a second,
which roughly doubles the CPU (base-q5_1: ~170 % of a core with the
language detected). Silence costs nothing: the voice detector sends the
engine only speech. "Latency" is from the end of a sentence to its text on
the panel. Set the spoken language when you know it: detecting it costs
more than transcribing.

Whisper base writes Chinese in either script and sometimes mishears it;
`small-q5_1` with the language set to Chinese is much better.

## How it listens

- **Only while it is seen.** Kiosko runs the source while a captions widget
  is on an enabled screen whose panel is connected, and stops it at once
  when the panel goes away. Inside, the plugin listens only while a captions
  widget is actually being painted for a panel: not while its page isn't
  the one on show, its tile shows another widget, the screen is switched off,
  or only the editor's preview shows it. The widget leaves a time stamp in
  the plugin's RAM cache folder every second while it is painted; when it
  stops (2.5 s), the capture is closed and the engine stopped.
- **"● Listening"** (a red dot, and the word where there is room) is on the
  widget the whole time the microphone, or the computer's sound, is open.
  Your system's sound settings also show a recording stream named
  *Kiosko captions*.
- **Hours.** **Listen only from / until** (`09:00`–`18:00`) and **Only in
  work hours** (the working week of Settings).
- **This computer's sound**, to caption a video call: on Linux the monitor of
  an output (PipeWire or PulseAudio; the default output, or pick one); on
  macOS a loopback device such as BlackHole; on Windows "Stereo Mix" or
  VB-Cable.
- In a tile shared with other widgets, it listens during its own turn only.
  It never gives its turn away when nobody speaks unless you turn **When it
  has nothing to show** to pass it (then it stops listening until it is
  shown again).

## Translation

The **Translated captions** widget shows each finished sentence translated:

- **Whisper** (default): Whisper's own translation, into English only, by
  the same engine; costs one more pass per sentence.
- **A local LLM**: any OpenAI-compatible server on this machine (Ollama
  `http://127.0.0.1:11434/v1`, llama.cpp's `llama-server`, LM Studio),
  into any language; only the text of each sentence is sent to it. The
  [LLM plugin](https://github.com/kiosko-lcd/kiosko-plugin-llm) can watch
  that server's speed on another tile.

Translation runs only while a translated widget is on a panel.

## Privacy

What is captured, where it goes, and what stays:

- **Captured**: the microphone (or the computer's sound, if you choose it),
  as 16 kHz mono samples, only while a captions widget is on a panel, at
  the hours you allow, with "● Listening" showing.
- **Where the audio goes**: through a pipe from the capture program into
  Kiosko's memory; a voice detector keeps the last moments (fixed-size
  buffers, at most ~10 s of one sentence, plus at most 4 sentences waiting
  for the engine); each sentence is sent to whisper-server **on
  127.0.0.1**, as the body of one HTTP request built in memory, and its
  buffer is zeroed once transcribed. Silence is never sent.
- **Never written to disk**: no recording, no temporary file. No command the
  plugin runs names an output file (an allowlist checks every one before it
  runs), and whisper-server is never given `--convert`, the only option
  that would make it write the audio to a temporary file. The test suite
  checks the data, cache, temporary and working folders after a run.
- **Nothing leaves the machine**: whisper-server must be on this computer;
  one on your local network only if you turn on **Allow servers on the local
  network**; one on the internet is refused whatever the options say. The
  same goes for the LLM, which only ever gets text. The plugin's only
  internet request is the model download from huggingface.co, which sends
  nothing but the request.
- **The text**: kept in memory for **Forget what was said after** (10 min by
  default; 0: until Kiosko stops), never on disk, and shown on the panel
  for **Clear after a silence of** (1 min). The only file the plugin writes
  while it runs is the "seen" time stamp (a number) in its RAM cache folder.
- **Logs** say when it starts and stops listening and why, never what was
  said.

People in the room may not know they are being transcribed: tell them,
and mind the law where you are about recording conversations.

## Trying it without a microphone

`KIOSKO_CAPTIONS_FAKE_CAPTURE=/path/to/speech.wav` (16 kHz, mono, 16-bit)
replaces the capture with that recording, played at real speed, then
silence (`KIOSKO_CAPTIONS_FAKE_LOOP=1`: again every 3 s). The widget then
says "Listening (test file)". `scripts/bench.ts` runs a recording through
the whole pipeline with a real whisper-server and prints each caption with
its latency and the CPU used; `src/engine.integration.test.ts` does it in
the tests where `whisper-server` and `KIOSKO_CAPTIONS_MODEL` are there.

## Widgets

### Live captions — `captions/live`

What is said in the room or in a call, as it is said: the last lines, large, newest at the bottom. Transcribed on this machine by Whisper; listens only while this is on a panel, with "● Listening" showing.

![Live captions](docs/live.png)

Uses: `captions/captions`.

| Option | Type | Default | |
|---|---|---|---|
| `maxLines` | number | `3` | Lines. How many lines of captions; fewer are bigger. |
| `clearAfterMs` | duration (ms) | `60000` | Clear after a silence of. Then the widget shows that nobody is speaking (and counts as empty). 0: keep the last lines. |
| `showLanguage` | boolean | `true` | Show the language |

### Translated captions — `captions/translated`

Live captions translated: into English by Whisper itself, or into any language by a local LLM (Ollama, llama.cpp, LM Studio). For a meeting in a language you don't speak. Everything stays on this machine.

![Translated captions](docs/translated.png)

Uses: `captions/captions`.

| Option | Type | Default | |
|---|---|---|---|
| `maxLines` | number | `3` | Lines. How many lines of captions; fewer are bigger. |
| `clearAfterMs` | duration (ms) | `60000` | Clear after a silence of. Then the widget shows that nobody is speaking (and counts as empty). 0: keep the last lines. |
| `showOriginal` | boolean | `false` | Show the original under each line |

## Data sources

### Live captions — `captions/captions`

What is said in the room or in a call, transcribed on this machine by Whisper (whisper.cpp), and translated if you want. Listens only while a captions widget is on a panel; the audio never leaves this computer and is never written to disk. Options are set once in Kiosko → Settings → Data sources.

| Option | Type | Default | |
|---|---|---|---|
| `input` | `microphone` \| `monitor` | `"microphone"` | Listen to. This computer's sound: on Linux, what plays on an output (PipeWire or PulseAudio); on macOS a loopback device (BlackHole), on Windows "Stereo Mix" or VB-Cable. |
| `device` | string | `""` | Device. Empty: the system default (its default output, for its sound). The list shows the inputs and outputs seen. |
| `language` | language | `"auto"` | Spoken language. Detect it: Whisper guesses for every sentence (a meeting in two languages works). Fixed: more accurate and a little faster. |
| `chineseScript` | `auto` \| `hans` \| `hant` | `"auto"` | Chinese characters. Whisper writes Chinese in either script; this nudges it towards one. |
| `model` | `tiny` \| `tiny-q5_1` \| `base` \| `base-q5_1` \| `small` \| `small-q5_1` | `"base-q5_1"` | Whisper model. Downloaded once from huggingface.co into the plugin's data folder. Larger: more accurate, more CPU. |
| `showPartial` | boolean | `true` | Show words as they are heard. The sentence being spoken, in a dimmer colour, corrected when it ends. About twice the CPU; off: whole sentences only. |
| `translateWith` | `whisper` \| `llm` | `"whisper"` | Translate with. Only while a translated captions widget is on a panel. A local LLM: Ollama, llama.cpp or LM Studio on this machine; only the text goes to it. |
| `translateTo` | language | `"en"` | Translate into (LLM) |
| `llmUrl` | string | `"http://127.0.0.1:11434/v1"` | LLM server (OpenAI-compatible). Ollama: http://127.0.0.1:11434/v1 · llama-server: http://127.0.0.1:8080/v1 · LM Studio: http://127.0.0.1:1234/v1. |
| `llmModel` | string | `"qwen2.5:3b"` | LLM model |
| `listenFrom` | string | `""` | Listen only from. Empty: at any hour. |
| `listenTo` | string | `""` | Listen only until |
| `onlyWorkHours` | boolean | `false` | Only in work hours. The working week of Settings. |
| `forgetAfterMs` | duration (ms) | `600000` | Forget what was said after. The text is only in memory, and goes after this long. 0: when Kiosko stops. |
| `sensitivity` | number | `50` | Voice sensitivity. Higher hears quieter voices, and more noise. |
| `serverUrl` | string | `""` | whisper-server already running. Empty: Kiosko starts its own while captions run. On this machine (or the local network, if allowed below); never the internet. |
| `allowLan` | boolean | `false` | Allow servers on the local network. For a whisper-server or an LLM on another computer at home: the audio (or the text) then leaves this one. |
| `enginePath` | string | `""` | whisper-server program. Empty: looked for on the PATH (whisper-server, whisper-cpp-server). |
| `modelPath` | string | `""` | Model file of your own. A whisper.cpp ggml .bin; replaces the model above (nothing is downloaded). |
| `threads` | number | `0` | CPU threads. 0: half the cores, at most 4. |
| `fitContext` | boolean | `true` | Encode only what was said. Several times faster on short sentences; turn it off if words go missing. |
| `tool` | `auto` \| `pw-record` \| `parec` \| `arecord` \| `ffmpeg` | `"auto"` | Capture program. Automatic: pw-record, parec, arecord or ffmpeg on Linux; ffmpeg on macOS and Windows. |

## Development

```sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
```

To try it in a running Kiosko without publishing: `kiosko plugins link .` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(`kiosko/` and `kiosko-plugins/kiosko-plugin-captions/`) and run `npm install` in
`kiosko/`; its workspaces link every plugin found in `../kiosko-plugins`.

## License

MIT
