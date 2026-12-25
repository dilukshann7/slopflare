// Chooses the theme before anything is drawn: a blocking script, because the app itself starts after the first paint,
// and a file, because the content policy forbids inline scripts. lib/theme.ts does the same while the app runs.
try {
  const chosen = localStorage.getItem('theme');
  const dark = chosen === 'dark' || (chosen === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch {
  // Without storage, the light theme stays.
}
