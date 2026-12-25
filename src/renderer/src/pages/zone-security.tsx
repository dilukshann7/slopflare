import { Ban, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { managed, MANAGED, PHASES } from '../data/phases';
import { ZONE } from '../data/resources';
import { call, get, graphql, useAction, useApi } from '../lib/api';
import { ago, country, dash, dateTime, num } from '../lib/format';
import type { Resource, Row } from '../lib/resource';
import { botBody, replaced, type Ruleset } from '../lib/rules';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, IconButton, SearchBox, Switch } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { addRule, RuleList, useRules } from '../ui/rule-editor';
import { LeakedPasswords, SecurityTxt } from './domain-settings';
import { LookupLink } from './lookup';
import { PayPerCrawl } from './pay-per-crawl';
import { Parts, type PartProps } from './zone-parts';
import './rules.css';

export function Security(props: PartProps) {
  const { zone } = props;
  return (
    <div className="stack rule-tabs">
      <Parts
        {...props} list={[]}
        custom={[
          { id: 'events', title: 'Events', show: () => <Events zone={zone} /> },
          ...PHASES.filter((p) => p.where === 'security').map((p) => ({ id: p.id, title: p.title, show: () => <RuleList key={p.id} zone={zone} phase={p} /> })),
          ...ZONE.security.map((def) => ({ id: def.id, title: def.title, show: () => (def.id === 'scripts' ? <Scripts def={def} zone={zone} /> : <ResourceCard key={def.id} def={def} zone={zone} />) })),
          { id: 'bots', title: 'Bots', show: () => <><Bots zone={zone} /><p className="ai-quiet">AI companies can also pay for reading your pages. <button type="button" className="link go" onClick={() => props.onPart('pay-per-crawl')}>Open pay per crawl</button></p></> },
          // Few domains can use it, so it is reached from the bots and from the search.
          ...(props.part === 'pay-per-crawl' ? [{ id: 'pay-per-crawl', title: 'Pay per crawl', show: () => <PayPerCrawl zone={zone} /> }] : []),
          { id: 'managed', title: 'Managed rules', show: () => <ManagedRules zone={zone} /> },
          { id: 'leaked-passwords', title: 'Leaked passwords', show: () => <LeakedPasswords zone={zone} /> },
          { id: 'security-txt', title: 'security.txt', show: () => <SecurityTxt zone={zone} /> },
        ]}
      />
    </div>
  );
}

/* ---------- Events ---------- */

interface Event {
  action: string;
  source: string;
  datetime: string;
  clientIP: string;
  clientAsn: string;
  clientCountryName: string;
  clientRequestHTTPHost: string;
  clientRequestPath: string;
  clientRequestQuery: string;
  userAgent: string;
}
const LIMIT = 1000;
const PAGE = 50;

async function loadEvents(zone: string): Promise<Event[]> {
  const now = Date.now(), iso = (t: number) => new Date(t).toISOString().replace(/\.\d+/, '');
  const data = await graphql<{ viewer: { zones: { events: Event[] }[] } }>(
    `query SecurityEvents($zone: string, $since: Time, $until: Time) {
      viewer { zones(filter: { zoneTag: $zone }) {
        events: firewallEventsAdaptive(limit: ${LIMIT}, orderBy: [datetime_DESC], filter: { datetime_geq: $since, datetime_leq: $until }) {
          action source datetime clientIP clientAsn clientCountryName clientRequestHTTPHost clientRequestPath clientRequestQuery userAgent
        }
      } }
    }`,
    // Some plans refuse anything older than exactly one day, so leave a minute for slow answers.
    { zone, since: iso(now - 86_340_000), until: iso(now) },
  );
  return data.viewer.zones[0]?.events ?? [];
}

