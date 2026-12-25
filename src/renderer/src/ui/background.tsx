import { useEffect, useRef, useState } from 'react';
import type { BackgroundState, WatchKind, WatchLook } from '../../../shared/types';
import { bridge } from '../lib/api';
import { ago } from '../lib/format';
import { mayLeave } from '../lib/leave';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { ask, Switch } from './kit';
import { toast } from './toast';
import './background.css';

const KINDS: [kind: WatchKind, label: string, how: string, wrong: string][] = [
  ['builds', 'A Pages or Workers build failed', 'Looks every five minutes at the newest build of each project.', 'Failed'],
  ['tunnels', 'A tunnel went down', 'Looks every five minutes.', 'Down'],
  ['certificates', 'A certificate expires within 14 days', 'Looks once a day. Cloudflare replaces some certificates only a few days before their end. Of those, you hear if that did not work.', 'Expires soon'],
  ['nameservers', 'A domain no longer points to Cloudflare', 'Looks every half hour whether Cloudflare still finds its nameservers at the domain.', 'Points elsewhere'],
];

/** Few names, because an account can have hundreds of projects. */
const names = (all: string[]) => (all.length > 5 ? `${all.slice(0, 5).join(', ')} and ${all.length - 5} more` : all.join(', '));

export function BackgroundSettings() {
  const [state, setState] = useState<BackgroundState>();
  useEffect(() => {
    const off = bridge.background.onChange(setState);
    void bridge.background.state().then(setState);
    return off;
  }, []);
  if (!state) return null;
  const { installed, tray, autostart, notify, looks } = state;
  const set = (what: Parameters<typeof bridge.background.set>[0]) => (on: boolean) => void bridge.background.set(what, on).then(setState, (e: Error) => toast.error(e.message));
  return (
    <div className="background">
      <div className="setting">
        <div className="grow"><h3>Keep Slopflare in the tray when the window is closed</h3><p>It goes on beside the clock. To end it, right-click its icon and choose Quit.</p></div>
        <Switch label="Keep Slopflare in the tray when the window is closed" checked={tray} onChange={set('tray')} />
      </div>
      <div className="setting">
        <div className="grow"><h3>Start with Windows</h3><p>{!installed ? 'Only for a copy that was installed.' : tray || autostart ? 'Starts in the tray, without a window.' : 'Starts in the tray, so turn that on first.'}</p></div>
        <Switch label="Start with Windows" checked={autostart} disabled={!installed || (!tray && !autostart)} onChange={set('autostart')} />
      </div>
      <div className="background-about">
        <h3>Notifications</h3>
        <p>{installed
          ? <>While it runs, Slopflare asks Cloudflare from time to time and tells you what went wrong since the last look. What is wrong already is only listed below. It only watches the login in use.{!tray && ' It ends with the window, unless you keep Slopflare in the tray.'}</>
          : 'This copy was not installed, so Windows shows no notifications from it.'}</p>
      </div>
      {KINDS.map(([kind, label, how, wrong]) => (
        <div className="setting" key={kind}>
          <div className="grow"><h3>{label}</h3><p>{how}</p>{installed && notify[kind] && <Look look={looks[kind]} wrong={wrong} />}</div>
          <Switch label={label} checked={installed && notify[kind]} disabled={!installed} onChange={set(kind)} />
        </div>
      ))}
    </div>
  );
}

/** What is wrong already at the first look comes without a notification, so it stands here. */
function Look({ look, wrong }: { look?: WatchLook; wrong: string }) {
  if (!look) return <p className="look" role="status">Waiting for the first look.</p>;
  const { at, wrong: found, error, refused, some } = look;
  return (
    <div className="look" role="status">
      {some && !error && <p>Last look: {ago(at)}. {found.length ? <><b>{wrong}:</b> {names(found)}</> : 'Nothing is wrong.'}</p>}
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
export function useWantedPage(account: string | undefined, choose: (id: string) => void, clear: () => void) {
  const latest = useRef({ account, choose, clear });
  latest.current = { account, choose, clear };
  useEffect(() => {
    const look = async () => {
      const target = await bridge.background.wantedPage();
      if (!target) return;
      // The search and the settings hold nothing that could be lost.
      const other = document.querySelector('dialog[open]:not(.palette, [aria-label="Settings"])');
      if (other && !(await ask({ title: 'Open the page of the notification?', body: 'This closes the window that is open here, with what you entered.', action: 'Open page' }))) return;
      if (target.account !== latest.current.account && !(await mayLeave())) return;
      latest.current.clear();
      if (target.account !== latest.current.account) latest.current.choose(target.account);
      go(...target.page);
    };
    void look();
    return bridge.background.onWanted(() => void look());
  }, []);
}
