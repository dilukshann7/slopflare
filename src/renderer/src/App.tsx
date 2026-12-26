import { useQueryClient } from '@tanstack/react-query';
import { Info, RefreshCw, Search } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { AuthStatus } from '../../shared/types';
import { SECTIONS } from './data/resources';
import { AccountContext, AccountsContext, loadAccounts } from './lib/account';
import { bridge, refreshAll, useApi } from './lib/api';
import { nameFrom, openLogins, rememberFor } from './lib/logins';
import { viewOf } from './lib/motion';
import { go, useRoute, useScrollPlace } from './lib/route';
import type { Account } from './lib/types';
import { groupOf, NAV } from './nav';
import { Agents } from './pages/agents';
import { WorkersAi } from './pages/ai-home';
import { AuditLog } from './pages/audit';
import { BrowserRun } from './pages/browser-run';
import { Connect } from './pages/connect';
import { D1 } from './pages/d1';
import { DeviceTests } from './pages/device-tests';
import { DataLossPrevention } from './pages/dlp';
import { Domains } from './pages/domains';
import { EmailSending } from './pages/email';
import { Explorer } from './pages/explorer';
import { FineTunes } from './pages/fine-tunes';
import { Home } from './pages/home';
import { KV } from './pages/kv';
import { LoginMenu } from './pages/login-menu';
import { Logpush } from './pages/logpush';
import { Lookup } from './pages/lookup';
import { AccountSettings } from './pages/account-settings';
import { EmailSecurity } from './pages/email-security';
import { Members } from './pages/members';
import { Observability } from './pages/observability';
import { Mesh } from './pages/mesh';
import { Migration } from './pages/migration';
import { Palette } from './pages/palette';
import { PagesProjects } from './pages/pages';
import { Pipelines } from './pages/pipelines';
import { PlatformPage } from './pages/platforms';
import { R2 } from './pages/r2';
import { Section } from './pages/section';
import { Spending } from './pages/spending';
import { ToMarkdown } from './pages/to-markdown';
import { OwnTokenPage } from './pages/token-page';
import { Trace } from './pages/trace';
import { Tunnels } from './pages/tunnels';
import { Workers } from './pages/workers';
import { UrlScanner } from './pages/url-scanner';
import { ZeroTrust } from './pages/zero-trust';
import { ZonePage } from './pages/zone';
import { Boundary } from './ui/boundary';
import { HeroArt } from './ui/hero';
import { Button, Empty, ErrorBox, HeroSlot, IconButton } from './ui/kit';
import { Logo } from './ui/logo';
import { SubNav } from './ui/subnav';
import { Bell, useWantedPage } from './ui/background';
import { QuickAccess } from './ui/quick';
import { closeSettings, SettingsButton } from './ui/settings';

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [failed, setFailed] = useState<Error>();
  const start = () => {
    setFailed(undefined);
    bridge.auth.status().then((status) => {
      // Which logins there are is not known while their file cannot be read.
      if (!status.unreadable) rememberFor(status.login, status.logins.map((l) => l.id));
      setAuth(status);
    }).catch(setFailed);
  };
  useEffect(start, []);
  if (failed) return <div className="page"><div className="card"><Empty title="Slopflare could not start" action={<Button onClick={start}>Try again</Button>}>{failed.message}</Empty></div></div>;
  if (!auth) return null;
  if (!auth.connected) return <Connect auth={auth} onChange={setAuth} />;
  return <Shell auth={auth} onAuth={setAuth} />;
}

/** Turns until everything that somebody asked to refresh is new. What the app loads by itself is not worth a look. */
function Refresh({ turning, onClick }: { turning: boolean; onClick: () => void }) {
  return <IconButton label="Refresh (F5)" onClick={onClick}><RefreshCw size={15} className={turning ? 'spin' : undefined} /></IconButton>;
}

