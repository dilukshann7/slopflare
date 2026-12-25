import { ArrowUpRight, Images, KeyRound, Radar, Timer } from 'lucide-react';
import { useState, type ComponentType, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, copy, enc, get, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import { useOrganization } from '../lib/organization';
import type { Row } from '../lib/resource';
import { BarList } from '../ui/chart';
import { Figures, Tile } from '../ui/figures';
import { Async, Badge, Button, Card, CopyButton, Empty, ErrorBox, Field, SearchBox } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import { AddPage, LoginLook, SigningKeys } from './access-pages';
import { AddLogo, MatchWarning } from './brand';
import { AddRegistry, ContainerUsage } from './containers';
import { GATEWAY_COLUMNS, GatewayModels, GatewayTotals } from './gateway-list';
import { HYPERDRIVE_COLUMNS, HyperdriveTotals } from './hyperdrive';
import { PictureList } from './images';
import { TunnelHealth } from './magic';
import { OpenPlatforms, PlatformsIntro } from './platforms';
import { DURABLE_COLUMNS, DurableTotals } from './durable-objects';
import { QUEUE_COLUMNS, QueueTotals } from './queues';
import { WORKFLOW_COLUMNS, WorkflowTotals } from './workflow-metrics';
import { RealtimeUsage } from './realtime';
import { KitUsage } from './realtime-kit';
import { RedirectSwitches } from './redirects';
import { SiteFigures, siteName } from './site-figures';
import { SecretsQuota } from './stores';
import { VideoList } from './stream';
import { VideoUploads } from './uploads';
import { VECTOR_COLUMNS, VectorMonth } from './vectorize';
import './ai.css';

const def = (page: string, id = page) => SECTIONS[page].find((r) => r.id === id)!;
const money = (value: number, currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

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
const RedirectsOfList = ({ parent }: { parent: Row }) => (parent.kind === 'redirect' ? <RedirectSwitches lists={[parent]} /> : null);

/** Code to paste into a page, for one of the items in a list. */
function CodeCard({ title, about, pick, options, value, onChange, code, children }: { title: string; about: string; pick: string; options: [string, string][]; value: string; onChange: (value: string) => void; code: string; children?: ReactNode }) {
  return (
    <Card title={title} pad>
      <div className="stack">
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <div className="grow" style={{ minWidth: 220, maxWidth: 360 }}><Field label={pick}><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field></div>
          {children}
        </div>
        <div className="stack tight">
          <p className="muted small">{about}</p>
          <div className="ai-code"><header><span>HTML</span><CopyButton text={code} label="Copy code" /></header><pre style={{ whiteSpace: 'pre-wrap' }}>{code}</pre></div>
        </div>
      </div>
    </Card>
  );
}

function TurnstileCode() {
  const account = useAccount();
  const rows = useResource(def('turnstile')).query.data?.rows ?? [];
  const [picked, setPicked] = useState('');
  const widget = rows.find((r) => r.sitekey === picked) ?? rows[0];
  // Goes straight to the clipboard: the secret is neither shown nor kept.
  const secret = useAction(async () => {
    const { secret } = await get<{ secret?: string }>(`/accounts/${account.id}/challenges/widgets/${enc(widget.sitekey)}`);
    if (!secret) throw new Error('Cloudflare did not return the secret key.');
    await copy(secret, 'Secret key copied', true);
  }, { needs: def('turnstile').needs });
  if (!widget) return null;
  return (
    <CodeCard title="Add a widget to your site" pick="Widget" options={rows.map((r) => [r.sitekey, r.name])} value={widget.sitekey} onChange={setPicked}
      about="Put this inside the form that you want to protect. Your server then checks the answer with the secret key."
      code={`<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>\n<div class="cf-turnstile" data-sitekey="${widget.sitekey}"></div>`}>
      <Button busy={secret.isPending} onClick={() => secret.mutate()}>{!secret.isPending && <KeyRound size={14} />} Copy secret key</Button>
    </CodeCard>
  );
}

interface Scans {
  scans: { scan_id: string; started_at: string; status: string }[];
  quota: { used: number; available: number };
}

const useScans = () => {
  const account = useAccount();
  const path = `/accounts/${account.id}/security-center/insights/scans`;
  return { path, key: ['insight-scans', account.id], query: useApi(['insight-scans', account.id], () => get<Scans>(path)) };
};

function ScanButton() {
  const { path, key, query } = useScans();
  const start = useAction(() => call({ method: 'POST', path, body: {} }), { success: 'Scan started', refresh: [key], needs: def('insights').needs });
  if (!query.data) return null;
  const { scans, quota } = query.data;
  const running = scans.some((s) => s.status === 'in_progress');
  return <Button busy={start.isPending} disabled={running || quota.available < 1} title={quota.available < 1 ? 'Cloudflare allows no more scans for now. Try again tomorrow.' : `${plural(quota.available, 'scan')} left in 24 hours`} onClick={() => start.mutate()}>{!start.isPending && <Radar size={14} />} {running ? 'Scan is running' : 'Scan now'}</Button>;
}

const SEVERITIES = ['critical', 'moderate', 'low'];

function InsightSummary() {
  const account = useAccount();
  const list = useResource(def('insights')).query;
  const { data } = useScans().query;
  // Refreshed with the list, so that a dismissed insight is no longer counted.
  const query = useApi(['insight-severity', account.id, list.dataUpdatedAt], () => get<{ count: number; value: string }[]>(`/accounts/${account.id}/security-center/insights/severity`, { dismissed: false }), { keep: true, enabled: list.isFetched });
  const last = data?.scans.map((s) => s.started_at).sort().at(-1);
  return (
    <Figures query={query} what="the summary" needs={def('insights').needs}>
      {(counts) => (
        <div className="stack tight">
          <div className="tiles">
            {SEVERITIES.map((s) => <Tile key={s} label={<Badge status={s} />} value={num(counts.find((c) => c.value.toLowerCase() === s)?.count ?? 0)} />)}
          </div>
          {last && <p className="ai-quiet" title={dateTime(last)}>The last manual scan was {ago(last)}.</p>}
        </div>
      )}
    </Figures>
  );
}

/* ---------- Account ---------- */

function OpenBilling() {
  const open = useDashboard();
  return <Button onClick={() => open('billing')}><ArrowUpRight size={14} /> Open billing in Cloudflare</Button>;
}

function UsageTotal() {
  const rows = useResource(def('billing', 'usage')).query.data?.rows ?? [];
  if (!rows.length) return null;
  const currencies = new Map<string, number>();
  const services = new Map<string, number>();
  for (const r of rows) {
    const currency = r.BillingCurrency ?? 'USD';
    currencies.set(currency, (currencies.get(currency) ?? 0) + (Number(r.BilledCost) || 0));
    if (r.BilledCost > 0) services.set(r.ServiceName, (services.get(r.ServiceName) ?? 0) + r.BilledCost);
  }
  const since = rows.map((r) => r.BillingPeriodStart).filter(Boolean).sort()[0];
  const [[currency]] = currencies;
  return (
    <div className="extra-pair">
      {currencies.size === 1 && <BarList title="Charges by service" items={[...services].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 6)} format={(n) => money(n, currency)} empty="Nothing was charged so far." />}
      <Tile label="Usage charges so far" value={[...currencies].map(([c, sum]) => money(sum, c)).join(' + ')} note={`${since ? `Since ${new Date(since).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}. ` : ''}This is the sum of the charges below. Subscriptions and taxes are not part of it, and the invoice may differ.`} />
    </div>
  );
}

function OwnTokens() {
  return (
    <section className="card extra-line">
      <span className="muted">These tokens belong to the account. Tokens that you made for yourself are listed in your Cloudflare profile.</span>
      <span className="end"><button className="link go" onClick={() => bridge.openExternal('https://dash.cloudflare.com/profile/api-tokens')}>Open your own tokens</button></span>
    </section>
  );
}

function CreateToken() {
  const open = useDashboard();
  return <Button onClick={() => open('settings/api-tokens')}><ArrowUpRight size={14} /> Create in Cloudflare</Button>;
}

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

function OpenWebAnalytics() {
  const open = useDashboard();
  return <Button onClick={() => open('web-analytics')}><ArrowUpRight size={14} /> Open in Cloudflare</Button>;
}

function BeaconCode() {
  // Cloudflare adds the code itself to sites that are installed automatically.
  const rows = useResource(def('web-analytics')).query.data?.rows.filter((r) => !r.auto_install && r.snippet) ?? [];
  const [picked, setPicked] = useState('');
  const site = rows.find((r) => r.site_tag === picked) ?? rows[0];
  if (!site) return null;
  return <CodeCard title="Add the code to your site" pick="Site" options={rows.map((r) => [r.site_tag, siteName(r)])} value={site.site_tag} onChange={setPicked} about="Put this before the closing body tag of every page. Sites that Cloudflare adds the code to automatically do not need it." code={site.snippet} />;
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
  'hyperdrive/hyperdrive': { above: HyperdriveTotals, columns: HYPERDRIVE_COLUMNS },
  'secrets/secrets': { above: SecretsQuota },
  'vectorize/vectorize': { above: VectorMonth, columns: VECTOR_COLUMNS },
  'access/apps': { above: TeamDomain, below: SigningKeys },
  'access/login-methods': { above: LoginAddress, below: LoginLook },
  'access/block-pages': { toolbar: AddPage },
  'firewall/lists': { below: Redirects },
  'turnstile/turnstile': { below: TurnstileCode },
  'insights/insights': { toolbar: ScanButton, above: InsightSummary },
  'brand/logos': { toolbar: AddLogo },
  'network/gre': { above: () => <TunnelHealth kind="gre" /> },
  'network/ipsec': { above: () => <TunnelHealth kind="ipsec" /> },
  'billing/subscriptions': { toolbar: OpenBilling },
  'billing/usage': { toolbar: OpenBilling, above: UsageTotal },
  'billing/bills': { toolbar: OpenBilling },
  'tokens/tokens': { toolbar: CreateToken, above: OwnTokens },
  'registrar/registrar': { toolbar: ManageDomains, above: DomainFinder },
  'web-analytics/web-analytics': { toolbar: OpenWebAnalytics, above: SiteFigures, below: BeaconCode },
};

/** The same above the list that belongs to one item, by "page/resource/list". */
export const CHILD_EXTRA: Record<string, ComponentType<{ parent: Row }>> = { 'firewall/lists/items': RedirectsOfList, 'brand/watched/domains': MatchWarning, 'brand/logos/pages': MatchWarning, 'secrets/secrets/secrets': SecretsQuota };

/** Pages that make sense only after something was set up in Cloudflare. */
export const GATES: Record<string, ComponentType<{ children: ReactNode }>> = { access: ZeroTrustGate };
