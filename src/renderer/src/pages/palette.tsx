import { CornerDownLeft, Search, Settings, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PHASES } from '../data/phases';
import { SECTIONS, ZONE } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { call, get, getAll, useApi } from '../lib/api';
import { openLogins } from '../lib/logins';
import { aboutPin, usePins, type Pin } from '../lib/pins';
import { go } from '../lib/route';
import type { Resource } from '../lib/resource';
import { recent, remember, search, type Domain, type Entry, type Place } from '../lib/search';
import type { Bucket, D1Database, KvNamespace, PagesProject, Tunnel, WorkerScript } from '../lib/types';
import { openPin } from '../lib/wanted';
import { itemOf, NAV } from '../nav';
import { openSettings, SETTINGS } from '../ui/settings';
import './entry.css';

/** What people call these products besides their name. */
const WORDS: Record<string, string> = {
  home: 'dashboard start pin pinned favorites favourites', zones: 'websites sites add a domain', workers: 'scripts functions serverless code live logs tail cron triggers versions gradual rollout deployment canary split traffic rollback preview compatibility date flags limits cpu time placement region routes custom domain dotenv env file secrets variables bindings durable objects rate limit build settings repository github gitlab deploy hooks previews of branches sign-in access protect daily limit free requests', observability: 'logs events errors exceptions issues stack trace tracing traces spans waterfall search query telemetry monitoring debug slow recording sampling usage ingestion sentry opentelemetry otel otlp export destinations honeycomb grafana axiom', pages: 'static sites deployments upload a folder website clean up delete old previews functions metrics live logs tail branch control production branch watch paths skipped build pull request comments compatibility date flags smart placement cpu limit fail open closed build image web analytics sign-in access protect previews', queues: 'messages consumers producers event subscriptions backlog waiting lag delay retries dead letter purge metrics retention', workflows: 'runs steps durable jobs instances diagram graph versions retention stop delete many metrics', 'durable-objects': 'sqlite storage data tables sql query namespace class websockets alarms duration export metrics', containers: 'docker images registry instances logs metrics cpu memory disk network rollout', email: 'mail send test email bounces spam complaints reputation limits message id smtp transactional', platforms: 'workers for platforms dispatch namespaces customers tenants', 'worker-domains': 'worker hostname',
  r2: 'object storage files s3 upload download folder large big multipart unfinished data catalog iceberg basin duckdb spark metrics bandwidth class a b sippy on demand event notifications s3 address rclone storage class local uploads', kv: 'key value namespaces export import json backup file metrics reads writes', d1: 'sql sqlite export import dump backup file time travel restore metrics slow queries index recommendations rows edit create table', hyperdrive: 'postgres mysql database pool metrics cache restart tls port password', secrets: 'keys passwords duplicate copy quota', pipelines: 'events streams sinks ingest sql iceberg parquet data catalog metrics dropped errors', migration: 'super slurper migrate copy move to r2 import bucket amazon s3 google cloud storage gcs', ai: 'models playground llm text image picture speech code sample', vectorize: 'vector embeddings index semantic similar metadata filter namespace dimensions', 'ai-search': 'autorag rag knowledge base documents instance question answer upload file indexing job sync chunk crawler public endpoint mcp namespaces',
  images: 'pictures photos imagedelivery resize upload', stream: 'upload video live player embed captions', realtime: 'calls webrtc turn sfu', tunnels: 'cloudflared', mesh: 'warp connector private network server site to site linux', 'email-security': 'area 1 phishing spam quarantine malicious messages release investigate mail inbox', access: 'zero trust sso sign in login application policy', gateway: 'dns filter', networks: 'routes ip', devices: 'warp posture checks intune crowdstrike', 'device-tests': 'dex digital experience monitoring synthetic traceroute warp connected status', dlp: 'dlp sensitive data leak credit card detection entries datasets regex pattern ocr',
  'ai-gateway': 'llm proxy openai anthropic gemini gpt claude prompts answers logs requests tokens cost spend usage users insights analytics cache rate limit retries opentelemetry otel zero data retention byok connect firewall guardrails unsafe content moderation prompt injection jailbreak dlp sensitive data loss prevention provider keys stored secrets rotate routing dynamic routes versions fallback model alias ab test split domains custom hostname policies who may use spend limit block models',
  turnstile: 'captcha', firewall: 'block ip address country asn waf', members: 'users people team invite roles rights permissions access', audit: 'history logs changes', trace: 'rules simulator request debug why blocked test', 'url-scanner': 'scan phishing malware suspicious link check investigate', lookup: 'whois ip address asn as number registrar owner expiry passive dns category reputation threat intelligence investigate intel popularity',
  'browser-run': 'browser rendering screenshot picture pdf markdown html links headless puppeteer playwright sessions', 'fine-tunes': 'finetune fine tuning lora adapter train own', 'to-markdown': 'convert pdf word excel documents pictures text extract tomarkdown', notifications: 'alerts', tokens: 'keys permissions', billing: 'invoices plan subscription usage cost', registrar: 'domain registration renewal', network: 'magic transit wan gre ipsec tunnels static routes sites byoip bgp own ip addresses', brand: 'phishing typosquatting lookalike fake copies of domains logo trademark', 'web-analytics': 'rum visitors', logpush: 'logs export send s3 datadog splunk siem jobs', api: 'endpoints requests',
};

