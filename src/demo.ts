/** Sample captions for the gallery, the editor and the tests: a meeting starting, in the user's language. */
import { localize } from '@kiosko/sdk';
import { L } from './i18n.ts';
import type { Caption, CaptionsData } from './types.ts';

const SAID = [
  L('Good morning everyone, shall we start?', 'Buenos días a todos, ¿empezamos?', 'Guten Morgen zusammen, wollen wir anfangen?', '大家早上好，我们开始吧？', '大家早安，我們開始吧？'),
  L('First, the budget for next quarter.', 'Primero, el presupuesto del próximo trimestre.', 'Zuerst das Budget für das nächste Quartal.', '首先是下个季度的预算。', '首先是下一季的預算。'),
  L('We are a little over', 'Vamos un poco por encima', 'Wir liegen etwas darüber', '我们稍微超支了', '我們稍微超支了'),
];
const IN_ENGLISH = ['Good morning everyone, shall we start?', 'First, the budget for next quarter.'];

export function demoData(now: number, locale = 'en'): CaptionsData {
  // The language of the sample is the user's.
  const lang = localize(L('en', 'es', 'de', 'zh', 'zh'), locale);
  const lines: Caption[] = SAID.slice(0, 2).map((s, i) => ({ id: i + 1, at: now - (2 - i) * 6000, text: localize(s, locale), lang }));
  const target = lang === 'en' ? 'es' : 'en';
  const translated: Caption[] = lines.map((l, i) => ({ id: l.id, at: l.at, text: target === 'en' ? IN_ENGLISH[i]! : localize(SAID[i]!, 'es'), lang: target }));
  return {
    state: 'listening',
    listening: true,
    speaking: true,
    input: 'microphone',
    model: 'base-q5_1',
    language: 'auto',
    heard: lang,
    lines,
    partial: { id: 0, at: now - 300, text: localize(SAID[2]!, locale), lang },
    translated,
    translateWith: target === 'en' ? 'whisper' : 'llm',
    translateTo: target,
    devices: { inputs: [], outputs: [] },
    stats: { latencyMs: 640, rtf: 0.12 },
  };
}
