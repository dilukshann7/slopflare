import { ArrowUpRight, Images, Timer } from 'lucide-react';
import { useState, type ComponentType, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, get, useApi } from '../lib/api';
import { dash, num, percent } from '../lib/format';
import { useOrganization } from '../lib/organization';
import type { Row } from '../lib/resource';
import { Figures, Tile } from '../ui/figures';
import { Async, Badge, Button, Card, CopyButton, Empty, ErrorBox, SearchBox } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import { SignInLog } from './access-log';
import { AddApp } from './access-new-app';
import { AddPage, LoginLook } from './access-pages';
import { AddGroup, AddPolicy } from './access-parts';
import { Seats } from './access-people';
import { OpenBilling, ReceiptCell, UnpaidNote } from './billing-parts';
import { AddAlert, ALERT_COLUMNS, ConnectPager, SentList } from './alerts';
import { AddMonitor } from './balancing-monitor';
import { POOL_COLUMNS } from './balancing-parts';
import { AddPool } from './balancing-pool';
import { AddLogo, MatchWarning } from './brand';
import { AccountInsights } from './insights';
import { AddRegistry, ContainerUsage } from './containers';
import { FlowTraffic } from './flow';
import { GATEWAY_COLUMNS, GatewayModels, GatewayTotals } from './gateway-list';
import { HYPERDRIVE_COLUMNS, HyperdriveTotals } from './hyperdrive';
import { PictureList } from './images';
import { TunnelHealth } from './magic';
import { McpOverview, PORTAL_COLUMNS, SERVER_COLUMNS } from './mcp';
import { AddPortal, AddServer } from './mcp-new';
import { OpenPlatforms, PlatformsIntro } from './platforms';
import { DURABLE_COLUMNS, DurableTotals } from './durable-objects';
import { QUEUE_COLUMNS, QueueTotals } from './queues';
import { WORKFLOW_COLUMNS, WorkflowTotals } from './workflow-metrics';
import { RealtimeUsage } from './realtime';
import { MoveDomains } from './registration';
import { KitUsage } from './realtime-kit';
import { RedirectSwitches } from './redirects';
import { SecretsQuota } from './stores';
import { VideoList } from './stream';
import { AccountTokens } from './token-list';
import { DeviceTotals } from './device-page';
import { DefaultProfile } from './device-profile';
import { CertificateList } from './zt-certificates';
import { PolicyList } from './zt-policies';
import { RouteFinder } from './tunnel-networks';
import { TurnstileTotals, TURNSTILE_COLUMNS } from './turnstile';
import { VideoUploads } from './uploads';
import { VECTOR_COLUMNS, VectorMonth } from './vectorize';
import { OpenWebAnalytics, SITE_COLUMNS } from './web-analytics';
import { AddSite } from './web-site';
import './ai.css';

const def = (page: string, id = page) => SECTIONS[page].find((r) => r.id === id)!;
const money = (value: number, currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);

/** Opens a page of this account in the dashboard. */
function useDashboard() {
  const account = useAccount();
  return (path: string) => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/${path}`);
}

/** How much of an allowance is used. */
function Meter({ title, icon: Icon, value, limit, unit }: { title: string; icon: typeof Images; value: number; limit?: number; unit: string }) {
  return (
    <section className="card meter">
      <span className="row small muted"><span className="chip-icon"><Icon size={14} /></span> {title}</span>
      <div className="amount"><b>{value.toLocaleString('en-US', { maximumFractionDigits: 0 })}</b>{!!limit && <span className="delta">{percent(value, limit)}</span>}<span>{limit ? `of ${limit.toLocaleString('en-US')} ${unit}` : unit}</span></div>
      {!!limit && <div className={`bar-track ${value >= limit ? 'full' : ''}`}><i style={{ width: `${Math.min(100, (value / limit) * 100)}%` }} /></div>}
    </section>
  );
}

/* ---------- Media ---------- */

function ImagesUsage() {
  const account = useAccount();
  const query = useApi(['images-stats', account.id], () => get<{ count?: { current?: number; allowed?: number } }>(`/accounts/${account.id}/images/v1/stats`));
  return <Figures query={query} what="the number of stored pictures" needs={def('images').needs}>{({ count }) => count?.current === undefined ? null : <Meter title="Stored pictures" icon={Images} value={count.current} limit={count.allowed} unit="pictures" />}</Figures>;
}

function StreamUsage() {
  const account = useAccount();
  const query = useApi(['stream-usage', account.id], () => get<{ totalStorageMinutes?: number; totalStorageMinutesLimit?: number; videoCount?: number }>(`/accounts/${account.id}/stream/storage-usage`));
  return (
    <Figures query={query} what="the stored minutes" needs={def('stream', 'videos').needs}>
      {(u) => u.totalStorageMinutes === undefined ? null : (
        <div className="extra-pair">
          <Meter title="Stored video" icon={Timer} value={u.totalStorageMinutes} limit={u.totalStorageMinutesLimit} unit="minutes" />
          <Tile label="Videos" value={num(u.videoCount)} />
        </div>
      )}
    </Figures>
  );
}

/* ---------- Zero Trust ---------- */

/** Until Zero Trust is set up, every Access list answers with the same error. */
function ZeroTrustGate({ children }: { children: ReactNode }) {
  const { data, error, isPending } = useOrganization();
  const missing = data === null || (!!error && (error.status === 404 || /not[_ ]enabled/i.test(error.message)));
  // Parts of the page ask for the same. After a refusal that starts a new attempt, which must not take the page away again.
  const [open, setOpen] = useState(false);
  if (!isPending && !missing && !open) setOpen(true);
  if (isPending && !open) return <Async query={{ data: undefined, error: null, refetch: () => {} }} bare>{() => null}</Async>;
  if (!missing) return children;
  return (
    <Card>
      <Empty title="Zero Trust is not set up yet" action={<Button kind="primary" onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}><ArrowUpRight size={15} /> Set up in Cloudflare</Button>}>
        Access asks people to sign in before they reach your apps. Choose a team name and a plan in Cloudflare first, then come back here and refresh.
      </Empty>
    </Card>
  );
}

function TeamDomain() {
  const { data } = useOrganization();
  if (!data?.auth_domain) return null;
  return (
    <section className="card extra-line">
      <span className="muted">Your team domain</span>
      <span className="row" style={{ gap: 4 }}><span className="mono break">{data.auth_domain}</span><CopyButton text={data.auth_domain} label="Copy team domain" /></span>
      <span className="end"><button className="link go" onClick={() => bridge.openExternal(`https://${data.auth_domain}`)}>Open the app launcher</button></span>
    </section>
  );
}

