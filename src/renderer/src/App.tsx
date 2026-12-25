import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Info, LogOut, RefreshCw, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AuthStatus } from '../../shared/types';
import { SECTIONS } from './data/resources';
import { AccountContext, AccountsContext, loadAccounts } from './lib/account';
import { bridge, useApi } from './lib/api';
import { go, useRoute } from './lib/route';
import type { Account } from './lib/types';
import { groupOf, NAV } from './nav';
import { AiPlayground } from './pages/ai';
import { AuditLog } from './pages/audit';
import { Connect } from './pages/connect';
import { ContainerPage } from './pages/containers';
import { D1 } from './pages/d1';
import { DeviceTests } from './pages/device-tests';
import { DataLossPrevention } from './pages/dlp';
import { Domains } from './pages/domains';
import { EmailSending } from './pages/email';
import { Explorer } from './pages/explorer';
import { Home } from './pages/home';
import { KV } from './pages/kv';
import { Logpush } from './pages/logpush';
import { Migration } from './pages/migration';
import { Palette } from './pages/palette';
import { PagesProjects } from './pages/pages';
import { Pipelines } from './pages/pipelines';
import { PlatformPage } from './pages/platforms';
import { R2 } from './pages/r2';
import { Section } from './pages/section';
import { Spending } from './pages/spending';
import { Trace } from './pages/trace';
import { Tunnels } from './pages/tunnels';
import { Workers } from './pages/workers';
import { WorkflowPage } from './pages/workflows';
import { uploadsNote } from './pages/uploads';
import { UrlScanner } from './pages/url-scanner';
import { ZonePage } from './pages/zone';
import { Boundary } from './ui/boundary';
import { HeroArt } from './ui/hero';
import { ask, Button, Empty, ErrorBox, HeroSlot, IconButton } from './ui/kit';
import { Logo } from './ui/logo';
import { About } from './ui/updates';

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [failed, setFailed] = useState<Error>();
  const start = () => {
    setFailed(undefined);
    bridge.auth.status().then(setAuth, setFailed);
  };
  useEffect(start, []);
  if (failed) return <div className="page"><div className="card"><Empty title="Slopflare could not start" action={<Button onClick={start}>Try again</Button>}>{failed.message}</Empty></div></div>;
  if (!auth) return null;
  if (!auth.connected) return <Connect onConnected={setAuth} notice={auth.warning} />;
  return <Shell auth={auth} onDisconnected={setAuth} />;
}

/** Turns while anything is loading, so that a refresh is visible also when it brings nothing new. */
function Refresh() {
  const client = useQueryClient();
  const busy = useIsFetching() > 0;
  return <IconButton label="Refresh (F5)" onClick={() => client.invalidateQueries()}><RefreshCw size={15} className={busy ? 'spin' : undefined} /></IconButton>;
}

