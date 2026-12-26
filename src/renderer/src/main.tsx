import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/host-grotesk/index.css';
import '@fontsource-variable/host-grotesk/wght-italic.css';
import './styles.css';
import './ui/controls.css';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CfError } from './lib/api';
import { watchFocus } from './lib/focus';
import { movePages } from './lib/motion';
import { watchTheme } from './lib/theme';
import { watchHints } from './ui/hints';
import { ConfirmHost } from './ui/kit';
import { SettingsHost } from './ui/settings';
import { Toaster } from './ui/toast';

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // A page that was open in the last half hour is there at once, and only what changed is drawn again.
      gcTime: 30 * 60_000,
      // Only connection problems are worth retrying: a refusal will not change by itself.
      retry: (count, error) => count < 2 && error instanceof CfError && (error.status === 0 || error.status >= 500),
      networkMode: 'always',
    },
    // Answers can hold one-time secrets, so they leave memory together with the form.
    mutations: { networkMode: 'always', gcTime: 0 },
  },
});

// A window that is only behind another one still counts as visible, so coming back from the dashboard shows up as focus alone.
focusManager.setEventListener((check) => {
  const listener = () => check();
  const events = ['focus', 'visibilitychange'];
  for (const name of events) window.addEventListener(name, listener);
  return () => { for (const name of events) window.removeEventListener(name, listener); };
});

watchTheme();
watchFocus();
watchHints();
movePages();

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <App />
    <SettingsHost />
    <ConfirmHost />
    <Toaster />
  </QueryClientProvider>,
);