const SOURCES: Record<string, string> = {
  firewallcustom: 'Custom rules', firewallrules: 'Firewall rules', firewallmanaged: 'Managed rules', waf: 'Managed rules (old)', ratelimit: 'Rate limits', ip: 'IP access rules', iprange: 'IP access rules', asn: 'IP access rules', country: 'IP access rules',
  uablock: 'User agent rules', zonelockdown: 'Zone lockdown', securitylevel: 'Security level', bic: 'Browser integrity check', hot: 'Hotlink protection', l7ddos: 'DDoS protection', botfight: 'Bot Fight Mode', botmanagement: 'Bot management', validation: 'Request validation',
  apishield: 'API Shield', apishieldschemavalidation: 'API Shield', apishieldtokenvalidation: 'API Shield', apishieldsequencemitigation: 'API Shield', dlp: 'Data loss prevention',
};
const ACTIONS: Record<string, string> = { block: 'Block', challenge: 'Interactive challenge', jschallenge: 'JavaScript challenge', managedchallenge: 'Managed challenge', log: 'Log', allow: 'Allow', skip: 'Skip', bypass: 'Bypass', connectionclose: 'Connection closed' };
/** Names come as firewallCustom or managed_challenge, and can be new. */
const plain = (id: string) => id.toLowerCase().replace(/_/g, '');
const spaced = (id: string) => { const text = id.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };
const sourceOf = (e: Event) => SOURCES[plain(e.source)] ?? spaced(e.source);
const actionOf = (e: Event) => { const id = plain(e.action); return ACTIONS[id] ?? (/solved$/.test(id) ? 'Challenge passed' : /bypassed$/.test(id) ? 'Challenge not needed' : spaced(e.action)); };
const toneOf = (e: Event) => { const id = plain(e.action); return id === 'connectionclose' ? 'block' : /solved$|bypassed$|^skip$/.test(id) ? 'allow' : id; };
const countryOf = (e: Event) => (e.clientCountryName ? country(e.clientCountryName) : 'Unknown');

