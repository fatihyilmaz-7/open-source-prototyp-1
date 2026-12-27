import translations from './translations.json' with { type: 'json' };

export const DEFAULT_LANGUAGE = 'en';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'ko', label: '한국어' },
  { code: 'fr', label: 'Français' },
  { code: 'it', label: 'Italiano' },
  { code: 'es', label: 'Español' },
  { code: 'zh', label: '中文' },
  { code: 'uz', label: 'Oʻzbekcha' },
  { code: 'ja', label: '日本語' },
];

const validLangCodes = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isValidLanguage(code) {
  return validLangCodes.has(code);
}

function getNestedValue(obj, path) {
  return path.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

export function translate(lang, key, params = {}) {
  const safeLang = validLangCodes.has(lang) ? lang : DEFAULT_LANGUAGE;
  let value =
    getNestedValue(translations[safeLang], key) ??
    getNestedValue(translations[DEFAULT_LANGUAGE], key) ??
    key;

  if (typeof value !== 'string') return String(value);

  Object.entries(params).forEach(([k, v]) => {
    value = value.replaceAll(`{${k}}`, String(v));
  });

  return value;
}
