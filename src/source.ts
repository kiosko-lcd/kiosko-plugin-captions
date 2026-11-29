/**
 * The `captions/captions` source: one capture and one engine for every
 * captions widget, push-based (`watch`). Kiosko runs it while a captions
 * widget is on an enabled screen whose panel is there; inside, the session
 * (session.ts) listens only while a widget is actually being painted for a
 * panel, at the hours allowed.
 */
import { cpus } from 'node:os';
import { defineSource, t, type Infer, type SourceContext } from '@kiosko/sdk';
import { CAPTURE_TOOLS, type Platform } from './capture.ts';
import { listDevices, openCapture } from './capture-process.ts';
import { demoData } from './demo.ts';
import { guardedSpawn, startServer, which, whisperClient } from './engine.ts';
import { L, languageName, SPOKEN } from './i18n.ts';
import { ensureModel, megabytes, MODEL_IDS, modelOf } from './models.ts';
import { lastSeen } from './seen.ts';
import { startSession, type SessionDeps, type SessionOptions } from './session.ts';
import type { CaptionsData } from './types.ts';

export const VERSION = '0.1.0';
export const SOURCE_ID = 'captions';

const sizeOf = (id: string) => megabytes(modelOf(id)!.bytes);
const modelLabels = {
  tiny: L(`Tiny (${sizeOf('tiny')}): fastest, rough`, `Tiny (${sizeOf('tiny')}): el más rápido, aproximado`, `Tiny (${sizeOf('tiny')}): am schnellsten, grob`, `Tiny（${sizeOf('tiny')}）：最快，较粗略`, `Tiny（${sizeOf('tiny')}）：最快，較粗略`),
  'tiny-q5_1': L(`Tiny, compressed (${sizeOf('tiny-q5_1')})`, `Tiny, comprimido (${sizeOf('tiny-q5_1')})`, `Tiny, komprimiert (${sizeOf('tiny-q5_1')})`, `Tiny，压缩版（${sizeOf('tiny-q5_1')}）`, `Tiny，壓縮版（${sizeOf('tiny-q5_1')}）`),
  base: L(`Base (${sizeOf('base')})`, `Base (${sizeOf('base')})`, `Base (${sizeOf('base')})`, `Base（${sizeOf('base')}）`, `Base（${sizeOf('base')}）`),
  'base-q5_1': L(`Base, compressed (${sizeOf('base-q5_1')}): recommended`, `Base, comprimido (${sizeOf('base-q5_1')}): recomendado`, `Base, komprimiert (${sizeOf('base-q5_1')}): empfohlen`, `Base，压缩版（${sizeOf('base-q5_1')}）：推荐`, `Base，壓縮版（${sizeOf('base-q5_1')}）：推薦`),
  small: L(`Small (${sizeOf('small')}): best, slow`, `Small (${sizeOf('small')}): el mejor, lento`, `Small (${sizeOf('small')}): am besten, langsam`, `Small（${sizeOf('small')}）：最准，较慢`, `Small（${sizeOf('small')}）：最準，較慢`),
  'small-q5_1': L(`Small, compressed (${sizeOf('small-q5_1')}): for Chinese`, `Small, comprimido (${sizeOf('small-q5_1')}): para chino`, `Small, komprimiert (${sizeOf('small-q5_1')}): für Chinesisch`, `Small，压缩版（${sizeOf('small-q5_1')}）：适合中文`, `Small，壓縮版（${sizeOf('small-q5_1')}）：適合中文`),
};

const SPOKEN_OPTIONS = ['auto', ...SPOKEN] as const;
const AUTO = L('Detect it', 'Detectarlo', 'Erkennen', '自动识别', '自動辨識');
const spokenLabels = Object.fromEntries([['auto', AUTO], ...SPOKEN.map((c) => [c, languageName(c)])]);
const TARGETS = SPOKEN;
const targetLabels = Object.fromEntries(TARGETS.map((c) => [c, languageName(c)]));

