/**
 * Live captions on the panel: what is said in the room or in a call,
 * transcribed on this machine by Whisper (whisper.cpp), and translated if
 * you want. Listens only while a captions widget is on a panel, shows
 * "● Listening" whenever it does, and never sends or stores the audio.
 */
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { MODEL_HOST } from './models.ts';
import { captionsSource, VERSION } from './source.ts';
import { live } from './widget-live.ts';
import { translated } from './widget-translated.ts';

export { captionsSource, startWatch, sourceOptions } from './source.ts';
export { live } from './widget-live.ts';
export { translated } from './widget-translated.ts';
export { startSession } from './session.ts';
export { Chunker } from './vad.ts';
export { captureCommand, commandFor } from './capture.ts';
export { allowed } from './guard.ts';
export { whisperClient, startServer } from './engine.ts';
export type * from './types.ts';

export default definePlugin({
  id: 'captions',
  name: L('Live captions', 'Subtítulos en directo', 'Live-Untertitel', '实时字幕', '即時字幕'),
  version: VERSION,
  description: L(
    'Live captions on the panel: what is said in the room or in a call, transcribed on this machine by Whisper (whisper.cpp), and translated if you want. For people who hear badly, and meetings in another language. It listens only while a captions widget is on a panel, shows "● Listening" whenever it does, and the audio never leaves this computer nor is written to disk.',
    'Subtítulos en directo en el panel: lo que se dice en la sala o en una llamada, transcrito en este equipo por Whisper (whisper.cpp), y traducido si quieres. Para quien oye mal, y para reuniones en otro idioma. Solo escucha mientras haya un widget de subtítulos en un panel, muestra «● Escuchando» siempre que lo hace, y el audio nunca sale de este ordenador ni se escribe en disco.',
    'Live-Untertitel auf dem Panel: was im Raum oder in einem Anruf gesagt wird, auf diesem Rechner von Whisper (whisper.cpp) transkribiert und auf Wunsch übersetzt. Für Schwerhörige und Besprechungen in einer anderen Sprache. Hört nur zu, solange ein Untertitel-Widget auf einem Panel ist, zeigt dann immer „● Hört zu“, und der Ton verlässt diesen Computer nie und wird nie auf die Platte geschrieben.',
    '在面板上显示实时字幕：房间里或通话中说的话，由 Whisper（whisper.cpp）在本机转写，并可翻译。适合听力不好的人，也适合外语会议。只在面板上有字幕小组件时收听，收听时始终显示「● 正在收听」；音频绝不离开这台电脑，也绝不写入磁盘。',
    '在面板上顯示即時字幕：房間裡或通話中說的話，由 Whisper（whisper.cpp）在本機轉寫，並可翻譯。適合聽力不好的人，也適合外語會議。只在面板上有字幕小工具時收聽，收聽時始終顯示「● 正在收聽」；音訊絕不離開這台電腦，也絕不寫入磁碟。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-captions#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-captions',
  icon: 'captions',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  permissions: {
    // The model download; and, only if you allow it, a whisper-server or LLM of yours on the local network.
    network: [MODEL_HOST, 'lan'],
    exec: ['whisper-server', 'pw-record', 'pw-dump', 'parec', 'pactl', 'arecord', 'ffmpeg'],
    // Where it looks for whisper-server besides the PATH (existence only), and a model file of yours.
    files: ['/opt/homebrew/bin', '/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', 'user'],
    devices: ['microphone', 'audio'],
    // Only to play a test recording instead of the microphone (see README, "Trying it without a microphone").
    env: ['KIOSKO_CAPTIONS_FAKE_CAPTURE', 'KIOSKO_CAPTIONS_FAKE_LOOP', 'KIOSKO_CAPTIONS_FAKE_SPEED'],
  },
  resources: { memoryMb: 400, cpu: 'high' },
  widgets: [live, translated],
  sources: [captionsSource],
  templates: [
    {
      id: 'captions',
      name: L('Captions', 'Subtítulos', 'Untertitel', '字幕', '字幕'),
      icon: 'captions',
      wide: [{ x: 0, y: 0, w: 1, h: 1, widgets: [['live', { maxLines: 3 }]] }],
    },
    {
      id: 'meeting',
      name: L('Meeting with translation', 'Reunión con traducción', 'Besprechung mit Übersetzung', '会议（含翻译）', '會議（含翻譯）'),
      icon: 'languages',
      wide: [
        { x: 0, y: 0, w: 0.5, h: 1, widgets: ['live'] },
        { x: 0.5, y: 0, w: 0.5, h: 1, widgets: ['translated'] },
      ],
      tall: [
        { x: 0, y: 0, w: 1, h: 0.5, widgets: ['live'] },
        { x: 0, y: 0.5, w: 1, h: 0.5, widgets: ['translated'] },
      ],
    },
  ],
});
