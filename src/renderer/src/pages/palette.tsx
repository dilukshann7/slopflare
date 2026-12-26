import { CornerDownLeft, Search, Settings, UserRound } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { PHASES } from '../data/phases';
import { SECTIONS, ZONE } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { call, get, getAll, useApi } from '../lib/api';
import { openLogins } from '../lib/logins';
import { aboutPin, usePins } from '../lib/pins';
import { go } from '../lib/route';
import type { Resource } from '../lib/resource';
import { recent, remember, search, type Domain, type Entry, type Place } from '../lib/search';
import type { Bucket, D1Database, KvNamespace, PagesProject, Tunnel, WorkerScript } from '../lib/types';
import { openPin } from '../lib/wanted';
import { itemOf, NAV } from '../nav';
import { openSettings, SETTINGS } from '../ui/settings';
import { useItems, useRecords } from './palette-items';
import './entry.css';

/** What people call these products besides their name. */
const WORDS: Record<string, string> = {
  home: 'dashboard start pin pinned favorites favourites all domains together', zones: 'websites sites add a domain', workers: 'scripts functions serverless code live logs tail cron triggers versions gradual rollout deployment canary split traffic rollback preview compatibility date flags limits cpu time placement region routes custom domain dotenv env environment file secrets variables bindings durable objects rate limit build settings repository github gitlab deploy hooks previews urls of branches sign-in access protect daily limit free requests', observability: 'logs events errors exceptions issues stack trace tracing traces spans waterfall search query telemetry monitoring debug slow recording sampling usage ingestion sentry opentelemetry otel otlp export destinations honeycomb grafana axiom', pages: 'static sites deployments upload a folder website clean up delete old previews functions metrics live logs tail branch control production branch watch paths skipped build pull request comments compatibility date flags smart placement cpu limit fail open closed build image web analytics sign-in access protect previews urls environment variables secrets', queues: 'messages consumers producers event subscriptions backlog waiting lag delay retries dead letter purge metrics retention', workflows: 'runs steps durable jobs instances diagram graph versions retention stop delete many metrics', 'durable-objects': 'sqlite storage data tables sql query namespace class websockets alarms duration export metrics', containers: 'docker images registry instances logs metrics cpu memory disk network rollout', email: 'mail send test email bounces spam complaints reputation limits message id smtp transactional', platforms: 'workers for platforms dispatch namespaces customers tenants user workers delete by tag', 'worker-domains': 'worker hostname',
  r2: 'object storage files s3 upload download folder large big multipart unfinished data catalog iceberg basin duckdb spark metrics bandwidth class a b sippy on demand event notifications s3 api address rclone storage class local uploads cors lifecycle rules public bucket access', kv: 'key value namespaces export import json backup file metrics reads writes', d1: 'sql sqlite export import dump backup file time travel restore metrics slow queries index recommendations rows edit create table', hyperdrive: 'postgres mysql database pool metrics cache restart tls port password', secrets: 'keys passwords duplicate copy quota', pipelines: 'events streams sinks ingest sql iceberg parquet data catalog metrics dropped errors', migration: 'super slurper migrate copy move to r2 import bucket amazon s3 google cloud storage gcs', ai: 'models playground llm text image picture speech code sample', vectorize: 'vector embeddings index semantic similar metadata filter namespace dimensions', 'ai-search': 'autorag rag knowledge base documents instance question answer upload file indexing job sync chunk crawler public endpoint mcp namespaces',
  images: 'pictures photos imagedelivery resize upload', stream: 'upload video live player embed captions', realtime: 'calls webrtc turn sfu', tunnels: 'cloudflared live logs log publish expose localhost public hostname origin certificate tls timeout host header replica connector traffic private network', mesh: 'warp connector private network server site to site linux high availability takeover nat names', 'email-security': 'area 1 phishing spam quarantine malicious messages release investigate mail inbox reported submissions reclassify verdict protected domains original eml trace monthly', 'zero-trust': 'zero trust cloudflare one seats threats blocked', access: 'zero trust sso sign in login application policy second factor mfa', gateway: 'dns filter web filtering firewall secure web gateway swg block websites categories malware phishing blocked allowed', networks: 'routes ip which tunnel leads to an address cidr private hostname', devices: 'warp client laptops computers phones posture checks intune crowdstrike serial number override code admin code tags', 'device-tests': 'dex digital experience monitoring synthetic traceroute warp connected status', dlp: 'dlp sensitive data leak credit card detection entries datasets regex pattern ocr',
  'ai-gateway': 'llm proxy openai anthropic gemini gpt claude prompts answers logs requests tokens cost spend usage users insights analytics cache rate limit retries opentelemetry otel zero data retention byok connect firewall guardrails unsafe content moderation prompt injection jailbreak dlp sensitive data loss prevention provider keys stored secrets rotate routing dynamic routes versions fallback model alias ab test split domains custom hostname policies who may use spend limit block models',
  'load-balancing': 'servers origins health down failover uptime weights', turnstile: 'captcha recaptcha human bot check widget site key sitekey secret key siteverify solve rate solved analytics clearance form code', firewall: 'block ip address country asn waf', members: 'users people team invite roles rights permissions access', audit: 'history logs changes who changed what compare before after actor', trace: 'rules simulator request debug why blocked test', 'url-scanner': 'scan phishing malware suspicious link check investigate cookies console page source har user agent', lookup: 'whois ip address asn as number registrar owner expiry passive dns category reputation threat intelligence investigate intel popularity',
  'browser-run': 'browser rendering screenshot picture pdf markdown html links headless puppeteer playwright sessions browser time', agents: 'ai agents sdk think conversations sessions runs traces chat history tool calls tokens llm tracing', mcp: 'mcp model context protocol portals servers tools prompts ai controls access controls zero trust agents gateway claude cursor connector code mode', 'fine-tunes': 'finetune fine tuning lora adapter train own', 'to-markdown': 'convert pdf word excel documents pictures text extract tomarkdown', notifications: 'alerts email mute silence test webhook slack discord pagerduty sent messages', tokens: 'keys permissions create roll secret expired bearer credentials wrangler', billing: 'invoices plan subscription usage charges cost spend per day unpaid pay overdue receipt pdf', account: 'rename account id two-factor 2fa mfa enforce abuse contact', registrar: 'domain registration renewal renew expiry buy contact data owner transfer move whois privacy', network: 'magic transit wan gre ipsec tunnels static routes sites byoip bgp own ip addresses', brand: 'phishing typosquatting lookalike fake copies of domains logo trademark', 'web-analytics': 'rum visitors visits page views referrer browsers real user monitoring without cookies beacon', logpush: 'logs export send s3 datadog splunk siem jobs health delivered lost dropped retries', api: 'endpoints requests',
};

