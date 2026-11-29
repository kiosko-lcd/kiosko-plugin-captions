import { L } from './i18n.ts';

export const LISTENING = L('Listening', 'Escuchando', 'Hört zu', '正在收听', '正在收聽');
export const LISTENING_FILE = L('Listening (test file)', 'Escuchando (archivo de prueba)', 'Hört zu (Testdatei)', '正在收听（测试文件）', '正在收聽（測試檔案）');
export const LISTENING_SOUND = L("Listening to this computer", 'Escuchando este ordenador', 'Hört diesem Computer zu', '正在收听这台电脑', '正在收聽這台電腦');
export const CAPTIONS = L('Captions', 'Subtítulos', 'Untertitel', '字幕', '字幕');
export const NOBODY = L('Nobody is speaking', 'Nadie está hablando', 'Niemand spricht', '没有人在说话', '沒有人在說話');
export const IDLE = L('Captions start when this is on a panel', 'Los subtítulos empiezan cuando esto está en un panel', 'Untertitel beginnen, sobald das auf einem Panel ist', '此小组件显示在面板上时开始字幕', '此小工具顯示在面板上時開始字幕');
export const STARTING = L('Starting Whisper…', 'Arrancando Whisper…', 'Whisper startet…', '正在启动 Whisper…', '正在啟動 Whisper…');
export const DOWNLOADING = L('Downloading the Whisper model', 'Descargando el modelo de Whisper', 'Whisper-Modell wird geladen', '正在下载 Whisper 模型', '正在下載 Whisper 模型');
export const HOURS = L('Not listening at this hour', 'No escucha a esta hora', 'Hört um diese Zeit nicht zu', '此时段不收听', '此時段不收聽');
export const HOURS_FROM = L('Listens again at {t}', 'Vuelve a escuchar a las {t}', 'Hört wieder ab {t} zu', '{t} 起恢复收听', '{t} 起恢復收聽');
export const NO_ENGINE = L('Install whisper.cpp (whisper-server) to see captions', 'Instala whisper.cpp (whisper-server) para ver subtítulos', 'Installiere whisper.cpp (whisper-server) für Untertitel', '请安装 whisper.cpp（whisper-server）以显示字幕', '請安裝 whisper.cpp（whisper-server）以顯示字幕');
export const NO_CAPTURE = L('No program to record audio with: install pw-record, parec or ffmpeg', 'No hay programa para grabar audio: instala pw-record, parec o ffmpeg', 'Kein Programm zur Tonaufnahme: installiere pw-record, parec oder ffmpeg', '没有可录音的程序：请安装 pw-record、parec 或 ffmpeg', '沒有可錄音的程式：請安裝 pw-record、parec 或 ffmpeg');
export const NO_MONITOR = L("No device carries this computer's sound: pick one in the source's options", 'Ningún dispositivo lleva el sonido de este ordenador: elige uno en las opciones de la fuente', 'Kein Gerät führt den Ton dieses Computers: wähle eines in den Optionen der Quelle', '没有可收听电脑声音的设备：请在数据源选项中选择', '沒有可收聽電腦聲音的裝置：請在資料來源選項中選擇');
export const FAILED = L("Can't listen", 'No puede escuchar', 'Kann nicht zuhören', '无法收听', '無法收聽');
export const TRANSLATION_FAILED = L("Can't translate", 'No puede traducir', 'Kann nicht übersetzen', '无法翻译', '無法翻譯');
export const TRANSLATED = L('Translated', 'Traducción', 'Übersetzung', '翻译', '翻譯');

export const fill = (s: string, v: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
