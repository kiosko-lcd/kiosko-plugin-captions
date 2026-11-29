/** Live captions: the last lines of what is said, newest at the bottom, the words appearing as they're heard. */
import { defineWidget, t, type Redraw } from '@kiosko/sdk';
import { commonOptions, dataOf, drawTile, recent, SOURCE, stateMessage, type CommonOptions, type Para } from './draw.ts';
import { demoData } from './demo.ts';
import { L } from './i18n.ts';
import { NOBODY } from './labels.ts';
import { markSeen, SEEN_EVERY_MS } from './seen.ts';
import type { CaptionsData } from './types.ts';

interface Opts extends CommonOptions {
  showLanguage?: boolean;
}

/** While captions run, a repaint a second: the panel shows new words, and the source knows the widget is still there. */
export const redrawOf = (d: CaptionsData | undefined): Redraw => (d && (d.state === 'listening' || d.state === 'starting' || d.state === 'downloading') ? { everyMs: SEEN_EVERY_MS } : 'minute');

const tagOf = (d: CaptionsData | undefined) => {
  const lang = d?.language !== 'auto' ? d?.language : d?.heard;
  return lang ? lang.toUpperCase() : undefined;
};

export function liveEmpty(d: CaptionsData | undefined, o: Opts, now: number): boolean {
  if (!d) return false;
  if (d.state === 'hours') return true;
  return d.state === 'listening' && !d.speaking && !d.partial && !recent(d.lines, o, now).length;
}

export const live = defineWidget({
  id: 'live',
  name: L('Live captions', 'Subtítulos en directo', 'Live-Untertitel', '实时字幕', '即時字幕'),
  description: L(
    'What is said in the room or in a call, as it is said: the last lines, large, newest at the bottom. Transcribed on this machine by Whisper; listens only while this is on a panel, with "● Listening" showing.',
    'Lo que se dice en la sala o en una llamada, según se dice: las últimas líneas, grandes, la más nueva abajo. Transcrito en este equipo por Whisper; solo escucha mientras esto está en un panel, con «● Escuchando» a la vista.',
    'Was im Raum oder in einem Anruf gesagt wird, während es gesagt wird: die letzten Zeilen, groß, die neueste unten. Auf diesem Rechner von Whisper transkribiert; hört nur zu, solange das auf einem Panel ist, mit sichtbarem „● Hört zu“.',
    '房间里或通话中正在说的话：最后几行，大字显示，最新的在最下面。由 Whisper 在本机转写；只在此小组件显示在面板上时收听，并显示「● 正在收听」。',
    '房間裡或通話中正在說的話：最後幾行，大字顯示，最新的在最下面。由 Whisper 在本機轉寫；只在此小工具顯示在面板上時收聽，並顯示「● 正在收聽」。',
  ),
  icon: 'captions',
  category: 'productivity',
  tags: ['accessibility', 'captions', 'subtitles', 'whisper', 'transcription', 'meetings'],
  size: { min: { w: 200, h: 36 }, preferred: { w: 480, h: 240 } },
  sources: [SOURCE],
  // Never gives its turn away: in a tile with others it listens during its turn only.
  hideWhenEmpty: false,
  options: t.object({
    ...commonOptions(),
    showLanguage: t.boolean({ default: true, label: L('Show the language', 'Mostrar el idioma', 'Sprache zeigen', '显示语言', '顯示語言') }),
  }),
  redraw: ({ data, sources }) => redrawOf(dataOf(sources) ?? (data as CaptionsData | undefined)),
  empty: ({ sources, options, now }) => liveEmpty(dataOf(sources), options as Opts, now),
  render(g, ctx) {
    const d = dataOf(ctx.sources);
    const o = ctx.options as Opts;
    if (!ctx.preview) markSeen(ctx.cacheDir, 'live', ctx.now);
    const paras: Para[] = d && d.state === 'listening' ? recent(d.lines, o, ctx.now).map((l) => ({ text: l.text, ...(l.turn ? { turn: true } : {}) })) : [];
    if (d?.partial && d.state === 'listening') paras.push({ text: d.partial.text, dim: true });
    const message = d?.state === 'listening' ? (d.speaking ? { text: '…', tone: 'dim' as const } : { text: ctx.t(NOBODY), tone: 'dim' as const }) : stateMessage(d, ctx);
    drawTile(g, ctx, { paras, message, empty: !!d && d.state === 'listening' && !paras.length && !d.speaking && !d.translateError, listening: !!d?.listening, ...(d ? { input: d.input } : {}), maxLines: o.maxLines ?? 3, ...(o.showLanguage !== false && tagOf(d) ? { tag: tagOf(d)! } : {}) });
  },
  demo: ({ now, locale }) => ({ sources: { [SOURCE]: demoData(now, locale) } }),
});