/** Adds the plural or singular that is not a part of the other: people search for "access policy", and the page says "Policies". */
const forms = (...texts: (string | undefined)[]) => {
  const words = texts.join(' ').toLowerCase().split(/\s+/).filter((w) => /^[a-z]{3,}$/.test(w));
  return [...texts, ...new Set(words.flatMap((w) => (/ies$/.test(w) ? `${w.slice(0, -3)}y` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /s$/.test(w) ? [] : `${w}s`)))].filter(Boolean).join(' ');
};

/** What Cloudflare's dashboard calls something, or called it before, that has another name here, and short names that mean only one thing. */
const KNOWN: Record<string, string[]> = {
  d1: ['table', 'tables'], dlp: ['dlp'], 'notifications/webhooks': ['hooks'], 'security/waf': ['waf', 'firewall rule', 'firewall rules'], 'rules/rewrites': ['transform rule', 'transform rules'],
  'ssl/encryption': ['tls version', 'tls versions', 'minimum tls', 'min tls', 'minimum tls version'],
};
const SECTION_ENTRIES: Entry[] = NAV.flatMap((g) => g.items.map((n): Entry => ({ label: n.label, detail: g.label === n.label ? undefined : g.label, group: 'Products', to: [n.id], words: forms(WORDS[n.id], n.label, g.label), known: KNOWN[n.id] })));
/** Other words for a part of a product. */
const MORE_WORDS: Record<string, string> = {
  'gateway/rules': 'dns http network policy egress block allow isolate redirect override safe search categories schedule order precedence',
  'abuse-reports': 'phishing copyright dmca complaint trust and safety', nameservers: 'vanity custom ns glue records', inspection: 'root ca install gateway', rules: 'block allow isolate redirect override safe search categories schedule order precedence', locations: 'router resolver ip addresses doh dot dns over https tls office', profiles: 'split tunnel tunnels tunneling exclude include local domain fallback warp settings captive portal lock switch masque wireguard service mode', posture: 'disk encryption firewall antivirus os version', 'known-networks': 'managed networks office beacon', servers: 'infrastructure targets ssh rdp', flow: 'magic network monitoring netflow sflow ddos', prefixes: 'bgp byoip advertise announce withdraw', firewall: 'magic firewall packets', captures: 'pcap wireshark', 'static-routes': 'magic next hop', sites: 'appliance connector branch office',
  pools: 'origins servers weights host header ports down', monitors: 'health check probe interval timeout expected codes', variants: 'sizes width height fit crop thumbnail', live: 'broadcast stream key obs rtmp rtmps srt whip health bitrate keyframe', watermarks: 'logo', turn: 'stun ice relay', kit: 'meetings sessions participants recordings dyte video calls', tags: 'labels app launcher', 'block-pages': 'custom pages access denied forbidden html template liquid', allowed: 'allow policy whitelist accept', blocked: 'block list blacklist', names: 'impersonation registry display name vip ceo fraud', users: 'sign out revoke sessions seats seat free licence license devices passkeys', apps: 'self-hosted saas saml oidc ssh rdp vnc remote desktop infrastructure bookmark link who can open cookies cors', policies: 'rules include require exclude allow block bypass who may tester test', groups: 'rule groups', 'sign-ins': 'who logged in log refused denied attempts authentication failed', certificates: 'mutual tls ca authority devices',
  'login-methods': 'look design logo colours login page identity provider idp okta google github microsoft entra azure ad active directory saml oidc openid scim sign-in sso', spending: 'budget cap maximum cost alert', bills: 'invoices receipts pdf unpaid overdue pay', subscriptions: 'plan pro business renew cancel trial', 'custom-providers': 'own models self hosted base url endpoint prices costs per token', suppressions: 'unsubscribe bounces spam complaints blocked addresses',
};
const part = (page: string, { id, title, noun }: Resource): Entry => ({ label: title, detail: itemOf(page)?.label, group: 'Products', to: [page, id], words: forms(title, itemOf(page)?.label, noun, MORE_WORDS[`${page}/${id}`] ?? MORE_WORDS[id]), known: KNOWN[`${page}/${id}`] });
const PART_ENTRIES: Entry[] = [
  ...Object.entries(SECTIONS).flatMap(([page, defs]) => (defs.length < 2 ? [] : defs.filter((d) => d.title !== itemOf(page)?.label).map((d) => part(page, d)))),
  // The only list of this page is not what the page opens with.
  part('email', SECTIONS.email[0]),
  ...([['issues', 'Issues', 'errors exceptions crashes sentry stack resolve ignore'], ['traces', 'Traces', 'tracing spans waterfall slow duration steps'], ['recording', 'Recording', 'keep logs sampling head rate usage ingestion limit daily invocation query string'], ['export', 'Export of logs and traces', 'opentelemetry otel otlp destinations honeycomb grafana axiom sentry']] as const).map(([id, label, words]): Entry => ({ label, detail: 'Observability', group: 'Products', to: ['observability', id], words: forms(words, label, 'workers observability') })),
  ...([['gateway', 'logs', 'Gateway logs', 'log activity dns queries http requests network connections why was it blocked'], ['gateway', 'apps', 'Apps that people use', 'shadow it saas application library approve review unapproved'], ['gateway', 'settings', 'Gateway settings', 'tls decryption inspect https antivirus virus scan block page logging pii protocol detection'],
    ['devices', 'results', 'Results of device checks', 'posture log failed passed'], ['devices', 'settings', 'Settings of all devices', 'warp client proxy tcp udp emergency disconnect override codes certificate installation virtual ip']] as const).map(([page, id, label, words]): Entry => ({ label, detail: itemOf(page)?.label, group: 'Products', to: [page, id], words: forms(words, label, itemOf(page)?.label) })),
  { label: 'Namespaces', detail: 'AI Search', group: 'Products', to: ['ai-search', 'ai-search'], words: forms('namespaces of ai search instances') },
  { label: 'Messages', detail: 'Email sending', group: 'Products', to: ['email', 'messages'], words: forms('messages sent email sending log delivered bounced') },
  { label: 'Messages', detail: 'Email security', group: 'Products', to: ['email-security', 'messages'], words: forms('messages held back email security quarantine spam phishing') },
  { label: 'Settings of data loss prevention', detail: 'Data loss prevention', group: 'Products', to: ['dlp', 'settings'], words: forms('settings of data loss prevention dlp') },
  { label: 'Devices now', detail: 'Device tests', group: 'Products', to: ['device-tests', 'devices'], words: forms('devices now device tests dex live connected status') },
  { label: 'Lists for rules and redirects', detail: itemOf('firewall')?.label, group: 'Products', to: ['firewall', 'lists'], words: forms('bulk redirects redirect list ip list import csv many addresses custom list') },
  { label: 'Settings of private networks', detail: 'Private networks', group: 'Products', to: ['networks', 'settings'], words: forms('settings of private networks ping icmp traceroute proxy warp to warp devices reach each other') },
  { label: 'Reported messages', detail: 'Email security', group: 'Products', to: ['email-security', 'reported'], words: forms('reported messages submissions reclassify missed phishing email security user team') },
  { label: 'Access analytics', detail: 'Access', group: 'Products', to: ['access', 'analytics'], words: forms('analytics access sign-ins logins refused people countries applications report') },
  { label: 'Access settings', detail: 'Access', group: 'Products', to: ['access', 'settings'], words: forms('settings access session duration mfa second factor unused seats team domain signing keys rotate certs jwt') },
  ...([['page', 'Open a page', 'screenshot picture pdf markdown html scrape selectors elements extract data json schema playground'], ['crawl', 'Crawl a website', 'crawler spider scrape whole site pages robots.txt'], ['browsers', 'Browsers', 'open sessions live view watch recording replay rrweb har network closed idle crashed end']] as const).map(([id, label, words]): Entry => ({ label, detail: 'Browser Run', group: 'Products', to: ['browser-run', id], words: forms(words, label, 'browser run') })),
  ...([['runs', 'Agent runs', 'traces steps waterfall errors failed tokens duration'], ['conversations', 'Agent conversations', 'sessions chat history messages said'], ['recording', 'Recording of agents', 'agent tracing turn on otlp binding']] as const).map(([id, label, words]): Entry => ({ label, detail: 'Agents', group: 'Products', to: ['agents', id], words: forms(words, label, 'ai agents') })),
  { label: 'Tool calls', detail: 'MCP portals', group: 'Products', to: ['mcp', 'calls'], words: forms('mcp tool calls analytics how often figures') },
  { label: 'Credits', detail: 'AI Gateway', group: 'Products', to: ['ai-gateway', 'credits'], words: forms('credits ai gateway balance unified billing spending invoice pdf top up topup auto buy pay money') },
  { label: 'Usage of models', detail: 'Workers AI', group: 'Products', to: ['ai', 'usage'], words: forms('usage of models workers ai neurons free limit cost tokens errors') },
  { label: 'Models of other providers', detail: 'Workers AI', group: 'Products', to: ['ai', 'others'], words: forms('models of other providers workers ai openai anthropic google price pricing context zdr byok gpt claude gemini') },
  ...([['images', 'analytics', 'Analytics', 'requests delivered cache status countries'], ['images', 'transformations', 'Transformations', 'resize resizing cdn-cgi unique allowed origins sources free'], ['images', 'settings', 'Settings', 'flexible variants signing keys signed urls private content credentials'],
    ['stream', 'analytics', 'Analytics', 'minutes watched viewers buffering countries'], ['stream', 'settings', 'Settings', 'webhook notifications signing keys signed urls private']] as const).map(([page, id, label, words]): Entry => ({ label: `${itemOf(page)?.label} ${label.toLowerCase()}`, detail: 'Media', group: 'Products', to: [page, id], words: forms(words, label, itemOf(page)?.label) })),
  { label: 'Payment and cards', detail: 'Billing', group: 'Products', to: ['billing', 'payment'], words: forms('payment methods billing credit card paypal address vat tax number credits next bill') },
  { label: 'Your own tokens', detail: 'API tokens', group: 'Products', to: ['tokens', 'own'], words: forms('your own personal user api tokens keys profile') },
  { label: 'Your profile', detail: 'Account settings', group: 'Products', to: ['account', 'profile'], words: forms('your profile name phone country user membership invitation accept leave') },
  { label: 'Changes of server health', detail: 'Load balancing', group: 'Products', to: ['load-balancing', 'log'], words: forms('log history load balancing pool origin went down outage when failover') },
  { label: 'Core Web Vitals', detail: 'Web Analytics', group: 'Products', to: ['web-analytics', 'vitals'], words: forms('core web vitals lcp inp cls page speed slow largest contentful paint layout shift interaction') },
  { label: 'Load time of pages', detail: 'Web Analytics', group: 'Products', to: ['web-analytics', 'load'], words: forms('load time of pages slow slowest first contentful paint') },
  { label: 'Sites that are measured', detail: 'Web Analytics', group: 'Products', to: ['web-analytics', 'web-analytics'], words: forms('sites web analytics beacon code snippet eu visitors') },
  { label: 'Who and what', detail: 'Audit log', group: 'Products', to: ['audit', 'figures'], words: forms('audit figures people products failed actions statistics') },
  { label: 'Domain groups', detail: 'Members', group: 'Products', to: ['members', 'domain-groups'], words: forms('domain groups resource groups scopes rights', 'members') },
];

