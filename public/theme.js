// Runs before first paint so the page never flashes the wrong theme or mode.
(function () {
  var theme, mode;
  try {
    theme = localStorage.getItem('2048:theme');
    mode = localStorage.getItem('2048:mode');
  } catch (e) {}
  // New visitors start in Ranked, as in main.ts.
  document.documentElement.dataset.mode = mode === 'classic' || mode === 'daily' ? mode : 'ranked';
  if (theme !== 'light' && theme !== 'dark') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