function tally(events: Event[], name: (e: Event) => string) {
  const counts = new Map<string, number>();
  for (const e of events) counts.set(name(e), (counts.get(name(e)) ?? 0) + 1);
  return [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

const FILTERS = [['action', 'All actions', actionOf], ['source', 'All sources', sourceOf], ['country', 'All countries', countryOf]] as const;

function Events({ zone }: { zone: Zone }) {
  const query = useApi(['events', zone.id], () => loadEvents(zone.id));
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [pages, setPages] = useState(1);
  const [open, setOpen] = useState<Event | null>(null);
  const block = useAction((ip: string) => call({ method: 'POST', path: `/zones/${zone.id}/firewall/access_rules/rules`, body: { mode: 'block', configuration: { target: ip.includes(':') ? 'ip6' : 'ip', value: ip }, notes: 'Blocked from the security events' } }), {
    success: (ip) => `${ip} is blocked`, refresh: [['resource', `/zones/${zone.id}/firewall/access_rules/rules`]], onDone: () => setOpen(null), needs: 'Firewall Services' });
  const askBlock = async (ip: string) => {
    if (await ask({ title: `Block ${ip}?`, body: `Every request from this address to ${zone.name} is refused from now on. To undo it, delete the rule under IP access rules.`, action: 'Block this IP address' })) block.mutate(ip);
  };
  return (
    <Async query={query} needs="Analytics">
      {(events) => {
        if (!events.length) return <Card title="Events"><Empty title="No events in the last 24 hours">Requests that a security rule or feature blocked, challenged or logged are listed here.</Empty></Card>;
        const words = text.toLowerCase().trim();
        const shown = events.filter((e) => FILTERS.every(([id, , name]) => !picked[id] || name(e) === picked[id]) && (!words || `${e.clientIP} ${e.clientRequestHTTPHost}${e.clientRequestPath}?${e.clientRequestQuery} ${e.userAgent} AS${e.clientAsn}`.toLowerCase().includes(words)));
        return (
          <div className="stack">
            <div className="event-summary">
              <section className="card tile">
                <span className="label">{events.length === LIMIT ? 'Latest events' : 'Events in the last 24 hours'}</span>
                <span className="value">{num(events.length)}{events.length === LIMIT && '+'}</span>
                <span className="note">{events.length === LIMIT ? `Only the latest ${num(LIMIT)} are loaded, back to ${dateTime(events[events.length - 1].datetime)}.` : `From ${num(new Set(events.map((e) => e.clientIP)).size)} IP addresses. Cloudflare may leave out events when there are very many.`}</span>
              </section>
              <BarList title="By action" items={tally(events, actionOf).slice(0, 5)} empty="No events" />
              <BarList title="By country" items={tally(events, countryOf).slice(0, 5)} empty="No events" />
            </div>
            <Card
              title={<><h2>Events</h2><span className="count">{num(shown.length)}</span></>}
              actions={
                <>
                  {FILTERS.map(([id, all, name]) => (
                    <select key={id} aria-label={all} className="event-filter" value={picked[id] ?? ''} onChange={(e) => { setPicked({ ...picked, [id]: e.target.value }); setPages(1); }}>
                      <option value="">{all}</option>
                      {tally(events, name).map((t) => <option key={t.label}>{t.label}</option>)}
                    </select>
                  ))}
                  <SearchBox value={text} onChange={(v) => { setText(v); setPages(1); }} placeholder="Search events" />
                </>
              }
            >
              {!shown.length ? <Empty title="No event matches" action={<Button onClick={() => { setText(''); setPicked({}); }}>Clear filters</Button>} /> : (
                <>
                  <table className="event-table">
                    <thead><tr><th>Time</th><th>Action</th><th>Visitor</th><th>Country</th><th>Request</th><th>Found by</th><th><span className="sr">Block</span></th></tr></thead>
                    <tbody>
                      {shown.slice(0, pages * PAGE).map((e, i) => (
                        <tr key={`${e.datetime} ${i}`}>
                          <td><button className="link" title={dateTime(e.datetime)} aria-label={`Details of the event from ${dateTime(e.datetime)}`} onClick={() => setOpen(e)}>{ago(e.datetime)}</button></td>
                          <td><Badge status={toneOf(e)} label={actionOf(e)} /></td>
                          <td className="mono break">{e.clientIP}</td>
                          <td>{countryOf(e)}</td>
                          <td className="mono"><div className="truncate" title={`${e.clientRequestHTTPHost}${e.clientRequestPath}`}>{e.clientRequestPath}</div></td>
                          <td>{sourceOf(e)}</td>
                          <td className="end"><IconButton label={`Block ${e.clientIP}`} danger disabled={block.isPending} onClick={() => askBlock(e.clientIP)}><Ban size={15} /></IconButton></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {shown.length > pages * PAGE && <div className="table-foot"><span>Showing {num(pages * PAGE)} of {num(shown.length)}</span><Button onClick={() => setPages(pages + 1)}>Show more</Button></div>}
                </>
              )}
            </Card>
            {open && (
              <Dialog title="Security event" onClose={() => setOpen(null)} footer={<><Button kind="danger" className="left" busy={block.isPending} onClick={() => askBlock(open.clientIP)}><Ban size={14} /> Block this IP address</Button><Button onClick={() => setOpen(null)}>Close</Button></>}>
                <dl className="kv-list event-details">
                  <dt>Action</dt><dd><Badge status={toneOf(open)} label={actionOf(open)} /></dd>
                  <dt>Time</dt><dd>{dateTime(open.datetime)}</dd>
                  <dt>Found by</dt><dd>{sourceOf(open)}</dd>
                  <dt>IP address</dt><dd className="row"><LookupLink value={open.clientIP} /><CopyButton text={open.clientIP} label="Copy IP address" /></dd>
                  <dt>Network</dt><dd>{open.clientAsn ? <LookupLink value={`AS${open.clientAsn}`} /> : dash}</dd>
                  <dt>Country</dt><dd>{countryOf(open)}</dd>
                  <dt>Request</dt><dd className="mono">{open.clientRequestHTTPHost}{open.clientRequestPath}{open.clientRequestQuery}</dd>
                  <dt>User agent</dt><dd>{open.userAgent || 'None sent'}</dd>
                </dl>
              </Dialog>
            )}
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Bots ---------- */

interface BotSetting {
  id: string;
  label: string;
  about: string;
  /** Without options the setting is on or off. */
  options?: [string, string][];
  /** Values for on and off, when they are not true and false. */
  states?: [string, string];
}
const SBFM: [string, string][] = [['allow', 'Allow'], ['managed_challenge', 'Managed challenge'], ['block', 'Block']];
const AI: [string, string][] = [['disabled', 'Allow'], ['only_on_ad_pages', 'Block on pages with ads'], ['block', 'Block']];
const BOTS: [string, BotSetting[]][] = [
  ['Bot protection', [
    { id: 'fight_mode', label: 'Bot Fight Mode', about: 'Challenges requests that look like known bots, on the whole domain.' },
    { id: 'sbfm_definitely_automated', label: 'Definitely automated visits', about: 'Requests that are certainly sent by a program.', options: SBFM },
    { id: 'sbfm_likely_automated', label: 'Likely automated visits', about: 'Requests that are probably sent by a program.', options: SBFM },
    { id: 'sbfm_verified_bots', label: 'Verified bots', about: 'Known good bots, such as search engines.', options: [['allow', 'Allow'], ['block', 'Block']] },
    { id: 'sbfm_static_resource_protection', label: 'Protect static files too', about: 'Also checks images, scripts and styles. This can block real visitors.' },
    { id: 'optimize_wordpress', label: 'Optimize for WordPress', about: 'Lets WordPress reach its own pages.' },
  ]],
  ['AI crawlers', [
    { id: 'ai_training', label: 'AI training', about: 'Crawlers that collect content to train models.', options: [['disabled', 'Allow'], ['disallow', 'Ask not to, in robots.txt'], ['only_on_ad_pages', 'Block on pages with ads'], ['block', 'Block']] },
    { id: 'ai_search', label: 'AI search', about: 'Crawlers that collect content to answer questions later.', options: AI },
    { id: 'ai_user', label: 'AI agents', about: 'Programs that visit a page while helping a person.', options: AI },
    { id: 'ai_bots_protection', label: 'AI bots', about: 'Crawlers of AI companies.', options: AI },
    { id: 'crawler_protection', label: 'AI Labyrinth', about: 'Leads crawlers that ignore your wishes into a maze of generated pages.', states: ['enabled', 'disabled'] },
    { id: 'bot_preference_sync_enabled', label: 'Tell crawlers in robots.txt', about: 'Adds your choices for AI crawlers to robots.txt.' },
    { id: 'is_robots_txt_managed', label: 'Managed robots.txt', about: 'Cloudflare adds rules for AI crawlers to robots.txt.' },
  ]],
  ['Detection', [
    { id: 'content_bots_protection', label: 'Block content bots', about: 'Blocks automated visits, except for safe verified bots.', states: ['block', 'disabled'] },
    { id: 'enable_js', label: 'JavaScript detections', about: 'Adds a small invisible script to your pages to recognize bots.' },
    { id: 'auto_update_model', label: 'Update the detection model', about: 'Uses newer versions as soon as Cloudflare releases them.' },
    { id: 'bm_cookie_enabled', label: 'Bot management cookie', about: 'Lets Cloudflare recognize a visitor on later requests.' },
    { id: 'suppress_session_score', label: 'Forget the highest score of a visit', about: 'Judges every request on its own.' },
  ]],
];

function Bots({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/bot_management`;
  const key = ['bots', zone.id];
  const query = useApi(key, () => get<Row>(path));
  // The answer to PUT is the whole configuration, so read it again and send everything back with it.
  const save = useAction(async ({ change }: { change: Row; label: string }) => call({ method: 'PUT', path, body: botBody(await get<Row>(path), change) }), { success: (v) => `${v.label} saved`, refresh: [key], needs: 'Bot Management' });
  const set = async (setting: BotSetting, value: unknown) => {
    if (setting.id === 'sbfm_verified_bots' && value === 'block' && !(await ask({ title: 'Block verified bots?', body: 'Search engines can no longer read your pages, so the pages can disappear from their results.', action: 'Block verified bots' }))) return;
    save.mutate({ change: { [setting.id]: value }, label: setting.label });
  };
  return (
    <Async query={query} needs="Bot Management">
      {(settings) => {
        const groups = BOTS.map(([title, list]) => [title, list.filter((s) => settings[s.id] !== undefined && settings[s.id] !== null && !replaced(settings, s.id))] as const).filter(([, list]) => list.length);
        if (!groups.length) return <Card title="Bots"><Empty title="No bot settings">Cloudflare returned no settings that can be changed on this plan.</Empty></Card>;
        return (
          <div className="stack">
            {groups.map(([title, list]) => (
              <Card key={title} title={title}>
                {list.map((s) => {
                  const value = settings[s.id], [on, off] = s.states ?? [true, false];
                  return (
                    <div className="setting" key={s.id}>
                      <div><h3>{s.label}</h3><p>{s.about}</p></div>
                      {s.options ? (
                        <select aria-label={s.label} value={String(value)} disabled={save.isPending} onChange={(e) => set(s, e.target.value)}>
                          {!s.options.some(([id]) => id === value) && <option>{String(value)}</option>}
                          {s.options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
                        </select>
                      ) : <Switch label={s.label} checked={value === on} disabled={save.isPending} onChange={(next) => set(s, next ? on : off)} />}
                    </div>
                  );
                })}
              </Card>
            ))}
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Scripts ---------- */

function Scripts({ zone, def }: { zone: Zone; def: Resource }) {
  const path = `/zones/${zone.id}/page_shield`;
  const key = ['page-shield', zone.id];
  const query = useApi(key, () => get<Row>(path));
  const save = useAction(async (enabled: boolean) => {
    // PUT takes the whole configuration, so read it again and send back the rest as it is now.
    const { use_cloudflare_reporting_endpoint, use_connection_url_path } = await get<Row>(path);
    return call({ method: 'PUT', path, body: { enabled, use_cloudflare_reporting_endpoint, use_connection_url_path } });
  }, { success: (on) => (on ? 'Script monitoring is on. The first scripts can take a while to appear.' : 'Script monitoring is off'), refresh: [key, ['resource', `/zones/${zone.id}/${def.path}`]], needs: def.needs });
  const on = save.isPending ? save.variables : query.data?.enabled === true;
  const list = useMemo(() => ({ ...def, about: on ? 'Cloudflare has not seen a script yet. This can take a while after monitoring was turned on.' : 'Cloudflare lists the scripts that your visitors load, once monitoring is on.' }), [def, on]);
  return (
    <div className="stack">
      <Card title={query.error ? 'Script monitoring' : undefined}>
        <Async query={query} rows={1} needs={def.needs}>
          {() => (
            <div className="setting">
              <div className="grow"><h3>Script monitoring</h3><p>Notes which scripts your visitors load, so that you see when one appears that you do not know.</p></div>
              <Switch label="Script monitoring" checked={on} disabled={save.isPending} onChange={(next) => save.mutate(next)} />
            </div>
          )}
        </Async>
      </Card>
      <ResourceCard def={list} zone={zone} />
    </div>
  );
}

/* ---------- Managed rules ---------- */

const MAIN = 'efb7b8c949ac4650a09736fc376e9aee';

/** The rulesets that this domain could run. */
async function loadManaged(zone: string): Promise<Ruleset[]> {
  const found: Ruleset[] = [];
  let cursor: string | undefined;
  do {
    const res = await call<Ruleset[]>({ path: `/zones/${zone}/rulesets`, query: { per_page: 50, ...(cursor ? { cursor } : {}) } });
    found.push(...(res.result ?? []));
    cursor = res.resultInfo?.cursors?.after;
  } while (cursor);
  return found.filter((r) => r.kind === 'managed' && r.phase === 'http_request_firewall_managed');
}

function ManagedRules({ zone }: { zone: Zone }) {
  const rules = useRules(zone, 'http_request_firewall_managed');
  const available = useApi(['managed-rulesets', zone.id], () => loadManaged(zone.id));
  const running = new Set(rules.data?.rules?.filter((r) => r.action === 'execute').map((r) => r.action_parameters?.id as string));
  const phase = useMemo(() => {
    const list = (available.data ?? []).map((r): [string, string] => [r.id, r.name ?? MANAGED[r.id] ?? r.id]);
    return managed(list.sort((a, b) => Number(running.has(a[0])) - Number(running.has(b[0]))));
  }, [available.data, rules.data]);
  const deploy = useAction(() => addRule(zone.id, phase.phase, { action: 'execute', action_parameters: { id: MAIN }, expression: 'true', description: 'Execute the Cloudflare Managed Ruleset', enabled: true }), { success: 'Cloudflare Managed Ruleset is on', refresh: [['rules', zone.id, phase.phase]], needs: 'Zone WAF' });
  if (available.data && !available.data.length && !rules.data?.rules?.length && rules.data !== undefined) {
    return <Card title="Managed rules"><Empty title="No managed rulesets to choose from">On the Free plan, Cloudflare runs its free managed rules by itself. The other rulesets need a paid plan.</Empty></Card>;
  }
  return (
    <Async query={available} needs="Zone WAF">
      {(list) => (
        <RuleList zone={zone} phase={phase}>
          {rules.data !== undefined && list.some((r) => r.id === MAIN) && !running.has(MAIN) && (
            <div className="note-box rule-note">
              <ShieldCheck size={17} />
              <span className="grow">The Cloudflare Managed Ruleset is off. It stops common attacks on websites, and works without any setup.</span>
              <Button busy={deploy.isPending} onClick={() => deploy.mutate()}>Turn it on</Button>
            </div>
          )}
        </RuleList>
      )}
    </Async>
  );
}