const TABS: [id: string, label: string, words: string][] = [
  ['overview', 'Overview', 'status summary health plan nameservers attention zone id'],
  ['analytics', 'Analytics', 'traffic requests visitors bandwidth visits page views statistics figures countries browsers'],
  ['dns', 'DNS', 'records nameservers dnssec soa mx txt srv caa cname flattening tags bulk many edit replace server ip address ttl export import csv zone file bind'],
  ['ssl', 'SSL/TLS', 'https certificates encryption'],
  ['security', 'Security', 'waf firewall bots page shield'],
  ['api-shield', 'API Shield', 'api gateway endpoints web assets'],
  ['rules', 'Rules', 'redirects page rules routes'],
  ['caching', 'Caching', 'cache purge invalidate refresh revalidate soft outdated development mode tiered cache reserve argo smart routing'],
  ['speed', 'Speed and network', 'performance http/3 compression image resizing transformations wordpress automatic platform optimization apo brotli polish webp early hints rocket loader websockets'],
  ['email', 'Email', 'mail addresses forward routing sending'],
  ['balancing', 'Load balancing', ''],
  ['hostnames', 'Custom hostnames', 'saas ssl for customers verification pending fallback origin'],
  ['zaraz', 'Zaraz', 'tag manager tags google analytics gtm ga4 facebook meta pixel tracking third-party scripts'],
  ['logs', 'Logs', 'logpush export send requests s3 storage'],
];
const tabName = (tab: string) => TABS.find(([id]) => id === tab)![1];
/** Other words for a part of a tab. */
const PART_WORDS: Record<string, string> = {
  'dns/analytics': 'dns queries nxdomain resolver lookups questions query volume', 'email/received': 'email routing analytics activity log did a mail arrive received incoming forwarded dropped rejected bounced spf dkim', 'security/insights': 'security insights security center findings scan misconfiguration archive accept risk false positive',
  'security/settings': 'challenge passage browser integrity check hotlink protection email obfuscation server-side excludes under attack mode insecure javascript libraries polyfill', 'security/managed': 'waf owasp paranoia level exception false positive skip rule wordpress sqli xss turn off a rule', waf: 'template firewall rule block challenge', limits: 'template brute force login throttle ratelimit rate limiting',
  'rules/overview': 'list of all rules search every rule', 'rules/custom-pages': 'custom error pages 5xx 1xxx 1015 blocked page challenge page own design maintenance', 'cache-responses': 'set-cookie etag last-modified cache-control cache tags strip headers', 'rules/cache': 'cache key vary ttl status code edge browser device type', encryption: 'hsts always use https minimum tls version certificate transparency alerts ct monitoring', keyless: 'ssl key server hsm', regions: 'data localization regional services gdpr eu', web3: 'ipfs ethereum dnslink', 'pay-per-crawl': 'charge price money stripe', 'cloud-connector': 's3 r2 azure google storage bucket aws amazon oracle blob', client: 'mtls require block without a certificate devices', 'ssl/edge': 'universal advanced order pack renew expired pending validation dcv txt record delegation proof acm', 'ssl/advanced': 'total tls ciphers cipher suites minimum tls version single hostname acm', 'ssl/origin': 'origin ca server authenticated origin pulls', 'security/ddos': 'attack flood layer 7 http sensitivity override', 'balancing/balancers': 'failover steering geo region session affinity sticky sessions weights pools', 'balancing/health': 'uptime monitoring is my server down', 'balancing/waiting': 'queue line event tickets sale limit visitors', 'hostnames/spectrum': 'tcp udp ssh rdp game server minecraft ports', 'zaraz/monitoring': 'figures metrics events triggers actions errors', 'zaraz/google-tag': 'first party gtag google analytics ads measurement', bots: 'bot fight mode robots.txt', 'ai-crawlers': 'ai crawl control audit gptbot claudebot bytespider robots.txt block scraping training markdown for agents', events: 'firewall events blocked challenged ray id why was a visitor blocked log', security: 'attacks bots all traffic ip addresses mitigated single requests', cache: 'analytics hit ratio miss uncached not cached expired bypass cache status', performance: 'performance analytics ttfb time to first byte slow origin latency 5xx 502 522 524 errors', workers: 'invocations subrequests', visitors: 'web analytics rum real user monitoring core web vitals', 'ip-rules': 'block country asn', triggers: 'click form scroll timer page view event', consent: 'banner gdpr privacy purposes cmp', routing: 'forward inbox catch-all', sending: 'subdomains smtp transactional spam reports', dmarc: 'dkim policy reject quarantine spoofing lookups authentication', 'managed-headers': 'security headers x-powered-by transforms visitor location', scripts: 'page shield script monitoring connections cookies skimmer magecart', 'page-rules': 'forwarding url', snippets: 'javascript code', 'url-normalization': 'normalize address spelling rfc 3986', 'leaked-passwords': 'breached stolen compromised credentials sign-in login detection', 'security-txt': 'vulnerability disclosure contact', tests: 'observatory lighthouse pagespeed insights performance score web vitals slow', 'dns-settings': 'soa cname flattening nameservers multi-provider ttl', transfers: 'secondary dns axfr ixfr peers acl tsig keys notify', endpoints: 'operations routes methods requests', discovered: 'discovery new unknown', schemas: 'openapi swagger validation yaml json upload', sessions: 'authorization cookie header jwt claim', tokens: 'json web token validation jwks keys rules', labels: 'tags risks' };
