/**
 * Both widgets at 8 sizes × 3 languages, in every state (the demo, long
 * speech, Chinese, a speaker change, each state without captions), without
 * throwing, without painting outside their box and without text under
 * 11 px; "● Listening" whenever the microphone is open; `empty`, `redraw`,
 * and the "seen" mark only from a panel, never the editor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { THEMES, createBaseContext, defaultsOf, type WidgetDefinition } from '@kiosko/sdk';
import { registerPanelFonts, renderWidget, widgetState } from '@kiosko/sdk/testing';
import { demoData } from './demo.ts';
import { MIN_PX, SOURCE } from './draw.ts';
import { lastSeen, resetSeen } from './seen.ts';
import type { CaptionsData } from './types.ts';
import { live } from './widget-live.ts';
import { translated } from './widget-translated.ts';

const NOW = new Date(2026, 10, 29, 10, 42).getTime();
const SIZES = [{ w: 172, h: 320 }, { w: 240, h: 70 }, { w: 320, h: 200 }, { w: 480, h: 240 }, { w: 800, h: 160 }, { w: 1920, h: 140 }, { w: 200, h: 36 }, { w: 320, h: 480 }];
const LOCALES = ['en', 'es', 'zh-Hant'];
const WIDGETS = [live, translated] as WidgetDefinition<any, any>[];

const LONG = 'So the plan for the next quarter is to move the whole billing service to the new cluster, keep the old one running for two weeks in case anything goes wrong, and only then switch the DNS over, which means the on-call rota has to change as well.';

function variants(): [string, CaptionsData][] {
  const d = demoData(NOW, 'en');
  const long: CaptionsData = { ...d, lines: [...d.lines, { id: 9, at: NOW - 1000, text: LONG, lang: 'en', turn: true }], translated: [...d.translated, { id: 9, at: NOW - 1000, text: LONG, lang: 'es' }], partial: { id: 0, at: NOW, text: LONG.slice(0, 90) } };
  const chinese: CaptionsData = { ...demoData(NOW, 'zh-Hans'), lines: [{ id: 1, at: NOW - 3000, text: '大家早上好，我们开始每周的例会。首先请财务部门介绍一下下个季度的预算情况。', lang: 'zh' }, { id: 2, at: NOW - 1000, text: '我们稍微超支了，主要是因为差旅。', lang: 'zh', turn: true }], translated: [{ id: 1, at: NOW - 3000, text: 'Good morning everyone, let us start the weekly meeting.', lang: 'en' }] };
  const base = { ...d, lines: [], translated: [], partial: undefined, speaking: false } as CaptionsData;
  const silent: CaptionsData = { ...base };
  const old: CaptionsData = { ...d, speaking: false, partial: undefined, lines: d.lines.map((l) => ({ ...l, at: NOW - 3_600_000 })), translated: d.translated.map((l) => ({ ...l, at: NOW - 3_600_000 })) };
  const states: [string, CaptionsData][] = (['idle', 'hours', 'no-engine', 'no-capture', 'downloading', 'starting', 'error'] as const).map((state) => [state, { ...base, state, listening: false, progress: 0.42, until: '09:00', error: 'pw-record ended (code 1): target node not found' }]);
  const monitor: CaptionsData = { ...base, state: 'no-capture', listening: false, input: 'monitor' };
  const file: CaptionsData = { ...d, input: 'file' };
  const llmDown: CaptionsData = { ...base, translateWith: 'llm', translateTo: 'de', translateError: 'LLM: connect ECONNREFUSED 127.0.0.1:11434' };
  return [['demo', d], ['long', long], ['chinese', chinese], ['silent', silent], ['old lines', old], ...states, ['monitor', monitor], ['test file', file], ['llm down', llmDown]];
}

// `paint` uses a canvas of its own: with the panel's letters from the start, not only once `renderWidget` has loaded them.
registerPanelFonts();

const M = 16;
function paint(w: WidgetDefinition<any, any>, data: CaptionsData | undefined, size: { w: number; h: number }, locale: string, extra: { cacheDir?: string; preview?: boolean } = {}) {
  const texts: { text: string; size: number }[] = [];
  const spy = { ...kit, drawTracked: (g: never, text: string, x: number, y: number, o: { size: number }) => (texts.push({ text, size: o.size }), kit.drawTracked(g, text, x, y, o as never)) };
  const W = size.w + 2 * M, H = size.h + 2 * M;
  const g = createCanvas(W, H).getContext('2d');
  const theme = THEMES[0]!;
  let error: string | undefined;
  try {
    w.render(g as never, { ...createBaseContext({ now: NOW, locale, ...(extra.cacheDir ? { cacheDir: extra.cacheDir } : {}) }), options: defaultsOf(w.options as never), data: undefined, sources: data ? { [SOURCE]: data } : {}, working: true, box: { x: M, y: M, w: size.w, h: size.h }, theme, fonts: theme.fonts, kit: spy, canvas: { createCanvas }, preview: !!extra.preview } as never);
  } catch (err) {
    error = String(err);
  }
  let outside = 0;
  for (const [x, y, sw, sh] of [[0, 0, W, M], [0, H - M, W, M], [0, M, M, size.h], [W - M, M, M, size.h]] as const) {
    const px = g.getImageData(x, y, sw, sh).data;
    for (let i = 3; i < px.length; i += 4) if (px[i]! > 24) outside++;
  }
  return { texts, outside, error };
}

test('both widgets paint at 8 sizes × 3 languages, in every state: no throwing, nothing outside the box, no text under 11 px', () => {
  for (const w of WIDGETS)
    for (const [name, data] of [...variants(), ['no data yet', undefined] as [string, undefined]])
      for (const size of SIZES)
        for (const locale of LOCALES) {
          const r = paint(w, data, size, locale);
          const where = `${w.id} ${name} ${size.w}x${size.h} ${locale}`;
          assert.equal(r.error, undefined, where);
          assert.equal(r.outside, 0, where);
          assert.ok(r.texts.length > 0, `${where} paints text`);
          assert.deepEqual(r.texts.filter((x) => x.size < MIN_PX).map((x) => `${x.text} ${x.size}`), [], where);
        }
});

test('the same with the SDK\'s own check, with the demo, in the five languages', () => {
  for (const w of WIDGETS)
    for (const locale of ['en', 'es', 'de', 'zh-Hans', 'zh-Hant']) {
      const r = renderWidget(w, { locale, now: NOW });
      assert.equal(r.error, undefined, `${w.id} ${locale}`);
      assert.equal(r.outside, 0, `${w.id} ${locale}`);
    }
});

const texts = (w: WidgetDefinition<any, any>, data: CaptionsData | undefined, size = { w: 480, h: 240 }, locale = 'en') => paint(w, data, size, locale).texts.map((x) => x.text);
const v = Object.fromEntries(variants());

test('live: the last lines, newest at the bottom, the sentence in progress last; "Listening" and the language on top', () => {
  const t = texts(live, v.demo, { w: 1920, h: 200 });
  assert.equal(t[0], 'Listening');
  assert.equal(t[1], 'EN');
  assert.match(t.at(-1)!, /a little over$/, 'the words being heard come last');
  assert.match(t.slice(2).join(' '), /^Good morning everyone, shall we start\? First, the budget for next quarter\. We are a little over/);
  const es = texts(live, demoData(NOW, 'es'), { w: 1920, h: 200 }, 'es');
  assert.equal(es[0], 'Escuchando');
  assert.ok(es.some((x) => /presupuesto/.test(x)));
  // A speaker change starts with a dash (a short line, so it is on show however the font wraps the lines before it).
  const turn: CaptionsData = { ...v.demo!, lines: [...v.demo!.lines, { id: 9, at: NOW - 1000, text: 'So the plan is simple.', lang: 'en', turn: true }], partial: undefined };
  assert.ok(texts(live, turn, { w: 1920, h: 140 }).includes('– So the plan is simple.'));
  // A long one shows its end, the newest words: what scrolls off is its start.
  assert.ok(texts(live, v.long, { w: 1920, h: 140 }).join(' ').includes('has to change as well.'));
  // Chinese is wrapped by character, and fits.
  const zh = texts(live, v.chinese, { w: 1920, h: 200 }, 'zh-Hans');
  assert.equal(zh[0], '正在收听');
  assert.ok(zh.some((x) => /超支/.test(x)));
  // A thin strip: the end of what was said.
  const strip = texts(live, v.long, { w: 800, h: 36 });
  assert.equal(strip.length, 2, 'the word "Listening" (there is room) and one line');
  assert.match(strip[1]!, /^….*$/);
  assert.equal(texts(live, v['test file'])[0], 'Listening (test file)');
});

test('"Listening" shows exactly while the microphone is open', () => {
  for (const [name, d] of variants())
    for (const size of [{ w: 480, h: 240 }, { w: 172, h: 320 }]) {
      const t = texts(live, d, size);
      assert.equal(t.some((x) => /^Listening/.test(x)), d.listening, `${name} ${size.w}`);
    }
});

test('what each state says', () => {
  const say = (name: string) => texts(live, v[name]).join(' ');
  assert.match(say('silent'), /Nobody is speaking/);
  assert.match(say('old lines'), /Nobody is speaking/);
  assert.match(say('no-engine'), /Install whisper\.cpp/);
  assert.match(say('no-capture'), /pw-record, parec or ffmpeg/);
  assert.match(say('monitor'), /this computer's sound/);
  assert.match(say('downloading'), /42 %/);
  assert.match(say('hours'), /Listens again at (09:00|9:00 AM)/);
  assert.match(say('error'), /Can't listen: pw-record ended/);
  assert.match(texts(translated, v['llm down']).join(' '), /Can't translate: LLM: connect ECONNREFUSED/);
});

test('translated: the translations, the original under each if asked, and "ES → EN"', () => {
  const d = demoData(NOW, 'es');
  const t = texts(translated, d);
  assert.equal(t[1], 'ES → EN');
  assert.match(t.slice(2).join(' '), /First, the budget for next quarter\.$/);
  assert.ok(!t.some((x) => /presupuesto/.test(x)));
  const both = paint({ ...translated, options: translated.options } as never, d, { w: 800, h: 400 }, 'en');
  assert.ok(both.texts.length > 0);
});

test('empty when nobody has spoken for a while (and outside its hours), not while someone speaks or something needs saying', () => {
  const st = (w: WidgetDefinition<any, any>, d: CaptionsData | undefined) => widgetState(w, 'empty', { sources: d ? { [SOURCE]: d } : {}, now: NOW });
  for (const w of WIDGETS) {
    assert.equal(st(w, v.demo), false);
    assert.equal(st(w, v.silent), true);
    assert.equal(st(w, v['old lines']), true);
    assert.equal(st(w, v.hours), true);
    assert.equal(st(w, v['no-engine']), false);
    assert.equal(st(w, { ...v.silent!, speaking: true }), false);
    assert.equal(st(w, undefined), false);
    // It never gives its turn away on its own: in a shared tile it listens during its turn.
    assert.equal(w.hideWhenEmpty, false);
  }
  assert.equal(st(translated, v['llm down']), false);
});

test('a repaint a second while captions run, once a minute otherwise', () => {
  const r = (d: CaptionsData | undefined) => (live.redraw as (c: unknown) => unknown)({ sources: d ? { [SOURCE]: d } : {}, data: undefined, now: NOW, options: {} });
  assert.deepEqual(r(v.demo), { everyMs: 1000 });
  assert.deepEqual(r(v.starting), { everyMs: 1000 });
  assert.equal(r(v.idle), 'minute');
  assert.equal(r(v.hours), 'minute');
});

test('the "seen" mark: written when painted for a panel, never for the editor\'s preview', () => {
  resetSeen();
  const dir = mkdtempSync(join(tmpdir(), 'captions-seen-'));
  try {
    paint(live, v.demo, { w: 480, h: 240 }, 'en', { cacheDir: dir, preview: true });
    assert.equal(lastSeen(dir, 'live'), 0);
    paint(live, v.demo, { w: 480, h: 240 }, 'en', { cacheDir: dir });
    assert.equal(lastSeen(dir, 'live'), NOW);
    assert.equal(lastSeen(dir, 'translated'), 0);
    paint(translated, v.demo, { w: 480, h: 240 }, 'en', { cacheDir: dir });
    assert.equal(lastSeen(dir, 'translated'), NOW);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
