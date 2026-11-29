/**
 * How captions are painted, for both widgets: the last few lines, newest at
 * the bottom, large and with high contrast (the theme's ink on its
 * background), words of the sentence still being spoken in a dimmer ink as
 * they arrive; a dash where another person starts speaking. Over them a
 * header with "● Listening" whenever the microphone is open, and the
 * language. In a thin strip: one line, the end of what was said, with the
 * red dot in front.
 */
import { drawEmpty, t, type Graphics, type Localized, type RenderContext } from '@kiosko/sdk';
import { L } from './i18n.ts';
import { DOWNLOADING, FAILED, fill, HOURS, HOURS_FROM, IDLE, LISTENING, LISTENING_FILE, LISTENING_SOUND, NO_CAPTURE, NO_ENGINE, NO_MONITOR, NOBODY, STARTING } from './labels.ts';
import type { Caption, CaptionsData } from './types.ts';

export const SOURCE = 'captions/captions';
/** The smallest text drawn, in px of the box. */
export const MIN_PX = 11;
export type Ctx = RenderContext<any, any>;

export const dataOf = (sources: Record<string, unknown>): CaptionsData | undefined => sources[SOURCE] as CaptionsData | undefined;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The options both widgets have. */
export const commonOptions = () => ({
  maxLines: t.integer({
    default: 3,
    min: 1,
    max: 8,
    label: L('Lines', 'Líneas', 'Zeilen', '行数', '行數'),
    help: L('How many lines of captions; fewer are bigger.', 'Cuántas líneas de subtítulos; menos, más grandes.', 'Wie viele Zeilen Untertitel; weniger sind größer.', '显示几行字幕；行数越少字越大。', '顯示幾行字幕；行數越少字越大。'),
  }),
  clearAfterMs: t.duration({
    default: 60_000,
    label: L('Clear after a silence of', 'Borrar tras un silencio de', 'Leeren nach einer Stille von', '安静多久后清空', '安靜多久後清空'),
    help: L('Then the widget shows that nobody is speaking (and counts as empty). 0: keep the last lines.', 'Luego el widget muestra que nadie habla (y cuenta como vacío). 0: mantener las últimas líneas.', 'Dann zeigt das Widget, dass niemand spricht (und gilt als leer). 0: die letzten Zeilen behalten.', '之后小组件显示「没有人在说话」（并视为空）。0 = 保留最后几行。', '之後小工具顯示「沒有人在說話」（並視為空）。0 = 保留最後幾行。'),
  }),
});

export interface CommonOptions {
  maxLines?: number;
  clearAfterMs?: number;
}

/** Lines recent enough to show. */
export function recent(list: Caption[], o: CommonOptions, now: number): Caption[] {
  const ms = o.clearAfterMs ?? 60_000;
  return ms > 0 ? list.filter((c) => now - c.at <= ms) : list;
}

/** What the tile says instead of captions, for a state that has none. */
export function stateMessage(d: CaptionsData | undefined, ctx: Ctx): { text: string; tone: 'dim' | 'warn' } | null {
  if (!d) return { text: ctx.t(STARTING), tone: 'dim' };
  switch (d.state) {
    case 'idle':
      return { text: ctx.t(IDLE), tone: 'dim' };
    case 'starting':
      return { text: ctx.t(STARTING), tone: 'dim' };
    case 'downloading':
      return { text: `${ctx.t(DOWNLOADING)} · ${Math.round((d.progress ?? 0) * 100)} %`, tone: 'dim' };
    case 'hours':
      return { text: d.until ? fill(ctx.t(HOURS_FROM), { t: ctx.fmt.time(atToday(d.until, ctx.now)) }) : ctx.t(HOURS), tone: 'dim' };
    case 'no-engine':
      return { text: ctx.t(NO_ENGINE), tone: 'warn' };
    case 'no-capture':
      return { text: ctx.t(d.input === 'monitor' ? NO_MONITOR : NO_CAPTURE), tone: 'warn' };
    case 'error':
      return { text: `${ctx.t(FAILED)}: ${d.error ?? ''}`.replace(/: $/, ''), tone: 'warn' };
    default:
      return null;
  }
}