const PLACES: Place[] = [
  ...TABS.map(([id, label, words]) => ({ label, group: 'In your domains', to: [id], words: forms(words, label) })),
  { label: 'Purge the cache of {zone}', group: 'Actions', to: ['caching'], words: 'clear empty delete' },
  { label: 'Add a DNS record to {zone}', group: 'Actions', to: ['dns'], words: 'create new' },
  { label: 'Show the traffic of {zone}', group: 'Actions', to: ['analytics'], words: 'analytics requests' },
  ...([
    ['analytics', 'security', 'Security of all requests'], ['analytics', 'cache', 'Share from the cache'], ['analytics', 'performance', 'Response times and errors'], ['analytics', 'workers', 'Workers on this domain'], ['analytics', 'visitors', 'Real visitors'],
    ['ssl', 'encryption', 'Encryption'], ['ssl', 'advanced', 'Ciphers and Total TLS'], ['security', 'ddos', 'DDoS protection'], ['security', 'events', 'Security events'], ['security', 'ai-crawlers', 'AI crawlers'], ['security', 'bots', 'Bots'], ['security', 'pay-per-crawl', 'Pay per crawl'], ['security', 'managed', 'Managed rules'], ['rules', 'routes', 'Worker routes'], ['rules', 'page-rules', 'Page rules'], ['rules', 'managed-headers', 'Managed headers'],
    ['speed', 'tests', 'Speed tests'], ['rules', 'url-normalization', 'URL normalization'], ['security', 'leaked-passwords', 'Leaked passwords'], ['security', 'security-txt', 'security.txt'], ['dns', 'dns-settings', 'DNS settings'], ['dns', 'transfers', 'Zone transfers'],
    ['dns', 'analytics', 'DNS analytics'], ['security', 'insights', 'Security insights'], ['security', 'settings', 'Security settings'], ['rules', 'overview', 'All rules'], ['rules', 'custom-pages', 'Block and error pages'],
    ['email', 'routing', 'Email routing'], ['email', 'received', 'Received mail'], ['email', 'sending', 'Sending domains'], ['email', 'dmarc', 'DMARC and SPF'],
    ['api-shield', 'endpoints', 'Endpoints'], ['api-shield', 'discovered', 'Endpoints found by Cloudflare'], ['api-shield', 'schemas', 'Schema checks'], ['api-shield', 'sessions', 'Session identifiers'], ['api-shield', 'tokens', 'JWT checks'], ['api-shield', 'labels', 'Endpoint labels'],
    ['zaraz', 'monitoring', 'Zaraz monitoring'], ['zaraz', 'google-tag', 'Google tag gateway'], ['zaraz', 'triggers', 'Zaraz triggers'], ['zaraz', 'variables', 'Zaraz variables'], ['zaraz', 'consent', 'Cookie consent'], ['zaraz', 'settings', 'Zaraz settings'], ['zaraz', 'history', 'Zaraz history'],
    ...PHASES.map((p) => [p.where, p.id, p.title]),
    ...([['ssl', ZONE.ssl], ['security', ZONE.security], ['rules', ZONE.snippets], ['balancing', ZONE.balancing], ['hostnames', ZONE.hostnames]] as const).flatMap(([tab, defs]) => defs.map((d) => [tab, d.id, d.title])),
  ]).filter(([tab, , title]) => title !== tabName(tab)).map(([tab, id, label]) => ({ label, group: 'In your domains', to: [tab, id], words: forms(tabName(tab), label, PART_WORDS[`${tab}/${id}`] ?? PART_WORDS[id]), known: KNOWN[`${tab}/${id}`] })),
];

