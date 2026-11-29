/** Translated captions: the same, in another language (English with Whisper; any with a local LLM). */
import { defineWidget, t } from '@kiosko/sdk';
import { commonOptions, dataOf, drawTile, recent, SOURCE, stateMessage, type CommonOptions, type Para } from './draw.ts';
import { demoData } from './demo.ts';
import { L } from './i18n.ts';
import { NOBODY, TRANSLATION_FAILED } from './labels.ts';
import { markSeen } from './seen.ts';
import type { CaptionsData } from './types.ts';
import { redrawOf } from './widget-live.ts';

interface Opts extends CommonOptions {
  showOriginal?: boolean;
}

export function translatedEmpty(d: CaptionsData | undefined, o: Opts, now: number): boolean {
  if (!d) return false;
  if (d.state === 'hours') return true;
  return d.state === 'listening' && !d.speaking && !d.translateError && !recent(d.translated, o, now).length;
}

export const translated = defineWidget({
  id: 'translated',
  name: L('Translated captions', 'Subtítulos traducidos', 'Übersetzte Untertitel', '翻译字幕', '翻譯字幕'),
  description: L(
    "Live captions translated: into English by Whisper itself, or into any language by a local LLM (Ollama, llama.cpp, LM Studio). For a meeting in a language you don't speak. Everything stays on this machine.",
    'Subtítulos en directo traducidos: al inglés por el propio Whisper, o a cualquier idioma por un LLM local (Ollama, llama.cpp, LM Studio). Para una reunión en un idioma que no hablas. Todo se queda en este equipo.',
    'Live-Untertitel übersetzt: ins Englische von Whisper selbst, oder in jede Sprache von einem lokalen LLM (Ollama, llama.cpp, LM Studio). Für eine Besprechung in einer Sprache, die du nicht sprichst. Alles bleibt auf diesem Rechner.',
    '实时字幕的翻译：由 Whisper 本身译成英文，或由本地大模型（Ollama、llama.cpp、LM Studio）译成任意语言。适合听不懂的语言的会议。一切都留在本机。',
    '即時字幕的翻譯：由 Whisper 本身譯成英文，或由本機大型模型（Ollama、llama.cpp、LM Studio）譯成任意語言。適合聽不懂的語言的會議。一切都留在本機。',
  ),
  icon: 'languages',
  category: 'productivity',
  tags: ['accessibility', 'captions', 'translation', 'whisper', 'meetings'],
  size: { min: { w: 200, h: 36 }, preferred: { w: 480, h: 240 } },
  sources: [SOURCE],
  hideWhenEmpty: false,
  options: t.object({
    ...commonOptions(),
    showOriginal: t.boolean({
      default: false,
      label: L('Show the original under each line', 'Mostrar el original bajo cada línea', 'Original unter jeder Zeile zeigen', '在每行下方显示原文', '在每行下方顯示原文'),
    }),
  }),
  redraw: ({ data, sources }) => redrawOf(dataOf(sources) ?? (data as CaptionsData | undefined)),
  empty: ({ sources, options, now }) => translatedEmpty(dataOf(sources), options as Opts, now),
  render(g, ctx) {
    const d = dataOf(ctx.sources);
    const o = ctx.options as Opts;
    if (!ctx.preview) markSeen(ctx.cacheDir, 'translated', ctx.now);
    const paras: Para[] = [];
    if (d?.state === 'listening') {
      const byId = new Map(d.lines.map((l) => [l.id, l]));
      for (const l of recent(d.translated, o, ctx.now)) {
        paras.push({ text: l.text, ...(l.turn ? { turn: true } : {}) });
        const src = byId.get(l.id);
        if (o.showOriginal && src && src.text !== l.text) paras.push({ text: src.text, dim: true });
      }
    }
    const message =
      d?.state === 'listening'
        ? d.translateError
          ? { text: `${ctx.t(TRANSLATION_FAILED)}: ${d.translateError}`, tone: 'warn' as const }
          : { text: d.speaking ? '…' : ctx.t(NOBODY), tone: 'dim' as const }
        : stateMessage(d, ctx);
    const from = (d?.language !== 'auto' ? d?.language : d?.heard)?.toUpperCase();
    const tag = d ? `${from ? `${from} ` : ''}→ ${d.translateTo.toUpperCase()}` : undefined;
    drawTile(g, ctx, { paras, message, empty: !!d && d.state === 'listening' && !paras.length && !d.speaking && !d.translateError, listening: !!d?.listening, ...(d ? { input: d.input } : {}), maxLines: o.maxLines ?? 3, ...(tag ? { tag } : {}) });
  },
  demo: ({ now, locale }) => ({ sources: { [SOURCE]: demoData(now, locale) } }),
});