function Shell({ auth, onAuth }: { auth: AuthStatus; onAuth: (status: AuthStatus) => void }) {
  const client = useQueryClient();
  const accounts = useApi(['accounts'], loadAccounts);
  /** The account in use. It stays when a refresh does not list it any more, because the next one would open under the same page. */
  const [used, setUsed] = useState<Account>();
  const [palette, setPalette] = useState(false);
  /** The menu with the logins is drawn anew to close the windows that it has opened. */
  const [menus, setMenus] = useState(0);
  /** The same for the page. */
  const [resets, setResets] = useState(0);
  /** Where the focus was before the search opened. */
  const opener = useRef<{ element: Element | null; hash: string }>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const route = useRoute(), [page, ...rest] = route;
  const listed = (id: string | null) => accounts.data?.find((a) => a.id === id);
  const account = used ? (listed(used.id) ?? used) : (listed(localStorage.getItem('account')) ?? accounts.data?.[0]);
  // An item opened from far down a list would otherwise start there, because both share one scrolling area.
  useScrollPlace([account?.id, ...route].join('/'));
  const choices = accounts.data && account && !listed(account.id) ? [account, ...accounts.data] : (accounts.data ?? []);
  useEffect(() => {
    if (!used && account) setUsed(account);
  }, [used, account]);
  const choose = (id: string) => {
    localStorage.setItem('account', id);
    setUsed(listed(id));
  };
  useWantedPage(account?.id, choose, (page) => {
    closeSettings();
    setPalette(false);
    setMenus((n) => n + 1);
    if (page) setResets((n) => n + 1);
  });

  const [turning, setTurning] = useState(0);
  const refresh = () => {
    setTurning((n) => n + 1);
    // A short turn would look like a mistake.
    void Promise.allSettled([refreshAll(client), new Promise((done) => setTimeout(done, 600))]).then(() => setTurning((n) => n - 1));
  };

  const openPalette = () => {
    opener.current = { element: document.activeElement, hash: location.hash };
    setPalette(true);
  };
  useEffect(() => {
    if (palette || !opener.current) return;
    const { element, hash } = opener.current;
    opener.current = null;
    if (hash === location.hash && element instanceof HTMLElement && element.isConnected) element.focus();
  }, [palette]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // Another dialog may hold unsaved input.
        if (!document.querySelector('dialog[open]')) openPalette();
      }
      if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        refresh();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);

  const unnamed = auth.logins.some((l) => l.id === auth.login && !l.name);
  const suggestion = nameFrom(accounts.data ?? []);
  useEffect(() => {
    if (unnamed && suggestion) void bridge.auth.suggestName(suggestion).then(onAuth, () => {});
  }, [unnamed, suggestion]);

  const group = groupOf(page);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <div className="shell">
      <header className="hero" data-tone={group.tone}>
        <HeroArt tone={group.tone} />
        <div className="hero-bar">
          <div className="brand"><Logo size={18} /> <b>Slopflare</b> <span>{today}</span></div>
          <span className="grow" />
          {choices.length > 1 && (
            <select
              aria-label="Account"
              value={account?.id}
              onChange={(e) => {
                choose(e.target.value);
                go('home');
              }}
            >
              {choices.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )}
          <SettingsButton />
          {account && <Bell />}
          {account && <QuickAccess account={account.id} route={route} />}
          <Refresh turning={turning > 0} onClick={refresh} />
          <LoginMenu key={menus} auth={auth} onChange={onAuth} />
        </div>
        <div className="hero-slot" ref={setSlot} />
        <div className="hero-foot">
          <nav className="hero-tabs" aria-label="Areas">
            {NAV.map((g) => (
              <button key={g.id} className="hero-tab" aria-current={g === group ? 'page' : undefined} onClick={() => go(g.items[0].id)}>{g.label}</button>
            ))}
          </nav>
          <button className="search-btn" title="Go to a domain, product or setting (Ctrl K)" onClick={openPalette}>
            Search <Search size={15} /> <kbd>Ctrl K</kbd>
          </button>
        </div>
      </header>

      <SubNav page={page} />
      <HeroSlot.Provider value={slot}>
        <main className="main">
          {accounts.error && !accounts.data ? (
            <div className="page"><ErrorBox error={accounts.error} retry={() => accounts.refetch()} bare /></div>
          ) : accounts.data && !account ? (
            <div className="page">
              <div className="card">
                <Empty title="This token cannot see any account or domain" action={<Button onClick={() => openLogins('renew')}>Use another token</Button>}>
                  Give it at least the Account Settings read or Zone read permission in Cloudflare.
                </Empty>
              </div>
            </div>
          ) : account ? (
            <AccountsContext.Provider value={{ accounts: accounts.data ?? [], choose }}>
              <AccountContext.Provider value={account}>
                {accounts.data && !listed(account.id) && <div className="page account-gone"><div className="note-box" role="status"><Info size={16} /><div>Your API token no longer lists the account {account.name}. It may have lost access to it. {accounts.data.length > 0 && 'You can choose another account at the top.'}</div></div></div>}
                <Boundary route={[account.id, page, ...rest].join('/')} onCrash={() => setPalette(false)} onReset={() => client.removeQueries({ type: 'inactive' })}>
                  <Fragment key={`${resets}/${account.id}/${viewOf(route)}`}><Content page={page} rest={rest} /></Fragment>
                  {palette && <Palette onClose={() => setPalette(false)} />}
                </Boundary>
              </AccountContext.Provider>
            </AccountsContext.Provider>
          ) : null}
        </main>
      </HeroSlot.Provider>
    </div>
  );
}

