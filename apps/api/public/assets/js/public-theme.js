(function (root) {
  var STORAGE_KEY = 'akai-theme';

  function resolveTheme(stored, prefersDark) {
    if (stored === 'light' || stored === 'dark') return stored;
    return prefersDark ? 'dark' : 'light';
  }

  function readStoredTheme(storage) {
    try {
      return (storage || localStorage).getItem(STORAGE_KEY);
    } catch (_) {
      return null;
    }
  }

  function syncButton(theme, doc) {
    var d = doc || document;
    var btn = d.getElementById('public-theme-toggle');
    if (!btn) return;
    var next = theme === 'dark' ? 'light' : 'dark';
    var label = 'Switch to ' + next + ' mode';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', String(theme === 'dark'));
    var icon = btn.querySelector('i');
    if (icon) {
      icon.className = theme === 'dark' ? 'bi bi-sun-fill' : 'bi bi-moon-stars-fill';
    }
  }

  function applyTheme(theme, doc, storage) {
    var d = doc || document;
    d.documentElement.dataset.bsTheme = theme;
    try {
      (storage || localStorage).setItem(STORAGE_KEY, theme);
    } catch (_) {}
    syncButton(theme, d);
  }

  function initPublicTheme(doc, win, storage) {
    var d = doc || document;
    var w = win || (typeof window !== 'undefined' ? window : undefined);
    var prefersDark = Boolean(
      w && w.matchMedia && w.matchMedia('(prefers-color-scheme: dark)').matches,
    );
    var initial = resolveTheme(readStoredTheme(storage), prefersDark);
    d.documentElement.dataset.bsTheme = initial;

    function bind() {
      var active = d.documentElement.dataset.bsTheme === 'dark' ? 'dark' : 'light';
      syncButton(active, d);
      var btn = d.getElementById('public-theme-toggle');
      if (!btn || btn.dataset.themeBound === '1') return;
      btn.dataset.themeBound = '1';
      btn.addEventListener('click', function () {
        var current = d.documentElement.dataset.bsTheme === 'dark' ? 'dark' : 'light';
        applyTheme(current === 'dark' ? 'light' : 'dark', d, storage);
      });
    }

    if (d.readyState === 'loading') {
      d.addEventListener('DOMContentLoaded', bind);
    } else {
      bind();
    }
    return initial;
  }

  root.__akaiPublicTheme = {
    STORAGE_KEY: STORAGE_KEY,
    resolveTheme: resolveTheme,
    applyTheme: applyTheme,
    initPublicTheme: initPublicTheme,
  };
  if (typeof document !== 'undefined') {
    initPublicTheme(document, root, typeof localStorage !== 'undefined' ? localStorage : undefined);
  }
})(typeof window !== 'undefined' ? window : globalThis);