export const sourceOptions = t.object({
  input: t.enum(['microphone', 'monitor'] as const, {
    default: 'microphone',
    labels: {
      microphone: L('The microphone (the room)', 'El micrófono (la sala)', 'Das Mikrofon (der Raum)', '麦克风（房间里的声音）', '麥克風（房間裡的聲音）'),
      monitor: L("This computer's sound (a call, a video)", 'El sonido de este ordenador (una llamada, un vídeo)', 'Der Ton dieses Computers (ein Anruf, ein Video)', '这台电脑的声音（通话、视频）', '這台電腦的聲音（通話、影片）'),
    },
    label: L('Listen to', 'Escuchar', 'Zuhören', '收听', '收聽'),
    help: L(
      "This computer's sound: on Linux, what plays on an output (PipeWire or PulseAudio); on macOS a loopback device (BlackHole), on Windows \"Stereo Mix\" or VB-Cable.",
      'El sonido de este ordenador: en Linux, lo que suena en una salida (PipeWire o PulseAudio); en macOS un dispositivo de bucle (BlackHole), en Windows «Mezcla estéreo» o VB-Cable.',
      'Der Ton dieses Computers: unter Linux, was auf einem Ausgang läuft (PipeWire oder PulseAudio); unter macOS ein Loopback-Gerät (BlackHole), unter Windows „Stereomix“ oder VB-Cable.',
      '这台电脑的声音：Linux 上为某个输出正在播放的声音（PipeWire 或 PulseAudio）；macOS 需回环设备（BlackHole），Windows 需「立体声混音」或 VB-Cable。',
      '這台電腦的聲音：Linux 上為某個輸出正在播放的聲音（PipeWire 或 PulseAudio）；macOS 需迴路裝置（BlackHole），Windows 需「立體聲混音」或 VB-Cable。',
    ),
  }),
  device: t.string({
    default: '',
    placeholder: 'default',
    choices: { source: 'captions/captions', list: 'devices' },
    label: L('Device', 'Dispositivo', 'Gerät', '设备', '裝置'),
    help: L(
      'Empty: the system default (its default output, for its sound). The list shows the inputs and outputs seen.',
      'Vacío: el predeterminado del sistema (su salida predeterminada, para su sonido). La lista muestra las entradas y salidas vistas.',
      'Leer: der Standard des Systems (sein Standardausgang, für seinen Ton). Die Liste zeigt die gesehenen Ein- und Ausgänge.',
      '留空 = 系统默认设备（收听电脑声音时为默认输出）。列表显示检测到的输入和输出。',
      '留空 = 系統預設裝置（收聽電腦聲音時為預設輸出）。清單顯示偵測到的輸入和輸出。',
    ),
  }),
  language: t.enum(SPOKEN_OPTIONS, {
    default: 'auto',
    labels: spokenLabels,
    label: L('Spoken language', 'Idioma hablado', 'Gesprochene Sprache', '说话的语言', '說話的語言'),
    help: L(
      'Detect it: Whisper guesses for every sentence (a meeting in two languages works). Fixed: more accurate and a little faster.',
      'Detectarlo: Whisper lo adivina en cada frase (vale para una reunión en dos idiomas). Fijo: más preciso y algo más rápido.',
      'Erkennen: Whisper rät bei jedem Satz (auch für Besprechungen in zwei Sprachen). Fest: genauer und etwas schneller.',
      '自动识别：Whisper 逐句判断（双语会议也可以）。固定语言：更准确，也稍快。',
      '自動辨識：Whisper 逐句判斷（雙語會議也可以）。固定語言：更準確，也稍快。',
    ),
  }),
  chineseScript: t.enum(['auto', 'hans', 'hant'] as const, {
    default: 'auto',
    advanced: true,
    labels: {
      auto: L("Kiosko's language", 'El idioma de Kiosko', 'Die Sprache von Kiosko', '跟随 Kiosko 的语言', '跟隨 Kiosko 的語言'),
      hans: L('Simplified', 'Simplificado', 'Vereinfacht', '简体', '簡體'),
      hant: L('Traditional', 'Tradicional', 'Traditionell', '繁体', '繁體'),
    },
    label: L('Chinese characters', 'Caracteres chinos', 'Chinesische Schrift', '中文字形', '中文字形'),
    help: L('Whisper writes Chinese in either script; this nudges it towards one.', 'Whisper escribe el chino en cualquiera de las dos escrituras; esto lo orienta hacia una.', 'Whisper schreibt Chinesisch in beiden Schriften; das lenkt es zu einer.', 'Whisper 输出的中文可能是简体也可能是繁体；此项引导它使用其中一种。', 'Whisper 輸出的中文可能是簡體也可能是繁體；此項引導它使用其中一種。'),
  }),
  model: t.enum(MODEL_IDS, {
    default: 'base-q5_1',
    labels: modelLabels,
    label: L('Whisper model', 'Modelo de Whisper', 'Whisper-Modell', 'Whisper 模型', 'Whisper 模型'),
    help: L(
      'Downloaded once from huggingface.co into the plugin\'s data folder. Larger: more accurate, more CPU.',
      'Se descarga una vez de huggingface.co a la carpeta de datos del plugin. Más grande: más preciso y más CPU.',
      'Wird einmal von huggingface.co in den Datenordner des Plugins geladen. Größer: genauer, mehr CPU.',
      '从 huggingface.co 下载一次，存入插件的数据文件夹。越大越准确，也越耗 CPU。',
      '從 huggingface.co 下載一次，存入外掛的資料夾。越大越準確，也越耗 CPU。',
    ),
  }),
  showPartial: t.boolean({
    default: true,
    label: L('Show words as they are heard', 'Mostrar las palabras según se oyen', 'Wörter zeigen, sobald sie gehört werden', '边听边显示文字', '邊聽邊顯示文字'),
    help: L('The sentence being spoken, in a dimmer colour, corrected when it ends. About twice the CPU; off: whole sentences only.', 'La frase que se está diciendo, en un color más tenue, corregida al terminar. Cerca del doble de CPU; apagado: solo frases enteras.', 'Der Satz, der gerade gesprochen wird, etwas blasser, korrigiert, wenn er endet. Etwa doppelte CPU; aus: nur ganze Sätze.', '正在说的句子以较淡的颜色显示，说完后修正。CPU 约翻倍；关闭则只显示完整句子。', '正在說的句子以較淡的顏色顯示，說完後修正。CPU 約翻倍；關閉則只顯示完整句子。'),
  }),
  translateWith: t.enum(['whisper', 'llm'] as const, {
    default: 'whisper',
    labels: {
      whisper: L('Whisper (into English only)', 'Whisper (solo al inglés)', 'Whisper (nur ins Englische)', 'Whisper（只能译成英文）', 'Whisper（只能譯成英文）'),
      llm: L('A local LLM (any language)', 'Un LLM local (cualquier idioma)', 'Ein lokales LLM (jede Sprache)', '本地大模型（任意语言）', '本機大型模型（任意語言）'),
    },
    label: L('Translate with', 'Traducir con', 'Übersetzen mit', '翻译方式', '翻譯方式'),
    help: L(
      'Only while a translated captions widget is on a panel. A local LLM: Ollama, llama.cpp or LM Studio on this machine; only the text goes to it.',
      'Solo mientras haya un widget de subtítulos traducidos en un panel. Un LLM local: Ollama, llama.cpp o LM Studio en este equipo; solo recibe el texto.',
      'Nur solange ein Widget mit übersetzten Untertiteln auf einem Panel ist. Ein lokales LLM: Ollama, llama.cpp oder LM Studio auf diesem Rechner; es bekommt nur den Text.',
      '仅在面板上有「翻译字幕」小组件时进行。本地大模型：本机上的 Ollama、llama.cpp 或 LM Studio；只发送文字。',
      '僅在面板上有「翻譯字幕」小工具時進行。本機大型模型：本機上的 Ollama、llama.cpp 或 LM Studio；只傳送文字。',
    ),
  }),
  translateTo: t.enum(TARGETS, {
    default: 'en',
    labels: targetLabels,
    label: L('Translate into (LLM)', 'Traducir al (LLM)', 'Übersetzen ins (LLM)', '译成（大模型）', '譯成（大型模型）'),
  }),
  llmUrl: t.string({
    default: 'http://127.0.0.1:11434/v1',
    format: 'url',
    risk: 'network',
    advanced: true,
    label: L('LLM server (OpenAI-compatible)', 'Servidor LLM (compatible con OpenAI)', 'LLM-Server (OpenAI-kompatibel)', '大模型服务器（兼容 OpenAI）', '大型模型伺服器（相容 OpenAI）'),
    help: L('Ollama: http://127.0.0.1:11434/v1 · llama-server: http://127.0.0.1:8080/v1 · LM Studio: http://127.0.0.1:1234/v1.', 'Ollama: http://127.0.0.1:11434/v1 · llama-server: http://127.0.0.1:8080/v1 · LM Studio: http://127.0.0.1:1234/v1.', 'Ollama: http://127.0.0.1:11434/v1 · llama-server: http://127.0.0.1:8080/v1 · LM Studio: http://127.0.0.1:1234/v1.', 'Ollama：http://127.0.0.1:11434/v1 · llama-server：http://127.0.0.1:8080/v1 · LM Studio：http://127.0.0.1:1234/v1。', 'Ollama：http://127.0.0.1:11434/v1 · llama-server：http://127.0.0.1:8080/v1 · LM Studio：http://127.0.0.1:1234/v1。'),
  }),
  llmModel: t.string({ default: 'qwen2.5:3b', advanced: true, label: L('LLM model', 'Modelo del LLM', 'LLM-Modell', '大模型名称', '大型模型名稱') }),
  listenFrom: t.string({
    default: '',
    format: 'time',
    placeholder: '09:00',
    label: L('Listen only from', 'Escuchar solo desde', 'Nur zuhören ab', '仅在此时间之后收听', '僅在此時間之後收聽'),
    help: L('Empty: at any hour.', 'Vacío: a cualquier hora.', 'Leer: zu jeder Stunde.', '留空 = 任何时间。', '留空 = 任何時間。'),
  }),
  listenTo: t.string({ default: '', format: 'time', placeholder: '18:00', label: L('Listen only until', 'Escuchar solo hasta', 'Nur zuhören bis', '仅在此时间之前收听', '僅在此時間之前收聽') }),
  onlyWorkHours: t.boolean({
    default: false,
    label: L('Only in work hours', 'Solo en horario de trabajo', 'Nur während der Arbeitszeit', '仅在工作时间', '僅在工作時間'),
    help: L('The working week of Settings.', 'La semana laboral de Ajustes.', 'Die Arbeitswoche aus den Einstellungen.', '使用「设置」中的工作周。', '使用「設定」中的工作週。'),
  }),
  forgetAfterMs: t.duration({
    default: 10 * 60_000,
    label: L('Forget what was said after', 'Olvidar lo dicho al cabo de', 'Gesagtes vergessen nach', '多久后忘记说过的话', '多久後忘記說過的話'),
    help: L('The text is only in memory, and goes after this long. 0: when Kiosko stops.', 'El texto solo está en memoria, y se borra pasado este tiempo. 0: al parar Kiosko.', 'Der Text ist nur im Arbeitsspeicher und wird nach dieser Zeit gelöscht. 0: wenn Kiosko endet.', '文字只保存在内存中，超过这段时间即删除。0 = Kiosko 停止时。', '文字只保存在記憶體中，超過這段時間即刪除。0 = Kiosko 停止時。'),
  }),
  sensitivity: t.integer({
    default: 50,
    min: 0,
    max: 100,
    unit: '%',
    slider: true,
    advanced: true,
    label: L('Voice sensitivity', 'Sensibilidad a la voz', 'Stimmempfindlichkeit', '语音灵敏度', '語音靈敏度'),
    help: L('Higher hears quieter voices, and more noise.', 'Más alta oye voces más bajas, y más ruido.', 'Höher hört leisere Stimmen, und mehr Lärm.', '越高越能听到小声说话，也会听到更多噪音。', '越高越能聽到小聲說話，也會聽到更多雜音。'),
  }),
  serverUrl: t.string({
    default: '',
    format: 'url',
    risk: 'network',
    advanced: true,
    placeholder: 'http://127.0.0.1:8080',
    label: L('whisper-server already running', 'whisper-server ya en marcha', 'Laufender whisper-server', '已在运行的 whisper-server', '已在執行的 whisper-server'),
    help: L('Empty: Kiosko starts its own while captions run. On this machine (or the local network, if allowed below); never the internet.', 'Vacío: Kiosko arranca el suyo mientras haya subtítulos. En este equipo (o la red local, si lo permites abajo); nunca internet.', 'Leer: Kiosko startet einen eigenen, solange Untertitel laufen. Auf diesem Rechner (oder im lokalen Netz, wenn unten erlaubt); nie das Internet.', '留空 = 有字幕时 Kiosko 自行启动。须在本机（若下方允许，也可在局域网）；绝不经由互联网。', '留空 = 有字幕時 Kiosko 自行啟動。須在本機（若下方允許，也可在區域網路）；絕不經由網際網路。'),
  }),
  allowLan: t.boolean({
    default: false,
    advanced: true,
    label: L('Allow servers on the local network', 'Permitir servidores de la red local', 'Server im lokalen Netz erlauben', '允许局域网中的服务器', '允許區域網路中的伺服器'),
    help: L('For a whisper-server or an LLM on another computer at home: the audio (or the text) then leaves this one.', 'Para un whisper-server o un LLM en otro ordenador de casa: el audio (o el texto) sale entonces de este.', 'Für einen whisper-server oder ein LLM auf einem anderen Rechner zu Hause: Ton (oder Text) verlässt dann diesen.', '用于家中另一台电脑上的 whisper-server 或大模型：此时音频（或文字）会离开本机。', '用於家中另一台電腦上的 whisper-server 或大型模型：此時音訊（或文字）會離開本機。'),
  }),
  enginePath: t.string({
    default: '',
    format: 'path',
    risk: 'exec',
    advanced: true,
    placeholder: '/usr/local/bin/whisper-server',
    label: L('whisper-server program', 'Programa whisper-server', 'whisper-server-Programm', 'whisper-server 程序', 'whisper-server 程式'),
    help: L('Empty: looked for on the PATH (whisper-server, whisper-cpp-server).', 'Vacío: se busca en el PATH (whisper-server, whisper-cpp-server).', 'Leer: wird im PATH gesucht (whisper-server, whisper-cpp-server).', '留空 = 在 PATH 中查找（whisper-server、whisper-cpp-server）。', '留空 = 在 PATH 中尋找（whisper-server、whisper-cpp-server）。'),
  }),
  modelPath: t.string({
    default: '',
    format: 'path',
    risk: 'path',
    advanced: true,
    placeholder: '~/models/ggml-medium.bin',
    label: L('Model file of your own', 'Archivo de modelo propio', 'Eigene Modelldatei', '自备模型文件', '自備模型檔案'),
    help: L('A whisper.cpp ggml .bin; replaces the model above (nothing is downloaded).', 'Un .bin ggml de whisper.cpp; sustituye al modelo de arriba (no se descarga nada).', 'Eine whisper.cpp-ggml-.bin; ersetzt das Modell oben (nichts wird geladen).', 'whisper.cpp 的 ggml .bin 文件；取代上面的模型（不下载）。', 'whisper.cpp 的 ggml .bin 檔案；取代上面的模型（不下載）。'),
  }),
  threads: t.integer({
    default: 0,
    min: 0,
    max: 32,
    advanced: true,
    label: L('CPU threads', 'Hilos de CPU', 'CPU-Threads', 'CPU 线程数', 'CPU 執行緒數'),
    help: L('0: half the cores, at most 4.', '0: la mitad de los núcleos, como mucho 4.', '0: die Hälfte der Kerne, höchstens 4.', '0 = 核心数的一半，最多 4。', '0 = 核心數的一半，最多 4。'),
  }),
  fitContext: t.boolean({
    default: true,
    advanced: true,
    label: L('Encode only what was said', 'Codificar solo lo dicho', 'Nur Gesagtes kodieren', '只编码说话的部分', '只編碼說話的部分'),
    help: L('Several times faster on short sentences; turn it off if words go missing.', 'Varias veces más rápido en frases cortas; desactívalo si se pierden palabras.', 'Bei kurzen Sätzen mehrfach schneller; ausschalten, wenn Wörter fehlen.', '短句可快数倍；若有漏字可关闭。', '短句可快數倍；若有漏字可關閉。'),
  }),
  tool: t.enum(CAPTURE_TOOLS, {
    default: 'auto',
    advanced: true,
    labels: { auto: L('Automatic', 'Automático', 'Automatisch', '自动', '自動'), 'pw-record': 'pw-record (PipeWire)', parec: 'parec (PulseAudio)', arecord: 'arecord (ALSA)', ffmpeg: 'ffmpeg' },
    label: L('Capture program', 'Programa de captura', 'Aufnahmeprogramm', '采集程序', '擷取程式'),
    help: L('Automatic: pw-record, parec, arecord or ffmpeg on Linux; ffmpeg on macOS and Windows.', 'Automático: pw-record, parec, arecord o ffmpeg en Linux; ffmpeg en macOS y Windows.', 'Automatisch: pw-record, parec, arecord oder ffmpeg unter Linux; ffmpeg unter macOS und Windows.', '自动：Linux 上依次尝试 pw-record、parec、arecord、ffmpeg；macOS 和 Windows 用 ffmpeg。', '自動：Linux 上依序嘗試 pw-record、parec、arecord、ffmpeg；macOS 和 Windows 用 ffmpeg。'),
  }),
});

