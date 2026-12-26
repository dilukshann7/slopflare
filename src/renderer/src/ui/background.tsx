import { Bell as BellIcon, BellRing, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BackgroundState, WatchKind, WatchLook } from '../../../shared/types';
import { bridge } from '../lib/api';
import { ago } from '../lib/format';
import { mayLeave } from '../lib/leave';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { ask, Button, Switch } from './kit';
import { openSettings } from './settings';
import { toast } from './toast';
import './background.css';
import './quick.css';

interface Kind {
  id: WatchKind;
  label: string;
  how: string;
  /** What stands before the names of what is wrong. Without it, there is nothing that could be wrong. */
  wrong?: string;
}
/** What the person can choose. */
export const KINDS: [title: string, kinds: Kind[]][] = [
  ['What happens', [
    { id: 'deploys', label: 'A new version is live', how: 'A Pages site was deployed, or the code of a Worker has changed. Looks every five minutes.' },
    { id: 'alerts', label: 'Cloudflare sends an alert', how: 'What Cloudflare writes to you by mail or webhook, such as attacks, incidents and bills. You choose these on the page Notifications. Looks every five minutes.' },
  ]],
  ['What goes wrong', [
    { id: 'builds', label: 'A Pages or Workers build failed', how: 'Looks every five minutes at the newest build of each project.', wrong: 'Failed' },
    { id: 'errors', label: 'A Worker keeps failing', how: 'At least 5 requests in 15 minutes ended with an error, and they are a tenth of all. Looks every five minutes.', wrong: 'Failing' },
    { id: 'sites', label: 'A website has server errors', how: 'At least 10 requests in 15 minutes got an error 500 or higher, and they are a tenth of all. Looks every five minutes.', wrong: 'Errors' },
    { id: 'tunnels', label: 'A tunnel went down', how: 'Looks every five minutes.', wrong: 'Down' },
  ]],
  ['What runs out', [
    { id: 'certificates', label: 'A certificate expires within 14 days', how: 'Looks once a day. Cloudflare replaces some certificates only a few days before their end. Of those, you hear if that did not work.', wrong: 'Expires soon' },
    { id: 'nameservers', label: 'A domain no longer points to Cloudflare', how: 'Looks every half hour whether Cloudflare still finds its nameservers at the domain.', wrong: 'Points elsewhere' },
    { id: 'renewals', label: 'A registered domain expires within 30 days', how: 'Only domains that you registered with Cloudflare, and that are not renewed by themselves. Looks twice a day.', wrong: 'Expires soon' },
  ]],
];
const ALL = KINDS.flatMap(([, kinds]) => kinds);

/** Few names, because an account can have hundreds of projects. */
const names = (all: string[]) => (all.length > 5 ? `${all.slice(0, 5).join(', ')} and ${all.length - 5} more` : all.join(', '));

/** The state of the part of the app that runs without a window. */
export function useBackground() {
  const [state, setState] = useState<BackgroundState>();
  useEffect(() => {
    const off = bridge.background.onChange(setState);
    void bridge.background.state().then(setState);
    return off;
  }, []);
  const set = (what: Parameters<typeof bridge.background.set>[0]) => (on: boolean) => bridge.background.set(what, on).then(setState, (e: Error) => toast.error(e.message));
  return { state, set };
}

/** The tray, and the start with Windows. */
export function BackgroundSettings() {
  const { state, set } = useBackground();
  if (!state) return null;
  const { installed, tray, autostart } = state;
  return (
    <div className="background">
      <div className="setting">
        <div className="grow"><h3>Keep Slopflare in the tray when the window is closed</h3><p>It goes on beside the clock, and can still notify you. To end it, right-click its icon and choose Quit.</p></div>
        <Switch label="Keep Slopflare in the tray when the window is closed" checked={tray} onChange={set('tray')} />
      </div>
      <div className="setting">
        <div className="grow"><h3>Start with Windows</h3><p>{!installed ? 'Only for a copy that was installed.' : tray || autostart ? 'Starts in the tray, without a window.' : 'Starts in the tray, so turn that on first.'}</p></div>
        <Switch label="Start with Windows" checked={autostart} disabled={!installed || (!tray && !autostart)} onChange={set('autostart')} />
      </div>
    </div>
  );
}