function Content({ page, rest }: { page: string; rest: string[] }) {
  const [id, tab, sub, more] = rest;
  if (page === 'platforms' && tab) return <PlatformPage namespace={tab} worker={sub} tab={more} />;
  if (page === 'email') return <EmailSending part={id} id={tab} />;
  if (page === 'device-tests') return <DeviceTests tab={id} id={tab} />;
  if (page === 'dlp') return <DataLossPrevention tab={id} id={tab} />;
  if (page === 'pipelines') return <Pipelines part={id} id={tab} />;
  if (page === 'logpush') return <Logpush id={id === 'logpush' ? tab : undefined} tab={sub} />;
  if (page === 'billing' && id === 'spending') return <Spending id={tab} />;
  if (page === 'tokens' && id === 'own' && tab) return <OwnTokenPage key={tab} id={tab} />;
  if (page === 'members') return <Members tab={id} id={tab} />;
  if (page === 'email-security') return <EmailSecurity tab={id} />;
  if (SECTIONS[page]) return <Section page={page} tab={id} child={tab} sub={sub} more={more} />;
  switch (page) {
    case 'zones':
      return id ? <ZonePage zoneId={id} tab={tab} sub={sub} /> : <Domains />;
    case 'workers':
      return <Workers name={id} tab={tab} />;
    case 'pages':
      return <PagesProjects name={id} tab={tab} />;
    case 'observability':
      return <Observability tab={id} id={tab} />;
    case 'r2':
      return <R2 bucket={id} jurisdiction={tab} />;
    case 'kv':
      return <KV namespaceId={id} />;
    case 'd1':
      return <D1 databaseId={id} />;
    case 'browser-run':
      return <BrowserRun tab={id} id={tab} />;
    case 'ai':
      return <WorkersAi />;
    case 'agents':
      return <Agents tab={id} id={tab} sub={sub} />;
    case 'fine-tunes':
      return <FineTunes id={id} />;
    case 'to-markdown':
      return <ToMarkdown />;
    case 'zero-trust':
      return <ZeroTrust />;
    case 'tunnels':
      return <Tunnels id={id} tab={tab} />;
    case 'mesh':
      return <Mesh id={id} tab={tab} />;
    case 'migration':
      return <Migration id={id} />;
    case 'account':
      return <AccountSettings tab={id} />;
    case 'audit':
      return <AuditLog tab={id} />;
    case 'trace':
      return <Trace />;
    case 'url-scanner':
      return <UrlScanner id={id} />;
    case 'lookup':
      return <Lookup item={id} />;
    case 'api':
      return <Explorer />;
    default:
      return <Home />;
  }
}
