import { ArrowUpRight, Settings } from 'lucide-react';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { UpdateState } from '../../../shared/types';
import { bridge } from '../lib/api';
import { setTheme, THEMES, useTheme, type Theme } from '../lib/theme';
import { BackgroundSettings, NotificationSettings } from './background';
import { Button, Dialog, IconButton, Tabs } from './kit';
import { HOME, UpdateAction, UpdateButton, UpdateSettings, useUpdates } from './updates';
import './settings.css';

interface Section {
  id: string;
  title: string;
  /** Other words that find it in the search. */
  words: string;
  body: (updates?: UpdateState) => ReactNode;
  /** A button beside "Close". */
  action?: (updates?: UpdateState) => ReactNode;
}

/** Settings of the app itself. A further section needs only an entry here: the dialog and the search show it. */
export const SETTINGS: Section[] = [
  { id: 'appearance', title: 'Appearance', words: 'dark light theme mode colors colours night look windows', body: () => <Appearance /> },
  { id: 'notifications', title: 'Notifications', words: 'notify alert push message windows new deployment live version build failed worker errors website 500 tunnel down certificate expires nameservers domain renewal bell test', body: () => <NotificationSettings /> },
  { id: 'background', title: 'Tray and start', words: 'background autostart start with windows startup close minimize keep running', body: () => <BackgroundSettings /> },
  { id: 'updates', title: 'Updates', words: 'new version upgrade slopflare download install release', body: (state) => state && <UpdateSettings state={state} />, action: (state) => state && <UpdateAction state={state} /> },
  { id: 'about', title: 'About', words: 'slopflare version license open source github unofficial help', body: (state) => <About version={state?.version} /> },
];

let shown: string | null = null;
const listeners = new Set<() => void>();
const show = (section: string | null) => {
  shown = section;
  for (const tell of listeners) tell();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const openSettings = (section = SETTINGS[0].id) => show(section);
export const closeSettings = () => show(null);

/** Draws the settings while they are open. There is one for the whole app, also before anybody has connected. */
export function SettingsHost() {
  const open = useSyncExternalStore(subscribe, () => shown);
  // The menu in the tray leads here as well.
  useEffect(() => {
    const look = () => void bridge.background.wantedSettings().then((section) => { if (section) show(section); });
    look();
    return bridge.background.onWanted(look);
  }, []);
  return open && <SettingsDialog open={open} />;
}

function SettingsDialog({ open }: { open: string }) {
  const updates = useUpdates();
  const section = SETTINGS.find((s) => s.id === open) ?? SETTINGS[0];
  return (
    <Dialog title="Settings" onClose={closeSettings} footer={<><Button onClick={closeSettings}>{section.id === 'updates' && updates?.next ? 'Later' : 'Close'}</Button>{section.action?.(updates)}</>}>
      <Tabs tabs={SETTINGS.map((s) => [s.id, s.title])} value={section.id} onChange={show} />
      <div className="settings-body">{section.body(updates)}</div>
    </Dialog>
  );
}

/** For the bar at the top. A new version of the app stands beside it. */
export function SettingsButton() {
  return (
    <>
      <UpdateButton onClick={() => openSettings('updates')} />
      <IconButton label="Settings" onClick={() => openSettings()}><Settings size={15} /></IconButton>
    </>
  );
}

const HINTS: Record<Theme, string> = { light: 'Always light.', dark: 'Always dark.', system: 'Changes when Windows does.' };

function Appearance() {
  const chosen = useTheme();
  return (
    <div className="themes" role="group" aria-label="Theme">
      {THEMES.map(([id, label]) => (
        <button key={id} type="button" className="theme" aria-pressed={id === chosen} onClick={() => setTheme(id)}>
          <span className="theme-pictures" aria-hidden="true">
            {(id === 'system' ? ['light', 'dark'] : [id]).map((look) => <span key={look} className="theme-picture" data-theme={look}><i /><b><u /><u /><u /></b></span>)}
          </span>
          <strong>{label}</strong>
          <span>{HINTS[id]}</span>
        </button>
      ))}
    </div>
  );
}

function About({ version }: { version?: string }) {
  return (
    <>
      <p>Slopflare{version && ` ${version}`}</p>
      <p className="muted">An unofficial app for Cloudflare, not made or endorsed by Cloudflare. It is open source under the MIT license.</p>
      <p><button type="button" className="link go" onClick={() => bridge.openExternal(HOME)}>Source code on GitHub <ArrowUpRight size={13} /></button></p>
    </>
  );
}
