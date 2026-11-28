// references:
// https://en.wikipedia.org/wiki/IETF_language_tag
// https://en.wikipedia.org/wiki/List_of_language_names

import { getString } from '@i18n/translations';

export const languagesMapping: Record<string, string> = {
  'id': 'Bahasa Indonesia',
  'bn': 'Bangla',
  'en': 'English',
  'es': 'Español',
  'fr': 'Français',
  'pl': 'Polski',
  'pt': 'Português',
  'vi': 'Tiếng Việt',
  'tr': 'Türkçe',
  'ru': 'Русский',
  'uk': 'Українська',
  'ab': '‎العربية',
  'th': 'ไทย',
  'zh': '中文, 汉语, 漢語',
  'ja': '日本語',
  'ko': '조선말, 한국어',
  'multi': 'Multi',
};

export const languages = Object.values(languagesMapping);

/**
 * Plugins declare their content language as a free-form string, so the same
 * language shows up under several spellings (a code, the English name, the
 * native name). Map every known spelling onto the canonical display name used
 * by the language filter, otherwise plugins in that language can never be
 * enabled in Browse settings and stay hidden.
 */
const languageNameAliases: Record<string, string> = {
  'bn': 'Bangla',
  'ben': 'Bangla',
  'bangla': 'Bangla',
  'bengali': 'Bangla',
  'বাংলা': 'Bangla',
};

export const normalizePluginLanguage = (lang: string): string =>
  languageNameAliases[lang.trim().toLocaleLowerCase()] ?? lang;

export const getLocaleLanguageName = (lang: string): string => {
  const normalized = normalizePluginLanguage(lang);
  if (normalized !== 'Multi') return normalized;
  return getString('browseSettingsScreen.multi');
};