export type SourceOptions = Infer<typeof sourceOptions>;

/** What `watch` does, with what it uses injectable for tests. Returns its stop. */
export function startWatch(ctx: SourceContext<SourceOptions>, emit: (d: CaptionsData) => void, over: Partial<SessionDeps> = {}): () => void {
  const platform = process.platform as Platform;
  const env = process.env;
  const open = { platform, env, which: (n: string) => which(n, env), spawn: guardedSpawn };
  const deps: SessionDeps = {
    now: Date.now,
    platform,
    env,
    tickMs: 250,
    seen: (k) => lastSeen(ctx.cacheDir, k),
    which: open.which,
    spawn: guardedSpawn,
    ensureModel: (id, o) => ensureModel(ctx.dataDir, id, { fetch, ...o }),
    startServer: (o) => startServer({ ...o, cwd: ctx.cacheDir }),
    engineFor: (url) => whisperClient(url),
    openCapture: (spec) => openCapture(spec, open),
    listDevices: () => listDevices(open),
    fetch,
    cpus: cpus().length,
    log: (m) => ctx.log(m),
    locale: ctx.locale,
    workday: ctx.workday,
    ...over,
  };
  const s = startSession(ctx.options as SessionOptions, ctx.signal, emit, deps);
  return () => s.stop();
}