/** Google and the others only send people back to an address that they know. */
function LoginAddress() {
  const { data } = useOrganization();
  if (!data?.auth_domain) return null;
  const address = `https://${data.auth_domain}/cdn-cgi/access/callback`;
  return (
    <section className="card extra-line">
      <span className="muted">Redirect address to enter at Google, Microsoft and the others</span>
      <span className="row" style={{ gap: 4 }}><span className="mono break">{address}</span><CopyButton text={address} label="Copy redirect address" /></span>
    </section>
  );
}

/* ---------- Security ---------- */

const Redirects = () => <RedirectSwitches lists={(useResource(def('firewall', 'lists')).query.data?.rows ?? []).filter((r) => r.kind === 'redirect')} />;

/* ---------- Account ---------- */

interface Offer {
  name: string;
  registrable: boolean;
  tier?: string;
  reason?: string;
  pricing?: { currency: string; registration_cost: string; renewal_cost: string };
}

const REASONS: Record<string, [status: string, label: string]> = {
  domain_unavailable: ['unknown', 'Taken'],
  domain_premium: ['premium', 'Premium name'],
  extension_not_supported_via_api: ['check', 'Check in Cloudflare'],
  extension_not_supported: ['unknown', 'Not sold by Cloudflare'],
  extension_disallows_registration: ['unknown', 'No longer sold'],
};