function atToday(hhmm: string, now: number): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

export interface Para {
  text: string;
  dim?: boolean;
  turn?: boolean;
}

export interface TileSpec {
  paras: Para[];
  /** Shown when there are no paragraphs. */
  message: { text: string; tone: 'dim' | 'warn' } | null;
  /** The message is "nobody is speaking": painted the way every empty widget is (`drawEmpty`). */
  empty?: boolean;
  /** In the header, right: "ES", "ES → EN". */
  tag?: string;
  listening: boolean;
  input?: CaptionsData['input'];
  maxLines: number;
}

function listeningLabel(ctx: Ctx, input: CaptionsData['input'] | undefined): Localized {
  return input === 'file' ? LISTENING_FILE : input === 'monitor' ? LISTENING_SOUND : LISTENING;
}

/** The red dot: drawn, not a glyph (the panel's fonts have no emoji). */
function dot(g: Graphics, ctx: Ctx, x: number, cy: number, r: number): void {
  g.fillStyle = ctx.theme.colors.alert;
  g.beginPath();
  g.arc(x + r, cy, r, 0, Math.PI * 2);
  g.fill();
}

/** The end of `text` that fits in `w`, with "…" in front when cut. */
function tail(ctx: Ctx, g: Graphics, text: string, w: number, font: { size: number; family: string }): string {
  const { kit } = ctx;
  if (kit.measureTracked(g as never, text, font) <= w) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (kit.measureTracked(g as never, `…${chars.slice(mid).join('')}`, font) <= w) hi = mid;
    else lo = mid + 1;
  }
  return `…${chars.slice(lo).join('').trimStart()}`;
}