/** Adds the plural or singular that is not a part of the other: people search for "access policy", and the page says "Policies". */
const forms = (...texts: (string | undefined)[]) => {
  const words = texts.join(' ').toLowerCase().split(/\s+/).filter((w) => /^[a-z]{3,}$/.test(w));
  return [...texts, ...new Set(words.flatMap((w) => (/ies$/.test(w) ? `${w.slice(0, -3)}y` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /s$/.test(w) ? [] : `${w}s`)))].filter(Boolean).join(' ');
};

const SECTION_ENTRIES: Entry[] = NAV.flatMap((g) => g.items.map((n): Entry => ({ label: n.label, detail: g.label === n.label ? undefined : g.label, group: 'Products', to: [n.id], words: forms(WORDS[n.id], n.label, g.label) })));
/** Other words for a part of a product. */
const MORE_WORDS: Record<string, string> = {
  'abuse-reports': 'phishing copyright dmca complaint trust and safety', nameservers: 'vanity custom ns glue records', inspection: 'root ca tls https decryption', 'known-networks': 'managed networks office beacon', servers: 'infrastructure targets ssh rdp', flow: 'magic network monitoring netflow sflow ddos', prefixes: 'bgp byoip advertise announce withdraw', firewall: 'magic firewall packets', captures: 'pcap wireshark', 'static-routes': 'magic next hop', sites: 'appliance connector branch office',
  variants: 'sizes width height fit crop thumbnail', live: 'broadcast stream key obs rtmp rtmps srt whip health bitrate keyframe', watermarks: 'logo', turn: 'stun ice relay', kit: 'meetings sessions participants recordings dyte video calls', tags: 'labels app launcher', 'block-pages': 'custom pages access denied forbidden html template liquid', allowed: 'allow policy whitelist accept', blocked: 'block list blacklist', names: 'impersonation registry display name vip ceo fraud', users: 'sign out revoke sessions', apps: 'signing keys rotate certs jwt',
  'login-methods': 'look design logo colours login page identity provider idp okta google github microsoft entra azure ad active directory saml oidc openid scim sign-in sso', spending: 'budget cap maximum cost alert', 'custom-providers': 'own models self hosted base url endpoint prices costs per token', suppressions: 'unsubscribe bounces spam complaints blocked addresses',
};
const part = (page: string, { id, title, noun }: Resource): Entry => ({ label: title, detail: itemOf(page)?.label, group: 'Products', to: [page, id], words: forms(title, itemOf(page)?.label, noun, MORE_WORDS[id]) });
const PART_ENTRIES: Entry[] = [
  ...Object.entries(SECTIONS).flatMap(([page, defs]) => (defs.length < 2 ? [] : defs.filter((d) => d.title !== itemOf(page)?.label).map((d) => part(page, d)))),
  // The only list of this page is not what the page opens with.
  part('email', SECTIONS.email[0]),
  ...([['issues', 'Issues', 'errors exceptions crashes sentry stack resolve ignore'], ['traces', 'Traces', 'tracing spans waterfall slow duration steps'], ['recording', 'Recording', 'keep logs sampling head rate usage ingestion limit daily invocation query string'], ['export', 'Export of logs and traces', 'opentelemetry otel otlp destinations honeycomb grafana axiom sentry']] as const).map(([id, label, words]): Entry => ({ label, detail: 'Observability', group: 'Products', to: ['observability', id], words: forms(words, label, 'workers observability') })),
  { label: 'Credits', detail: 'AI Gateway', group: 'Products', to: ['ai-gateway', 'credits'], words: forms('credits ai gateway balance unified billing spending invoice pdf top up topup auto buy pay money card') },
  { label: 'Usage of models', detail: 'Workers AI', group: 'Products', to: ['ai', 'usage'], words: forms('usage of models workers ai neurons free limit cost tokens errors') },
  { label: 'Models of other providers', detail: 'Workers AI', group: 'Products', to: ['ai', 'others'], words: forms('models of other providers workers ai openai anthropic google price pricing context zdr byok gpt claude gemini') },
  ...([['images', 'analytics', 'Analytics', 'requests delivered cache status countries'], ['images', 'transformations', 'Transformations', 'resize resizing cdn-cgi unique allowed origins sources free'], ['images', 'settings', 'Settings', 'flexible variants signing keys signed urls private content credentials'],
    ['stream', 'analytics', 'Analytics', 'minutes watched viewers buffering countries'], ['stream', 'settings', 'Settings', 'webhook notifications signing keys signed urls private']] as const).map(([page, id, label, words]): Entry => ({ label: `${itemOf(page)?.label} ${label.toLowerCase()}`, detail: 'Media', group: 'Products', to: [page, id], words: forms(words, label, itemOf(page)?.label) })),
  { label: 'Domain groups', detail: 'Members', group: 'Products', to: ['members', 'domain-groups'], words: forms('domain groups resource groups scopes rights', 'members') },
];