function Shell({ auth, onDisconnected }: { auth: AuthStatus; onDisconnected: (status: AuthStatus) => void }) {
  const client = useQueryClient();
  const accounts = useApi(['accounts'], loadAccounts);
  /** The account in use. It stays when a refresh does not list it any more, because the next one would open under the same page. */
  const [used, setUsed] = useState<Account>();
  const [palette, setPalette] = useState(false);
  /** Where the focus was before the search opened. */
  const opener = useRef<{ element: Element | null; hash: string }>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [page, ...rest] = useRoute();
  const where = [page, ...rest].join('/');
  // An item opened from far down a list would otherwise start there, because both share one scrolling area.
  useLayoutEffect(() => { document.querySelector('.main')?.scrollTo(0, 0); }, [where]);
  const listed = (id: string | null) => accounts.data?.find((a) => a.id === id);
  const account = used ? (listed(used.id) ?? used) : (listed(localStorage.getItem('account')) ?? accounts.data?.[0]);
  const choices = accounts.data && account && !listed(account.id) ? [account, ...accounts.data] : (accounts.data ?? []);
  useEffect(() => {
    if (!used && account) setUsed(account);
  }, [used, account]);
  const choose = (id: string) => {
    localStorage.setItem('account', id);
    setUsed(listed(id));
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
        void client.invalidateQueries();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);

  const disconnect = async () => {
    const yes = await ask({
      title: 'Disconnect from Cloudflare?',
      body: `This removes the saved API token from this computer. The token itself stays valid until you delete it in Cloudflare. ${uploadsNote()}`.trim(),
      action: 'Disconnect',
    });
    if (!yes) return;
    const status = await bridge.auth.disconnect();
    client.clear();
    for (const key of Object.keys(localStorage)) if (key === 'account' || key.startsWith('recent:')) localStorage.removeItem(key);
    go('home');
    onDisconnected(status);
  };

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
          <About />
          <Refresh />
          <IconButton
            label={`Disconnect. ${auth.persisted ? `The token ending ${auth.hint} is stored encrypted for your Windows user.` : `The token ending ${auth.hint} could not be saved on this computer, so it is forgotten when you close the app.`}`}
            onClick={disconnect}
          >
            <LogOut size={15} />
          </IconButton>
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

      <HeroSlot.Provider value={slot}>
        <main className="main" key={`${account?.id}/${page}/${rest[0] ?? ''}`}>
          {accounts.error && !accounts.data ? (
            <div className="page"><ErrorBox error={accounts.error} retry={() => accounts.refetch()} bare /></div>
          ) : accounts.data && !account ? (
            <div className="page">
              <div className="card">
                <Empty title="This token cannot see any account or domain" action={<Button onClick={disconnect}>Use another token</Button>}>
                  Give it at least the Account Settings read or Zone read permission in Cloudflare.
                </Empty>
              </div>
            </div>
          ) : account ? (
            <AccountsContext.Provider value={{ accounts: accounts.data ?? [], choose }}>
              <AccountContext.Provider value={account}>
                {accounts.data && !listed(account.id) && <div className="page account-gone"><div className="note-box" role="status"><Info size={16} /><div>Your API token no longer lists the account {account.name}. It may have lost access to it. {accounts.data.length > 0 && 'You can choose another account at the top.'}</div></div></div>}
                <Boundary route={[account.id, page, ...rest].join('/')} onCrash={() => setPalette(false)} onReset={() => client.removeQueries({ type: 'inactive' })}>
                  <Content page={page} rest={rest} />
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
  const [id, tab, sub] = rest;
  if (page === 'workflows' && tab) return <WorkflowPage name={tab} run={sub} />;
  if (page === 'platforms' && tab) return <PlatformPage namespace={tab} worker={sub} />;
  if (page === 'containers' && id === 'containers' && tab) return <ContainerPage id={tab} />;
  if (page === 'email') return <EmailSending part={id} id={tab} />;
  if (page === 'device-tests') return <DeviceTests tab={id} id={tab} />;
  if (page === 'dlp') return <DataLossPrevention tab={id} id={tab} />;
  if (page === 'pipelines') return <Pipelines part={id} id={tab} />;
  if (page === 'logpush') return <Logpush id={id === 'logpush' ? tab : undefined} />;
  if (page === 'billing' && id === 'spending') return <Spending id={tab} />;
  if (SECTIONS[page]) return <Section page={page} tab={id} child={tab} />;
  switch (page) {
    case 'zones':
      return id ? <ZonePage zoneId={id} tab={tab} sub={sub} /> : <Domains />;
    case 'workers':
      return <Workers name={id} tab={tab} />;
    case 'pages':
      return <PagesProjects name={id} tab={tab} />;
    case 'r2':
      return <R2 bucket={id} jurisdiction={tab} />;
    case 'kv':
      return <KV namespaceId={id} />;
    case 'd1':
      return <D1 databaseId={id} />;
    case 'ai':
      return <AiPlayground />;
    case 'tunnels':
      return <Tunnels id={id} />;
    case 'migration':
      return <Migration id={id} />;
    case 'audit':
      return <AuditLog />;
    case 'trace':
      return <Trace />;
    case 'url-scanner':
      return <UrlScanner id={id} />;
    case 'api':
      return <Explorer />;
    default:
      return <Home />;
  }
}