/** Paints a captions tile (see the top of this file). */
export function drawTile(g: Graphics, ctx: Ctx, s: TileSpec): void {
  const { box, theme, kit } = ctx;
  const { ink, inkDim, warn } = theme.colors;
  if (box.h < 56) return drawStrip(g, ctx, s);

  // Header: "● Listening" while the microphone is open, the language on the right.
  const hh = Math.round(clamp(box.h * 0.12, 14, 24));
  const hs = Math.max(MIN_PX, Math.round(hh * 0.8));
  const headFont = { size: hs, family: theme.fonts.sansBold, color: s.listening ? ink : inkDim };
  const base = box.y + Math.round(hh * 0.85);
  let x = box.x;
  let tagW = s.tag ? kit.measureTracked(g as never, s.tag, { size: hs, family: theme.fonts.sans }) : 0;
  if (s.listening) {
    const r = Math.max(3, Math.round(hs * 0.32));
    dot(g, ctx, x, base - hs * 0.36, r);
    x += 2 * r + Math.round(hs * 0.4);
    // "Listening" comes first: the language only if both fit.
    const text = ctx.t(listeningLabel(ctx, s.input));
    const room = box.x + box.w - x;
    if (kit.measureTracked(g as never, text, headFont) + 8 + tagW > room) tagW = 0;
    kit.drawTracked(g as never, kit.truncate(g as never, text, room - (tagW ? tagW + 8 : 0), headFont), x, base, headFont);
  }
  if (s.tag && tagW && tagW < box.w * 0.5) kit.drawTracked(g as never, s.tag, box.x + box.w - tagW, base, { size: hs, family: theme.fonts.sans, color: inkDim });

  const top = box.y + hh + Math.round(hh * 0.3);
  // A pixel in from the sides: some glyphs (a dash, a slanted capital) reach past their origin.
  const body = { x: box.x + 1, y: top, w: box.w - 2, h: box.y + box.h - top };
  if (!s.paras.length) {
    const m = s.message;
    if (!m) return;
    if (s.empty && body.h >= 40) return drawEmpty(g as never, { ...ctx, box: body } as never, m.text);
    const size = Math.round(clamp(Math.min(body.h * 0.22, box.w / 16), MIN_PX, 26));
    const font = { size, family: theme.fonts.sans, color: m.tone === 'warn' ? warn : inkDim };
    const lines = kit.wrapLines(g as never, m.text, body.w, Math.max(1, Math.floor(body.h / (size * 1.3))), font);
    lines.forEach((l, i) => kit.drawTracked(g as never, l, body.x, body.y + size * (1 + i * 1.3), font));
    return;
  }

  // As big as `maxLines` allow, but at least ~14 characters to a line.
  const byHeight = body.h / (s.maxLines * 1.25);
  const size = Math.round(clamp(Math.min(byHeight, box.w / 9), MIN_PX, 96));
  const lh = size * 1.25;
  // A narrow, tall tile: the width sets the size, and the height gets more lines.
  const most = box.w / 9 < byHeight ? s.maxLines * 2 : s.maxLines;
  const fits = Math.max(1, Math.min(most, Math.floor(body.h / lh)));
  const out: { text: string; dim: boolean }[] = [];
  for (const p of s.paras.slice(-8)) {
    const font = { size, family: p.dim ? theme.fonts.sans : theme.fonts.sansBold };
    const text = p.turn ? `– ${p.text}` : p.text;
    for (const l of kit.wrapLines(g as never, text, body.w, 40, font)) out.push({ text: l, dim: !!p.dim });
  }
  const shown = out.slice(-fits);
  const bottom = body.y + body.h;
  shown.forEach((l, i) => {
    const y = bottom - (shown.length - 1 - i) * lh - lh * 0.26;
    kit.drawTracked(g as never, l.text, body.x, y, { size, family: l.dim ? theme.fonts.sans : theme.fonts.sansBold, color: l.dim ? inkDim : ink });
  });
}

/** A thin strip: the red dot (and the word, if there is room), then the end of what was said. */
function drawStrip(g: Graphics, ctx: Ctx, s: TileSpec): void {
  const { box, theme, kit } = ctx;
  const size = Math.round(clamp(box.h * 0.52, MIN_PX, 40));
  const base = box.y + box.h / 2 + size * 0.36;
  let x = box.x;
  if (s.listening) {
    const r = Math.max(3, Math.round(size * 0.22));
    dot(g, ctx, x, box.y + box.h / 2, r);
    x += 2 * r + Math.round(size * 0.35);
    if (box.w >= 480) {
      const lf = { size: Math.max(MIN_PX, Math.round(size * 0.7)), family: theme.fonts.sansBold, color: theme.colors.inkDim };
      x += kit.drawTracked(g as never, ctx.t(listeningLabel(ctx, s.input)), x, base, lf) + Math.round(size * 0.6);
    }
  }
  x += 1;
  const w = box.x + box.w - x - 1;
  if (w <= size) return;
  if (!s.paras.length) {
    if (!s.message) return;
    const font = { size: Math.max(MIN_PX, Math.round(size * 0.8)), family: theme.fonts.sans, color: s.message.tone === 'warn' ? theme.colors.warn : theme.colors.inkDim };
    kit.drawTracked(g as never, kit.truncate(g as never, s.message.text, w, font), x, base, font);
    return;
  }
  const last = s.paras.slice(-2);
  const dimFrom = last.findIndex((p) => p.dim);
  const text = last.map((p) => (p.turn ? `– ${p.text}` : p.text)).join(' ');
  const font = { size, family: theme.fonts.sansBold };
  const shown = tail(ctx, g, text, w, font);
  kit.drawTracked(g as never, shown, x, base, { ...font, color: dimFrom === 0 ? theme.colors.inkDim : theme.colors.ink });
}
