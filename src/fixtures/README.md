# Test recordings

Synthetic speech, 16 kHz mono 16-bit, made with [Piper](https://github.com/rhasspy/piper) 1.2
in Docker (`piper-tts` on `python:3.11-slim`, resampled with sox), never with a microphone:

| File | Text | Voice | Voice's data licence |
|---|---|---|---|
| `en.wav` | Good morning everyone. Let's start the weekly meeting. | `en_US-ljspeech-medium` | LJ Speech: public domain |
| `es.wav` | Buenos días a todos. Empezamos la reunión semanal. | `es_ES-davefx-medium` | CC0 |

They feed the fake capture and the integration test against a real whisper.cpp
(`src/engine.integration.test.ts`, skipped where whisper-server isn't installed).