const TABS: [id: string, label: string, words: string][] = [
  ['analytics', 'Traffic', 'analytics requests visitors bandwidth'],
  ['dns', 'DNS', 'records nameservers dnssec soa cname flattening bulk many edit replace server ip address ttl export import csv zone file bind'],
  ['ssl', 'SSL/TLS', 'https certificates encryption'],
  ['security', 'Security', 'waf firewall bots page shield'],
  ['api-shield', 'API Shield', 'api gateway endpoints web assets'],
  ['rules', 'Rules', 'redirects page rules routes'],
  ['caching', 'Caching', 'cache purge development mode tiered cache reserve argo smart routing'],
  ['speed', 'Speed and network', 'performance http/3 compression image resizing transformations challenge passage wordpress automatic platform optimization apo brotli polish webp early hints rocket loader hotlink protection websockets'],
  ['email', 'Email', 'mail addresses forward routing sending'],
  ['balancing', 'Load balancing', ''],
  ['hostnames', 'Custom hostnames', 'saas'],
  ['zaraz', 'Zaraz', 'tag manager tags google analytics gtm ga4 facebook meta pixel tracking third-party scripts'],
  ['logs', 'Logs', 'logpush export send requests s3 storage'],
];
const tabName = (tab: string) => TABS.find(([id]) => id === tab)![1];
/** Other words for a part of a tab. */
const PART_WORDS: Record<string, string> = { encryption: 'hsts always use https minimum tls version certificate transparency alerts ct monitoring', keyless: 'ssl key server hsm', regions: 'data localization regional services gdpr eu', web3: 'ipfs ethereum dnslink', 'pay-per-crawl': 'ai crawlers charge price money stripe', 'cloud-connector': 's3 r2 azure google storage', client: 'mtls', bots: 'bot fight mode ai crawlers robots.txt', 'ip-rules': 'block country asn', triggers: 'click form scroll timer page view event', consent: 'banner gdpr privacy purposes cmp', routing: 'forward inbox catch-all', sending: 'subdomains smtp transactional spam reports', dmarc: 'dkim policy reject quarantine spoofing lookups authentication', 'managed-headers': 'security headers x-powered-by transforms visitor location', scripts: 'page shield script monitoring', 'page-rules': 'forwarding url', snippets: 'javascript code', 'url-normalization': 'normalize address spelling rfc 3986', 'leaked-passwords': 'breached stolen compromised credentials sign-in login detection', 'security-txt': 'vulnerability disclosure contact', tests: 'observatory lighthouse pagespeed insights performance score web vitals slow', 'dns-settings': 'soa cname flattening nameservers multi-provider ttl', transfers: 'secondary dns axfr ixfr peers acl tsig keys notify', endpoints: 'operations routes methods requests', discovered: 'discovery new unknown', schemas: 'openapi swagger validation yaml json upload', sessions: 'authorization cookie header jwt claim', tokens: 'json web token validation jwks keys rules', labels: 'tags risks' };
const PLACES: Place[] = [
  ...TABS.map(([id, label, words]) => ({ label, group: 'In your domains', to: [id], words: forms(words, label) })),
  { label: 'Purge the cache of {zone}', group: 'Actions', to: ['caching'], words: 'clear empty delete' },
  { label: 'Add a DNS record to {zone}', group: 'Actions', to: ['dns'], words: 'create new' },
  { label: 'Show the traffic of {zone}', group: 'Actions', to: ['analytics'], words: 'analytics requests' },
  ...([
    ['ssl', 'encryption', 'Encryption'], ['security', 'events', 'Events'], ['security', 'bots', 'Bots'], ['security', 'pay-per-crawl', 'Pay per crawl'], ['security', 'managed', 'Managed rules'], ['rules', 'routes', 'Worker routes'], ['rules', 'page-rules', 'Page rules'], ['rules', 'managed-headers', 'Managed headers'],
    ['speed', 'tests', 'Speed tests'], ['rules', 'url-normalization', 'URL normalization'], ['security', 'leaked-passwords', 'Leaked passwords'], ['security', 'security-txt', 'security.txt'], ['dns', 'dns-settings', 'DNS settings'], ['dns', 'transfers', 'Zone transfers'],
    ['email', 'routing', 'Email routing'], ['email', 'sending', 'Sending domains'], ['email', 'dmarc', 'DMARC and SPF'],
    ['api-shield', 'endpoints', 'Endpoints'], ['api-shield', 'discovered', 'Endpoints found by Cloudflare'], ['api-shield', 'schemas', 'Schema checks'], ['api-shield', 'sessions', 'Session identifiers'], ['api-shield', 'tokens', 'JWT checks'], ['api-shield', 'labels', 'Endpoint labels'],
    ['zaraz', 'triggers', 'Zaraz triggers'], ['zaraz', 'variables', 'Zaraz variables'], ['zaraz', 'consent', 'Cookie consent'], ['zaraz', 'settings', 'Zaraz settings'], ['zaraz', 'history', 'Zaraz history'],
    ...PHASES.map((p) => [p.where, p.id, p.title]),
    ...([['ssl', ZONE.ssl], ['security', ZONE.security], ['rules', ZONE.snippets], ['balancing', ZONE.balancing], ['hostnames', ZONE.hostnames]] as const).flatMap(([tab, defs]) => defs.map((d) => [tab, d.id, d.title])),
  ]).filter(([tab, , title]) => title !== tabName(tab)).map(([tab, id, label]) => ({ label, group: 'In your domains', to: [tab, id], words: forms(tabName(tab), label, PART_WORDS[id]) })),
];

