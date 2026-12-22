// Page "method, limits, validation": shows the text in the language chosen in the app, with the same light/dark choice.

import { loadLanguage, saveLanguage } from './lib/i18n.js';
import { loadTheme } from './lib/theme.js';

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();

function show(lang) {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-page-lang]')) el.hidden = el.dataset.pageLang !== lang;
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
}

const theme = loadTheme(storage);
if (theme !== 'system') document.documentElement.dataset.theme = theme;
for (const b of document.querySelectorAll('[data-lang]')) {
  b.addEventListener('click', () => {
    saveLanguage(storage, b.dataset.lang);
    show(b.dataset.lang);
  });
}
show(loadLanguage(storage, navigator.language));