/** What a place in a domain is called where its tab does not stand beside it, as in a pin. */
export const placeName = (tab: string, part?: string): string | undefined => (PLACES.find(({ to }) => to[0] === tab && to[1] === part) ?? PLACES.find(({ to }) => to[0] === tab))?.label;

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
function useNames(page: string, group: string, searching: boolean, load: () => Promise<{ name: string; to: string[] }[]>) {
  const account = useAccount();
  const query = useApi([page, account.id, 'names only'], load, { enabled: searching });
  return { page, group, failed: !!query.error && !query.data, loading: query.isLoading, items: query.data };
}

export function Palette({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const base = `/accounts/${account.id}`;
  const zones = useZones();
  const [text, setText] = useState('');
  // Typing goes first. The results follow as soon as there is time.
  const typed = useDeferredValue(text), searching = typed.trim() !== '';
  const lists = [
    useNames('workers', 'Workers', searching, async () => (await get<WorkerScript[]>(`${base}/workers/scripts`)).map((w) => ({ name: w.id, to: [w.id] }))),
    useNames('pages', 'Pages projects', searching, async () => (await getAll<PagesProject>(`${base}/pages/projects`, {}, 10)).map((p) => ({ name: p.name, to: [p.name] }))),
    useNames('r2', 'R2 buckets', searching, async () => {
      const buckets = async (jurisdiction: string) => ((await call<{ buckets: Bucket[] }>({ path: `${base}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result?.buckets ?? []).map((b) => ({ name: b.name, to: [b.name, jurisdiction] }));
      // Most accounts cannot use all of these.
      return (await Promise.all([buckets('default'), ...['eu', 'us', 'fedramp', 'fedramp-high'].map((j) => buckets(j).catch(() => []))])).flat();
    }),
    useNames('kv', 'KV namespaces', searching, async () => (await getAll<KvNamespace>(`${base}/storage/kv/namespaces`, {}, 1000)).map((n) => ({ name: n.title, to: [n.id] }))),
    useNames('d1', 'D1 databases', searching, async () => (await getAll<D1Database>(`${base}/d1/database`, {}, 1000)).map((d) => ({ name: d.name, to: [d.uuid] }))),
    useNames('tunnels', 'Tunnels', searching, async () => (await getAll<Tunnel>(`${base}/cfd_tunnel`, { is_deleted: false }, 100)).map((t) => ({ name: t.name, to: [t.id] }))),
    useNames('queues', 'Queues', searching, async () => (await getAll<{ queue_id: string; queue_name: string }>(`${base}/queues`, {}, 100)).map((q) => ({ name: q.queue_name, to: ['queues', q.queue_id] }))),
  ];
  const loaded = lists.map((l) => l.items);
  const products = useItems(searching);

  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);

  const [saved] = usePins(account.id);
  const pins = useMemo(() => saved.filter((p) => itemOf(p.to[0])).map((p): Entry => ({ label: p.name, detail: aboutPin(p), group: 'Pinned', to: p.to, row: p.row, words: p.note })), [saved]);
  const named = useMemo<Entry[]>(() => [...lists.flatMap((l) => (l.items ?? []).map((i): Entry => ({ label: i.name, group: l.group, to: [l.page, ...i.to] }))), ...products.items], [...loaded, products.items]);
  const start = useMemo<Entry[]>(() => {
    // Leaves out what no longer exists, as far as the lists are loaded. A queue has the name of its list before its ID.
    const at = (page: string) => (page === 'queues' ? 1 : 0);
    const known: Record<string, string[] | undefined> = { zones: zones.data?.map((z) => z.id), ...Object.fromEntries(lists.map((l) => [l.page, l.items?.map((i) => i.to[at(l.page)])])) };
    const last = recent(account.id).filter(({ to: [page, ...to] }) => !to[at(page)] || !known[page] || known[page].includes(to[at(page)]));
    return [...pins, ...last.map((e) => ({ ...e, group: 'Recent' })), ...START];
  }, [account.id, zones.data, pins, ...loaded]);
  const matches = useMemo(() => (searching ? find(typed, [...pins, ...named], zones.data) : start), [typed, pins, named, start, zones.data]);
  const records = useRecords(typed, zones.data, !matches.some((e) => e.group === 'In your domains' || e.group === 'Actions'));
  const entries = useMemo(() => (records.length ? [...matches, ...records] : matches), [matches, records]);

  const loading = zones.isLoading || products.more > 0 || lists.some((l) => l.loading);
  const failed = [...(zones.error && !zones.data ? ['Domains'] : []), ...lists.filter((l) => l.failed).map((l) => l.group), ...products.failed];
  const active = Math.min(index, entries.length - 1);
  useEffect(() => {
    // The first entry brings its heading into view.
    if (active <= 0) list.current?.scrollTo(0, 0);
    else list.current?.querySelector(`#palette-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, entries]);

  const open = (entry?: Entry) => {
    if (!entry) return;
    const pinned = entry.group === 'Pinned';
    if (!pinned) remember(account.id, entry);
    onClose();
    if (pinned || entry.row) return openPin(entry);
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
            // The results may be one letter behind.
            else if (e.key === 'Enter') open(typed === text ? entries[active] : text.trim() ? find(text, [...pins, ...named], zones.data)[0] : start[0]);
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
                  key={`${i} ${entry.to.join('/')} ${entry.label} ${entry.row?.id ?? ''}`}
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
        {entries.length === 0 && <p className="palette-none" role="status">{loading ? 'Still looking through your domains and products.' : <>Nothing matches “{text.trim()}”.</>}</p>}
      </div>
      <div className="palette-foot">
        <span><kbd>↑</kbd> <kbd>↓</kbd> Choose</span>
        <span><kbd>Enter</kbd> Open</span>
        <span><kbd>Esc</kbd> Close</span>
        {searching && loading && entries.length > 0 && <span className="palette-failed" role="status">Looking for more</span>}
        {failed.length > 0 && !loading && <span className="palette-failed truncate" title={failed.join(', ')}>Could not load: {failed.join(', ')}</span>}
      </div>
    </dialog>
  );
}