/** The settings of the app are a window and no page, so their address is only a name for it. */
const SETTING_ENTRIES: Entry[] = [
  { label: 'Settings', group: 'Slopflare', to: ['settings'], words: 'preferences options app' },
  ...SETTINGS.map((s): Entry => ({ label: s.title, detail: 'Settings', group: 'Slopflare', to: ['settings', s.id], words: forms(s.words, s.title) })),
];

/** The menu at the top, which has no address either. */
const LOGIN_ENTRY: Entry = { label: 'Logins', group: 'Slopflare', to: ['logins'], words: forms('switch change add another second rename remove api token account sign in out log logout disconnect profile') };

/** What a search finds. `named` are the user's own items. */
export function find(text: string, named: Entry[] = [], zones: Domain[] = []): Entry[] {
  const look = (words: string) => search(words, [...SECTION_ENTRIES, ...PART_ENTRIES, ...SETTING_ENTRIES, LOGIN_ENTRY, ...named], zones, PLACES);
  const found = look(text);
  // "Create tunnel" is done where the tunnels are.
  return found.length ? found : look(text.replace(/\b(add|create|make|new)\b/gi, ''));
}

const START: Entry[] = [...SECTION_ENTRIES, SETTING_ENTRIES[0], LOGIN_ENTRY].map((e) => ({ ...e, group: 'Everything in Slopflare' }));

