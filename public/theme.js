// Runs before first paint so the page never flashes the wrong theme.
(function () {
  var theme;
  try {
    theme = localStorage.getItem('2048:theme');
  } catch (e) {}
  if (theme !== 'light' && theme !== 'dark') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