function DomainFinder() {
  const account = useAccount();
  const open = useDashboard();
  const base = `/accounts/${account.id}/registrar`;
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const query = useApi(['domain-search', account.id, term], async () => {
    const { domains } = await get<{ domains: Offer[] }>(`${base}/domain-search`, { q: term, limit: 19 });
    // The search uses stored data. Only the check asks the registries, for 20 names at most.
    const exact = /^[^\s.]+(\.[^\s.]+)+$/.test(term) ? [term.toLowerCase()] : [];
    const names = [...new Set([...exact, ...domains.map((d) => d.name)])];
    if (!names.length) return [];
    const checked = (await call<{ domains: Offer[] }>({ method: 'POST', path: `${base}/domain-check`, body: { domains: names } })).result!.domains;
    return names.flatMap((name) => checked.find((d) => d.name === name) ?? []);
  }, { enabled: term !== '', keep: true });
  const price = (offer: Offer, kind: 'registration_cost' | 'renewal_cost') => (offer.pricing ? money(Number(offer.pricing[kind]), offer.pricing.currency) : dash);
  return (
    <Card title="Find a domain">
      <div className="card-body stack" style={{ paddingBottom: term ? 8 : 20 }}>
        <form className="finder" onSubmit={(e) => { e.preventDefault(); setTerm(text.trim()); }}>
          <SearchBox value={text} onChange={setText} placeholder="A name or a few words" />
          <Button type="submit" kind="primary" busy={query.isFetching} disabled={!text.trim()}>Search</Button>
        </form>
      </div>
      {term && (query.error && !query.data ? <ErrorBox error={query.error} retry={() => query.refetch()} needs="Registrar Domains" /> : (
        <Async query={query} needs="Registrar Domains">
          {(offers) => !offers.length ? <Empty title={`Nothing found for “${term}”`}>Try another word.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Domain</th><th>Status</th><th className="num">First year</th><th className="num">Each year after</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {offers.map((o) => {
                    const [status, label] = o.registrable ? (o.tier === 'premium' ? REASONS.domain_premium : ['active', 'Available']) : REASONS[o.reason ?? ''] ?? ['unknown', 'Not available'];
                    const buyable = o.registrable || o.reason === 'domain_premium' || o.reason === 'extension_not_supported_via_api';
                    return (
                      <tr key={o.name}>
                        <td><div className="cell" title={o.name}>{o.name}</div></td>
                        <td><Badge status={status} label={label} /></td>
                        <td className="num">{price(o, 'registration_cost')}</td>
                        <td className="num">{price(o, 'renewal_cost')}</td>
                        <td className="end">{buyable && <button className="link go" onClick={() => open('registrar/register')}>Buy in Cloudflare</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      ))}
    </Card>
  );
}

function ManageDomains() {
  return <Button onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/registrar/domains')}><ArrowUpRight size={14} /> Manage in Cloudflare</Button>;
}

/* ---------- Where they belong ---------- */

export interface Extra {
  /** Buttons in the head of the list. */
  toolbar?: ComponentType;
  /** Takes the place of the list, for one that loads its rows in its own way. */
  list?: ComponentType;
  above?: ComponentType;
  below?: ComponentType;
  /** Numbers in the list that come from somewhere else, such as requests. */
  columns?: MoreColumn[];
}

/** What a product needs besides its list, by "page/resource". */
export const EXTRA: Record<string, Extra> = {
  'containers/containers': { above: ContainerUsage },
  'containers/registries': { toolbar: AddRegistry },
  'queues/queues': { above: QueueTotals, columns: QUEUE_COLUMNS },
  'workflows/workflows': { above: WorkflowTotals, columns: WORKFLOW_COLUMNS },
  'durable-objects/durable-objects': { above: DurableTotals, columns: DURABLE_COLUMNS },
  'platforms/platforms': { toolbar: OpenPlatforms, above: PlatformsIntro },
  'images/images': { list: PictureList, above: ImagesUsage },
  'stream/videos': { list: VideoList, above: () => <><VideoUploads /><StreamUsage /></> },
  'realtime/realtime': { above: RealtimeUsage },
  'realtime/turn': { above: RealtimeUsage },
  'realtime/kit': { above: KitUsage },
  'ai-gateway/ai-gateway': { above: GatewayTotals, below: GatewayModels, columns: GATEWAY_COLUMNS },
  'mcp/portals': { toolbar: AddPortal, above: McpOverview, columns: PORTAL_COLUMNS },
  'mcp/servers': { toolbar: AddServer, columns: SERVER_COLUMNS },
  'hyperdrive/hyperdrive': { above: HyperdriveTotals, columns: HYPERDRIVE_COLUMNS },
  'secrets/secrets': { above: SecretsQuota },
  'vectorize/vectorize': { above: VectorMonth, columns: VECTOR_COLUMNS },
  'access/apps': { toolbar: AddApp, above: TeamDomain },
  'access/policies': { toolbar: AddPolicy },
  'access/groups': { toolbar: AddGroup },
  'access/users': { above: Seats },
  'access/sign-ins': { list: () => <SignInLog /> },
  'access/login-methods': { above: LoginAddress, below: LoginLook },
  'access/block-pages': { toolbar: AddPage },
  'devices/devices': { above: DeviceTotals },
  'devices/profiles': { above: DefaultProfile },
  'gateway/rules': { list: PolicyList },
  'gateway/inspection': { list: CertificateList },
  'networks/routes': { above: RouteFinder },
  'firewall/lists': { below: Redirects },
  'load-balancing/pools': { toolbar: AddPool, columns: POOL_COLUMNS },
  'load-balancing/monitors': { toolbar: AddMonitor },
  'turnstile/turnstile': { above: TurnstileTotals, columns: TURNSTILE_COLUMNS },
  'insights/insights': { list: AccountInsights },
  'brand/logos': { toolbar: AddLogo },
  'network/flow': { above: FlowTraffic },
  'network/gre': { above: () => <TunnelHealth kind="gre" /> },
  'network/ipsec': { above: () => <TunnelHealth kind="ipsec" /> },
  'billing/subscriptions': { toolbar: OpenBilling },
  'billing/bills': { toolbar: OpenBilling, above: UnpaidNote, columns: [{ label: 'Receipt', cell: ReceiptCell }] },
  'tokens/tokens': { list: AccountTokens },
  'notifications/alerts': { toolbar: AddAlert, columns: ALERT_COLUMNS },
  'notifications/webhooks': { toolbar: ConnectPager },
  'notifications/history': { list: () => <SentList /> },
  'registrar/registrar': { toolbar: ManageDomains, below: () => <><DomainFinder /><MoveDomains /></> },
  'web-analytics/web-analytics': { toolbar: () => <><OpenWebAnalytics /><AddSite /></>, columns: SITE_COLUMNS },
};

/** The same above the list that belongs to one item, by "page/resource/list". */
export const CHILD_EXTRA: Record<string, ComponentType<{ parent: Row }>> = { 'brand/watched/domains': MatchWarning, 'brand/logos/pages': MatchWarning, 'secrets/secrets/secrets': SecretsQuota };

/** Pages that make sense only after something was set up in Cloudflare. */
export const GATES: Record<string, ComponentType<{ children: ReactNode }>> = { access: ZeroTrustGate, mcp: ZeroTrustGate };