/** The names of one product's items. Its key extends the key of that product's page, so a change there refreshes it too. */
function useNames(page: string, group: string, load: () => Promise<{ name: string; to: string[] }[]>) {
  const account = useAccount();
  const query = useApi([page, account.id, 'names only'], load);
  return { page, group, failed: !!query.error && !query.data, loading: query.isLoading, items: query.data };
}

export function Palette({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const base = `/accounts/${account.id}`;
  const zones = useZones();
  const lists = [
    useNames('workers', 'Workers', async () => (await get<WorkerScript[]>(`${base}/workers/scripts`)).map((w) => ({ name: w.id, to: [w.id] }))),
    useNames('pages', 'Pages projects', async () => (await getAll<PagesProject>(`${base}/pages/projects`, {}, 10)).map((p) => ({ name: p.name, to: [p.name] }))),
    useNames('r2', 'R2 buckets', async () => {
      const buckets = async (jurisdiction: string) => ((await call<{ buckets: Bucket[] }>({ path: `${base}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result?.buckets ?? []).map((b) => ({ name: b.name, to: [b.name, jurisdiction] }));
      // Most accounts cannot use all of these.
      return (await Promise.all([buckets('default'), ...['eu', 'us', 'fedramp', 'fedramp-high'].map((j) => buckets(j).catch(() => []))])).flat();
    }),
    useNames('kv', 'KV namespaces', async () => (await getAll<KvNamespace>(`${base}/storage/kv/namespaces`, {}, 1000)).map((n) => ({ name: n.title, to: [n.id] }))),
    useNames('d1', 'D1 databases', async () => (await getAll<D1Database>(`${base}/d1/database`, {}, 1000)).map((d) => ({ name: d.name, to: [d.uuid] }))),
    useNames('tunnels', 'Tunnels', async () => (await getAll<Tunnel>(`${base}/cfd_tunnel`, { is_deleted: false }, 100)).map((t) => ({ name: t.name, to: [t.id] }))),
    useNames('queues', 'Queues', async () => (await getAll<{ queue_id: string; queue_name: string }>(`${base}/queues`, {}, 100)).map((q) => ({ name: q.queue_name, to: ['queues', q.queue_id] }))),
  ];
  const loaded = lists.map((l) => l.items);

  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);

  const [saved] = usePins(account.id);
  const pins = useMemo(() => saved.filter((p) => itemOf(p.to[0])).map((p): Entry & Pick<Pin, 'row'> => ({ label: p.name, detail: aboutPin(p), group: 'Pinned', to: p.to, row: p.row, words: p.note })), [saved]);
  const named = useMemo<Entry[]>(() => lists.flatMap((l) => (l.items ?? []).map((i): Entry => ({ label: i.name, group: l.group, to: [l.page, ...i.to] }))), loaded);
  const start = useMemo<Entry[]>(() => {
    // Leaves out what no longer exists, as far as the lists are loaded. A queue has the name of its list before its ID.
    const at = (page: string) => (page === 'queues' ? 1 : 0);
    const known: Record<string, string[] | undefined> = { zones: zones.data?.map((z) => z.id), ...Object.fromEntries(lists.map((l) => [l.page, l.items?.map((i) => i.to[at(l.page)])])) };
    const last = recent(account.id).filter(({ to: [page, ...to] }) => !to[at(page)] || !known[page] || known[page].includes(to[at(page)]));
    return [...pins, ...last.map((e) => ({ ...e, group: 'Recent' })), ...START];
  }, [account.id, zones.data, pins, ...loaded]);
  const entries = useMemo(() => (text.trim() ? find(text, [...pins, ...named], zones.data) : start), [text, pins, named, start, zones.data]);

  const loading = zones.isLoading || lists.some((l) => l.loading);
  const failed = [...(zones.error && !zones.data ? ['Domains'] : []), ...lists.filter((l) => l.failed).map((l) => l.group)];
  const active = Math.min(index, entries.length - 1);
  useEffect(() => {
    // The first entry brings its heading into view.
    if (active <= 0) list.current?.scrollTo(0, 0);
    else list.current?.querySelector(`#palette-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, entries]);

  const open = (entry?: Entry & Pick<Pin, 'row'>) => {
    if (!entry) return;
    const pinned = entry.group === 'Pinned';
    if (!pinned) remember(account.id, entry);
    onClose();
    if (pinned) return openPin(entry);
    if (entry.to[0] === 'settings') openSettings(entry.to[1]);
    else if (entry.to[0] === 'logins') openLogins();
    else go(...entry.to);
  };

  const groups = entries.reduce<{ name: string; from: number; entries: Entry[] }[]>((all, entry, i) => {
    if (all.at(-1)?.name === entry.group) all.at(-1)!.entries.push(entry);
    else all.push({ name: entry.group, from: i, entries: [entry] });
    return all;
  }, []);

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Go to"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="palette-field">
        <Search size={18} />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={entries[active] ? `palette-${active}` : undefined}
          placeholder="Go to a domain, product or setting"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown') setIndex(Math.min(active + 1, entries.length - 1));
            else if (e.key === 'ArrowUp') setIndex(Math.max(active - 1, 0));
            else if (e.key === 'Enter') open(entries[active]);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div id="palette-list" role="listbox" aria-label="Results" className="palette-list" ref={list}>
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name}>
            <h3 aria-hidden="true">{group.name}</h3>
            {group.entries.map((entry, n) => {
              const i = group.from + n;
              const Icon = entry.to[0] === 'settings' ? Settings : entry.to[0] === 'logins' ? UserRound : itemOf(entry.to[0])?.icon ?? Search;
              return (
                <div
                  key={`${i} ${entry.to.join('/')} ${entry.label}`}
                  id={`palette-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className="palette-item"
                  // Scrolling moves the list below a resting mouse, which must not change the choice.
                  onPointerMove={(e) => (e.movementX || e.movementY) && setIndex(i)}
                  onClick={() => open(entry)}
                >
                  <Icon size={16} />
                  <span className="truncate">{entry.label}</span>
                  {entry.detail && <span className="truncate palette-detail">{entry.detail}</span>}
                  <CornerDownLeft size={14} className="palette-enter" />
                </div>
              );
            })}
          </div>
        ))}
        {entries.length === 0 && <p className="palette-none" role="status">{loading ? 'Still loading your domains and products.' : <>Nothing matches “{text.trim()}”.</>}</p>}
      </div>
      <div className="palette-foot">
        <span><kbd>↑</kbd> <kbd>↓</kbd> Choose</span>
        <span><kbd>Enter</kbd> Open</span>
        <span><kbd>Esc</kbd> Close</span>
        {failed.length > 0 && <span className="palette-failed truncate" title={failed.join(', ')}>Could not load: {failed.join(', ')}</span>}
      </div>
    </dialog>
  );
}
