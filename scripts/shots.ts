/**
 * Paints every widget with its demo data at the sizes the tests use, in a
 * few languages, into a folder to look at: one sheet per widget and
 * language, every size on the theme's background.
 *
 *   node --conditions=source scripts/shots.ts /tmp/captions-shots [locale…]
 *   THEME=paper node --conditions=source scripts/shots.ts /tmp/captions-shots
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { registerFonts, setFontLocale } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import { renderWidget } from '@kiosko/sdk/testing';
import plugin from '../src/index.ts';

const [out = 'tmp/shots', ...langs] = process.argv.slice(2);
const locales = langs.length ? langs : ['en', 'es', 'zh-Hans'];
const SIZES = [{ w: 172, h: 320 }, { w: 240, h: 70 }, { w: 320, h: 200 }, { w: 480, h: 240 }, { w: 800, h: 160 }, { w: 1920, h: 140 }, { w: 200, h: 36 }, { w: 320, h: 480 }];
const theme = themeById(process.env.THEME ?? 'midnight');
mkdirSync(out, { recursive: true });
registerFonts();
const now = Date.parse('2026-11-29T10:42:00');
const PAD = 16;
for (const w of plugin.widgets ?? [])
  for (const locale of locales) {
    setFontLocale(locale);
    const shots = SIZES.map((size) => renderWidget(w, { size, locale, now, theme }));
    for (const [i, r] of shots.entries()) if (r.error || r.outside) console.log(`${w.id} ${SIZES[i]!.w}x${SIZES[i]!.h} ${locale}: ${r.error ?? `${r.outside} px outside`}`);
    // Small ones side by side on the first row, the wide ones under them.
    const small = SIZES.map((s, i) => ({ s, i })).filter(({ s }) => s.w < 700);
    const wide = SIZES.map((s, i) => ({ s, i })).filter(({ s }) => s.w >= 700);
    const W = Math.max(small.reduce((a, { s }) => a + s.w + PAD * 2, PAD), ...wide.map(({ s }) => s.w + PAD * 3));
    const H = PAD + Math.max(...small.map(({ s }) => s.h)) + PAD * 3 + wide.reduce((a, { s }) => a + s.h + PAD * 2, 0);
    const c = createCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = theme.colors.bg;
    g.fillRect(0, 0, W, H);
    const tile = (x: number, y: number, i: number) => {
      const s = SIZES[i]!;
      g.fillStyle = theme.colors.surface;
      g.fillRect(x - 8, y - 8, s.w + 16, s.h + 16);
      g.strokeStyle = '#ff00ff55';
      g.strokeRect(x - 0.5, y - 0.5, s.w + 1, s.h + 1);
      g.drawImage(shots[i]!.canvas, x - shots[i]!.box.x, y - shots[i]!.box.y);
    };
    let x = PAD * 1.5;
    for (const { s, i } of small) (tile(x, PAD * 1.5, i), (x += s.w + PAD * 2));
    let y = PAD * 1.5 + Math.max(...small.map(({ s }) => s.h)) + PAD * 2.5;
    for (const { s, i } of wide) (tile(PAD * 1.5, y, i), (y += s.h + PAD * 2));
    writeFileSync(join(out, `${w.id}-${locale}.png`), c.toBuffer('image/png'));
  }
console.log(out);