export const captionsSource = defineSource<typeof sourceOptions, CaptionsData>({
  id: SOURCE_ID,
  name: L('Live captions', 'Subtítulos en directo', 'Live-Untertitel', '实时字幕', '即時字幕'),
  description: L(
    'What is said in the room or in a call, transcribed on this machine by Whisper (whisper.cpp), and translated if you want. Listens only while a captions widget is on a panel; the audio never leaves this computer and is never written to disk.',
    'Lo que se dice en la sala o en una llamada, transcrito en este equipo por Whisper (whisper.cpp), y traducido si quieres. Solo escucha mientras haya un widget de subtítulos en un panel; el audio nunca sale de este ordenador ni se escribe en disco.',
    'Was im Raum oder in einem Anruf gesagt wird, auf diesem Rechner von Whisper (whisper.cpp) transkribiert und auf Wunsch übersetzt. Hört nur zu, solange ein Untertitel-Widget auf einem Panel ist; der Ton verlässt diesen Computer nie und wird nie auf die Platte geschrieben.',
    '房间里或通话中说的话，由 Whisper（whisper.cpp）在本机转写，并可翻译。只在面板上有字幕小组件时收听；音频绝不离开这台电脑，也绝不写入磁盘。',
    '房間裡或通話中說的話，由 Whisper（whisper.cpp）在本機轉寫，並可翻譯。只在面板上有字幕小工具時收聽；音訊絕不離開這台電腦，也絕不寫入磁碟。',
  ),
  options: sourceOptions,
  watch: (ctx, emit) => startWatch(ctx, emit),
  demo: ({ now, locale }) => demoData(now, locale),
  choices: {
    devices: (d, { t: tr }) => [
      ...(d?.devices?.inputs ?? []).map((x) => ({ value: x.value, label: x.label, group: tr(L('Inputs (microphones)', 'Entradas (micrófonos)', 'Eingänge (Mikrofone)', '输入（麦克风）', '輸入（麥克風）')) })),
      ...(d?.devices?.outputs ?? []).map((x) => ({ value: x.value, label: x.label, group: tr(L("Outputs (this computer's sound)", 'Salidas (el sonido de este ordenador)', 'Ausgänge (Ton dieses Computers)', '输出（电脑的声音）', '輸出（電腦的聲音）')) })),
    ],
  },
});
