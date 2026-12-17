import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGS } from './translations';
import { CORRIDOR_TRANSLATIONS } from './corridorTranslations';
import type { CorridorActId } from '../types/corridor';

function collectLeafPaths(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') {
    return [prefix];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) =>
      collectLeafPaths(item, `${prefix}[${idx}]`),
    );
  }
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .flatMap((key) =>
        collectLeafPaths(
          (value as Record<string, unknown>)[key],
          prefix ? `${prefix}.${key}` : key,
        ),
      );
  }
  return [prefix];
}

function collectAllStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectAllStrings(item));
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap((v) => collectAllStrings(v));
  }
  return [];
}

const EXPECTED_ACTS: readonly CorridorActId[] = [
  'orbit',
  'highway',
  'terminal',
  'sea',
  'command',
];

describe('corridor i18n translations', () => {
  it('has 100% identical recursive key paths across tk, ru, and en', () => {
    const tkPaths = collectLeafPaths(CORRIDOR_TRANSLATIONS.tk);
    const ruPaths = collectLeafPaths(CORRIDOR_TRANSLATIONS.ru);
    const enPaths = collectLeafPaths(CORRIDOR_TRANSLATIONS.en);

    expect(tkPaths.length).toBeGreaterThanOrEqual(40);
    expect(ruPaths).toEqual(tkPaths);
    expect(enPaths).toEqual(tkPaths);
  });

  it('defines all 5 corridor acts in every locale', () => {
    for (const lang of SUPPORTED_LANGS) {
      expect(Object.keys(CORRIDOR_TRANSLATIONS[lang].acts)).toEqual(EXPECTED_ACTS);
    }
  });

  it('contains zero empty or whitespace-only string values in any locale', () => {
    for (const lang of SUPPORTED_LANGS) {
      const strings = collectAllStrings(CORRIDOR_TRANSLATIONS[lang]);
      expect(strings.length).toBeGreaterThanOrEqual(40);
      for (const str of strings) {
        expect(
          str.trim().length,
          `Empty string found in corridor locale ${lang}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('contains zero Romanian S-comma characters (U+0218 / U+0219) and uses Latin S-cedilla (U+015E / U+015F)', () => {
    const allTk = collectAllStrings(CORRIDOR_TRANSLATIONS.tk).join('\n');
    expect(allTk.includes('\u0218')).toBe(false);
    expect(allTk.includes('\u0219')).toBe(false);
    expect(allTk.includes('\u015e') || allTk.includes('\u015f')).toBe(true);
  });

  it('includes all required Turkmen diacritics (Ä, Ö, Ü, Ý, Ž, Ş, Ç, Ň) in tk locale', () => {
    const combinedTk = collectAllStrings(CORRIDOR_TRANSLATIONS.tk)
      .join(' ')
      .toLowerCase();
    const requiredDiacritics = ['ä', 'ö', 'ü', 'ý', 'ž', 'ş', 'ç', 'ň'];

    for (const ch of requiredDiacritics) {
      expect(
        combinedTk.includes(ch),
        `Missing Turkmen diacritic "${ch}" in CORRIDOR_TRANSLATIONS.tk`,
      ).toBe(true);
    }
  });
});
