import type { Localized } from '@kiosko/sdk';

/** A text in the plugin's five languages: English, Spanish, German, Simplified and Traditional Chinese. */
export const L = (en: string, es: string, de: string, hans: string, hant: string): Localized => ({ en, es, de, 'zh-Hans': hans, 'zh-Hant': hant });

export const LANGUAGES = ['en', 'es', 'de', 'zh-Hant', 'zh-Hans'];

/**
 * Languages Whisper can be told to expect (ISO 639-1, as whisper.cpp takes
 * them), the five of Kiosko's interface first. `auto` lets Whisper detect it
 * on every utterance.
 */
export const SPOKEN = ['en', 'es', 'de', 'zh', 'fr', 'it', 'pt', 'ca', 'eu', 'gl', 'nl', 'pl', 'ru', 'uk', 'ja', 'ko', 'ar', 'hi', 'tr', 'sv'] as const;
export type Spoken = (typeof SPOKEN)[number];

const UI = ['en', 'es', 'de', 'zh-Hans', 'zh-Hant'] as const;

/** A language's name in the five interface languages, from the system's ICU data ("Spanish", "Spanisch", "西班牙语"…). */
export function languageName(code: string): Localized {
  const out: Record<string, string> = {};
  for (const ui of UI) {
    try {
      out[ui] = new Intl.DisplayNames([ui], { type: 'language' }).of(code) ?? code;
    } catch {
      out[ui] = code;
    }
  }
  return out as Localized;
}

/**
 * whisper.cpp names the language it heard in full and in English
 * ("spanish"); the code for it, for the panel's small "ES" and to compare.
 */
const BY_NAME: Record<string, string> = {
  english: 'en', spanish: 'es', german: 'de', chinese: 'zh', french: 'fr', italian: 'it', portuguese: 'pt', catalan: 'ca', basque: 'eu', galician: 'gl',
  dutch: 'nl', polish: 'pl', russian: 'ru', ukrainian: 'uk', japanese: 'ja', korean: 'ko', arabic: 'ar', hindi: 'hi', turkish: 'tr', swedish: 'sv',
  cantonese: 'yue', danish: 'da', finnish: 'fi', greek: 'el', czech: 'cs', romanian: 'ro', hungarian: 'hu', norwegian: 'no', vietnamese: 'vi', thai: 'th', indonesian: 'id', hebrew: 'he',
};

export function languageCode(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  if (!n || n === 'unknown') return undefined;
  if (/^[a-z]{2,3}$/.test(n)) return n;
  return BY_NAME[n];
}