/** Which notifications Windows shows. */
export function NotificationSettings() {
  const { state, set } = useBackground();
  const [testing, setTesting] = useState(false);
  if (!state) return null;
  const { installed, tray, notify, looks } = state;
  const every = ALL.every(({ id }) => notify[id]);
  const setAll = async (on: boolean) => { for (const { id } of ALL) if (notify[id] !== on) await set(id)(on); };
  const test = async () => {
    setTesting(true);
    // Errors from the other side begin with where they come from.
    await bridge.background.test().catch((e: Error) => toast.error(e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')));
    setTesting(false);
  };
  return (
    <div className="background">
      <div className="background-about">
        <p>{installed
          ? 'Choose what Windows tells you about. While Slopflare runs, it asks Cloudflare from time to time, only for the login in use. What is wrong already is only listed here.'
          : 'This copy was not installed, so Windows shows no notifications from it.'}</p>
        {installed && <div className="row wrap"><Button onClick={() => void setAll(!every)}>{every ? 'Turn all off' : 'Turn all on'}</Button><Button busy={testing} onClick={test}><BellRing size={14} /> Send a test</Button></div>}
      </div>
      {installed && !tray && ALL.some(({ id }) => notify[id]) && (
        <div className="note-box" role="status"><Info size={15} /><div className="grow">Notifications end when you close the window.</div><Button onClick={() => void set('tray')(true)}>Keep it in the tray</Button></div>
      )}
      {KINDS.map(([title, kinds]) => (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          {kinds.map(({ id, label, how, wrong }) => (
            <div className="setting" key={id}>
              <div className="grow"><h3>{label}</h3><p>{how}</p>{installed && notify[id] && <Look look={looks[id]} wrong={wrong} />}</div>
              <Switch label={label} checked={installed && notify[id]} disabled={!installed} onChange={set(id)} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** At the top: what was told since the start, what is wrong now, and the way to choose. */
export function Bell() {
  const menu = useRef<HTMLDivElement>(null);
  const { state } = useBackground();
  const [read, setRead] = useState(0);
  const recent = state?.recent ?? [], newest = recent[0]?.id ?? 0;
  const on = !!state?.installed && ALL.some(({ id }) => state.notify[id]);
  const wrong = on ? ALL.flatMap(({ id, wrong: what }) => (what && state.looks[id]?.wrong.length ? [{ id, what, found: state.looks[id].wrong }] : [])) : [];
  const unread = newest > read;
  const leave = (then: () => void) => () => { menu.current?.hidePopover(); then(); };
  const label = unread ? 'Notifications. There are new ones.' : 'Notifications';
  return (
    <>
      <button type="button" className="icon-btn bell-btn" popoverTarget="bell-menu" aria-label={label} title={label}><BellIcon size={15} />{unread && <i />}</button>
      {createPortal(
        <div ref={menu} id="bell-menu" className="quick-menu bell-menu" popover="auto" role="group" aria-label="Notifications" onToggle={() => setRead(newest)}>
          <div className="quick-list">
            {wrong.length > 0 && <section aria-label="Wrong now"><h3>Wrong now</h3>{wrong.map(({ id, what, found }) => <p key={id} className="bell-wrong"><TriangleAlert size={14} /><span><b>{what}:</b> {names(found)}</span></p>)}</section>}
            {recent.length > 0 && (
              <section aria-label="Since the start of Slopflare">
                <h3>Since the start of Slopflare</h3>
                {recent.map(({ id, at, title, body }) => <button key={id} type="button" className="quick" onClick={leave(() => void bridge.background.openTold(id))}><span className="grow"><b>{title}</b><small className="bell-body">{body}</small></span><small className="bell-at">{ago(at)}</small></button>)}
              </section>
            )}
            {!recent.length && !wrong.length && <p className="quick-none">{on ? 'Nothing happened since Slopflare started.' : 'Windows can tell you about new deployments, failed builds, website errors and more, also while the window is closed.'}</p>}
          </div>
          <div className="quick-foot"><Button kind={on ? undefined : 'primary'} onClick={leave(() => openSettings('notifications'))}>Choose notifications</Button></div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** What is wrong already at the first look comes without a notification, so it stands here. */
function Look({ look, wrong }: { look?: WatchLook; wrong?: string }) {
  if (!look) return <p className="look" role="status">Waiting for the first look.</p>;
  const { at, wrong: found, error, refused, some } = look;
  return (
    <div className="look" role="status">
      {some && !error && <p>Last look: {ago(at)}. {!wrong ? 'You hear about the next one.' : found.length ? <><b>{wrong}:</b> {names(found)}</> : 'Nothing is wrong.'}</p>}
      {error && <p className="bad">The last look, {ago(at)}, was not complete: {error.replace(/\.$/, '')}. Slopflare tries again.</p>}
      {error && found.length > 0 && <p><b>{wrong}:</b> {names(found)}</p>}
      {refused.map(({ needs, said }) => (
        <p key={needs}>{needs === 'Workers CI' && /invalid (access |api )?token/i.test(said)
          ? 'Builds of Workers are not watched. Cloudflare shows them only to an API token of a user, not to one of the account.'
          : <>{some ? 'Some of it is not watched' : 'Not watched'}, because the token may not read it. Add the permission <b>{permissionName(needs, 'Read')}</b> in Cloudflare, then turn this off and on.</>}</p>
      ))}
      {!some && !error && !refused.length && <p>Last look: {ago(at)}. There is nothing to watch in this login.</p>}
    </div>
  );
}

/** Opens the page that a notification leads to. `clear` closes what may stand over it. */
export function useWantedPage(account: string | undefined, choose: (id: string) => void, clear: (page: boolean) => void) {
  const latest = useRef({ account, choose, clear });
  latest.current = { account, choose, clear };
  useEffect(() => {
    const look = async () => {
      const target = await bridge.background.wantedPage();
      if (!target) return;
      // The search and the settings hold nothing that could be lost.
      const other = document.querySelector('dialog[open]:not(.palette, [aria-label="Settings"])'), sameAccount = target.account === latest.current.account;
      // Already there. What somebody types on this page stays.
      if (sameAccount && location.hash === `#/${target.page.map(encodeURIComponent).join('/')}`) return other ? undefined : latest.current.clear(false);
      if (other && !(await ask({ title: 'Open the page of the notification?', body: 'This closes the window that is open here, with what you entered.', action: 'Open page' }))) return;
      if ((other || !sameAccount) && !(await mayLeave())) return;
      // A window can belong to a page that stays when only its part changes, so the page is built anew.
      latest.current.clear(!!other);
      if (target.account !== latest.current.account) latest.current.choose(target.account);
      go(...target.page);
    };
    void look();
    return bridge.background.onWanted(() => void look());
  }, []);
}
