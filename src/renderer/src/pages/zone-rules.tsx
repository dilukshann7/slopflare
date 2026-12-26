import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { PHASES } from '../data/phases';
import { ZONE } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import type { WorkerScript, Zone } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { RuleList } from '../ui/rule-editor';
import { countsByPart } from '../lib/rule-overview';
import { UrlNormalization } from './domain-settings';
import { CustomPages } from './zone-custom-pages';
import { Parts, type PartProps } from './zone-parts';
import { RulesOverview, useAllRules } from './zone-rules-overview';
import { Snippets } from './zone-snippets';
import './rules.css';

export function Rules(props: PartProps) {
  const { zone } = props, all = useAllRules(zone, tell);
  return (
    <div className="stack rule-tabs">
      <Parts
        {...props} list={ZONE.snippets.filter((d) => d.id !== 'snippets')} counts={countsByPart(all.lines, 'rules')}
        custom={[
          { id: 'overview', title: 'All rules', show: () => <RulesOverview zone={zone} all={all} /> },
          ...PHASES.filter((p) => p.where === 'rules').map((p) => ({ id: p.id, title: p.title, show: () => <RuleList key={p.id} zone={zone} phase={p} /> })),
          { id: 'routes', title: 'Worker routes', show: () => <WorkerRoutes zone={zone} /> },
          { id: 'page-rules', title: 'Page rules', show: () => <PageRules zone={zone} /> },
          { id: 'managed-headers', title: 'Managed headers', show: () => <ManagedHeaders zone={zone} /> },
          { id: 'snippets', title: 'Snippets', show: () => <Snippets zone={zone} /> },
          { id: 'url-normalization', title: 'URL normalization', show: () => <UrlNormalization zone={zone} /> },
          { id: 'custom-pages', title: 'Block and error pages', show: () => <CustomPages zone={zone} /> },
        ]}
      />
    </div>
  );
}

/* ---------- Worker routes ---------- */

interface Route {
  id: string;
  pattern: string;
  script?: string | null;
}

function WorkerRoutes({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/workers/routes`;
  const key = ['routes', zone.id];
  const query = useApi(key, () => get<Route[]>(path));
  const [editing, setEditing] = useState<Route | 'new' | null>(null);
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Route deleted', refresh: [key], needs: 'Workers Routes' });
  const askDelete = async (r: Route) => {
    if (await ask({ title: 'Delete this route?', body: <><span className="mono">{r.pattern}</span><br />{r.script ? `${r.script} no longer runs for these addresses.` : 'Workers are no longer skipped for these addresses.'}</>, action: 'Delete route' })) remove.mutate(r.id);
  };
  const add = <Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> Add route</Button>;
  return (
    <Card title={<><h2>Worker routes</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} needs="Workers Routes">
        {(routes) => routes.length === 0 ? <Empty title="No Worker routes yet" action={add}>A route runs a Worker for matching addresses of this domain.</Empty> : (
          <table>
            <thead><tr><th>Address</th><th>Worker</th><th><span className="sr">Change</span></th></tr></thead>
            <tbody>
              {routes.map((r) => (
                <tr key={r.id}>
                  <td className="mono break">{r.pattern}</td>
                  <td className="break">{r.script || <span className="muted">None, Workers are skipped</span>}</td>
                  <td className="end">
                    <IconButton label={`Edit route ${r.pattern}`} onClick={() => setEditing(r)}><Pencil size={15} /></IconButton>
                    <IconButton label={`Delete route ${r.pattern}`} danger disabled={remove.isPending} onClick={() => askDelete(r)}><Trash2 size={15} /></IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Async>
      {editing && <RouteDialog zone={zone} path={path} route={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function RouteDialog({ zone, path, route, onClose }: { zone: Zone; path: string; route?: Route; onClose: () => void }) {
  const account = useAccount();
  const workers = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`));
  const [pattern, setPattern] = useState(route?.pattern ?? `${zone.name}/*`);
  const [script, setScript] = useState(route?.script ?? '');
  const save = useAction(async () => {
    const body = { pattern: pattern.trim(), ...(script ? { script } : {}) };
    if (!route) return call({ method: 'POST', path, body });
    const now = (await get<Route[]>(path)).find((r) => r.id === route.id);
    if (!now) throw new Error('This route is no longer in the list. It may have been deleted elsewhere.');
    if (now.pattern !== route.pattern || (now.script || '') !== (route.script || '')) throw new Error('This route was changed elsewhere after you opened it. Close this window and open the route again, so that the other change is not lost.');
    return call({ method: 'PUT', path: `${path}/${enc(route.id)}`, body });
  }, { success: route ? 'Route saved' : 'Route added', refresh: [['routes', zone.id]], onDone: onClose, needs: 'Workers Routes', inline: true });
  const names = [...new Set([...(workers.data ?? []).map((w) => w.id), ...(script ? [script] : [])])];
  return (
    <Dialog title={route ? 'Edit route' : 'Add route'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!pattern.trim()}>{route ? 'Save route' : 'Add route'}</Button></>}>
      <Field label="Address" hint="* stands for any text"><input className="mono" value={pattern} spellCheck={false} onChange={(e) => setPattern(e.target.value)} /></Field>
      <Field label="Worker" hint={workers.error && `Could not load the Workers: ${workers.error.message}`}>
        <select value={script} onChange={(e) => setScript(e.target.value)}>
          <option value="">None, skip Workers for these addresses</option>
          {names.map((name) => <option key={name}>{name}</option>)}
        </select>
      </Field>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Page rules ---------- */

interface Setting {
  id: string;
  value?: unknown;
}
interface PageRule {
  id: string;
  status: 'active' | 'disabled';
  priority: number;
  targets: { target?: string; constraint?: { operator?: string; value: string } }[];
  actions: Setting[];
  modified_on?: string;
}
type Kind = 'on' | 'toggle' | 'number' | 'text' | 'redirect' | [string, string][];

const LEVELS: [string, string][] = [['essentially_off', 'Essentially off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['under_attack', 'Under attack']];
/** Settings that a page rule can hold. "on" has no value: being in the list turns it on. */
const SETTINGS: Record<string, [label: string, kind: Kind]> = {
  forwarding_url: ['Redirect to', 'redirect'], always_use_https: ['Always use HTTPS', 'on'],
  cache_level: ['Cache', [['bypass', 'Never'], ['basic', 'Without query string only'], ['simplified', 'Ignore the query string'], ['aggressive', 'Standard'], ['cache_everything', 'Everything']]],
  edge_cache_ttl: ['Keep at Cloudflare, in seconds', 'number'], browser_cache_ttl: ['Keep in browsers, in seconds', 'number'], bypass_cache_on_cookie: ['Do not cache with cookie', 'text'], cache_on_cookie: ['Cache only with cookie', 'text'],
  cache_deception_armor: ['Cache deception armor', 'toggle'], cache_by_device_type: ['Cache by device type', 'toggle'], explicit_cache_control: ['Origin cache control', 'toggle'], sort_query_string_for_cache: ['Sort query string for the cache', 'toggle'], respect_strong_etag: ['Respect strong ETags', 'toggle'],
  security_level: ['Security level', LEVELS], browser_check: ['Browser integrity check', 'toggle'], email_obfuscation: ['Hide email addresses', 'toggle'], disable_security: ['Turn security features off', 'on'],
  ssl: ['Encryption to your server', [['off', 'Off'], ['flexible', 'Flexible'], ['full', 'Full'], ['strict', 'Full (strict)'], ['origin_pull', 'Strict, always HTTPS']]], automatic_https_rewrites: ['Automatic HTTPS rewrites', 'toggle'], opportunistic_encryption: ['Opportunistic encryption', 'toggle'],
  rocket_loader: ['Rocket Loader', 'toggle'], polish: ['Image compression (Polish)', [['off', 'Off'], ['lossless', 'Lossless'], ['lossy', 'Lossy']]], disable_performance: ['Turn speed features off', 'on'], disable_zaraz: ['Turn Zaraz off', 'on'], disable_apps: ['Turn Cloudflare Apps off', 'on'],
  host_header_override: ['Host header', 'text'], resolve_override: ['Use another server', 'text'], ip_geolocation: ['Send the country to your server', 'toggle'], true_client_ip_header: ['Send True-Client-IP', 'toggle'], origin_error_page_pass_thru: ['Show error pages of your server', 'toggle'], response_buffering: ['Response buffering', 'toggle'],
};
const labelOf = (id: string) => SETTINGS[id]?.[0] ?? (id[0].toUpperCase() + id.slice(1)).replace(/_/g, ' ');
const start = (id: string): Setting => {
  const kind = SETTINGS[id][1];
  return kind === 'on' ? { id } : { id, value: kind === 'redirect' ? { url: '', status_code: 301 } : kind === 'toggle' ? 'on' : kind === 'number' ? 7200 : Array.isArray(kind) ? kind[0][0] : '' };
};
function tell({ id, value }: Setting): string {
  if (value === undefined || value === null) return labelOf(id);
  const kind = SETTINGS[id]?.[1];
  const redirect = kind === 'redirect' ? (value as { url: string; status_code: number }) : null;
  return `${labelOf(id)}${redirect ? ` ${redirect.url} (${redirect.status_code})` : `: ${Array.isArray(kind) ? kind.find(([v]) => v === value)?.[1] ?? value : typeof value === 'object' ? JSON.stringify(value) : value}`}`;
}

function PageRules({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/pagerules`;
  const key = ['pagerules', zone.id];
  const query = useApi(key, () => get<PageRule[]>(path, { order: 'priority', direction: 'desc' }));
  const [editing, setEditing] = useState<PageRule | 'new' | null>(null);
  const toggle = useAction((r: PageRule) => call({ method: 'PATCH', path: `${path}/${enc(r.id)}`, body: { status: r.status === 'active' ? 'disabled' : 'active' } }), { success: (r) => `Page rule is ${r.status === 'active' ? 'off' : 'on'}`, refresh: [key], needs: 'Page Rules' });
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Page rule deleted', refresh: [key], needs: 'Page Rules' });
  const add = <Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> Add page rule</Button>;
  return (
    <Card title={<><h2>Page rules</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} needs="Page Rules">
        {(rules) => rules.length === 0 ? <Empty title="No page rules yet" action={add}>Page rules change settings for matching addresses. Cloudflare suggests redirects, cache rules and settings by URL for anything new.</Empty> : (
          <>
            <table className="rule-table">
              <thead><tr><th>Priority</th><th>Address</th><th>Settings</th><th>On</th><th><span className="sr">Change</span></th></tr></thead>
              <tbody>
                {rules.map((r) => {
                  const target = r.targets[0]?.constraint?.value ?? r.id;
                  return (
                    <tr key={r.id} data-off={r.status !== 'active' || undefined}>
                      <td className="muted">{r.priority}</td>
                      <td className="mono break">{target}</td>
                      <td className="break">{r.actions.map(tell).join(', ')}</td>
                      <td><Switch label={`Rule for ${target}`} checked={r.status === 'active'} disabled={toggle.isPending} onChange={() => toggle.mutate(r)} /></td>
                      <td className="end">
                        <IconButton label={`Edit rule for ${target}`} onClick={() => setEditing(r)}><Pencil size={15} /></IconButton>
                        <IconButton label={`Delete rule for ${target}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: 'Delete this page rule?', body: <><span className="mono">{target}</span><br />These addresses use the settings of the domain again.</>, action: 'Delete page rule' })) remove.mutate(r.id); }}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rules.length > 1 && <div className="table-foot"><span>If several rules match, only the one with the highest priority is used.</span></div>}
          </>
        )}
      </Async>
      {editing && <PageRuleDialog zone={zone} path={path} rule={editing === 'new' ? undefined : editing} highest={Math.max(0, ...(query.data ?? []).map((r) => r.priority))} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function PageRuleDialog({ zone, path, rule, highest, onClose }: { zone: Zone; path: string; rule?: PageRule; highest: number; onClose: () => void }) {
  // Which settings exist depends on the plan. If the list does not load, all of them are offered.
  const offered = useApi(['pagerule-settings', zone.id], () => get<{ id: string }[]>(`${path}/settings`));
  const [address, setAddress] = useState(rule?.targets[0]?.constraint?.value ?? `${zone.name}/*`);
  const [priority, setPriority] = useState(String(rule?.priority ?? highest + 1));
  const [settings, setSettings] = useState<Setting[]>(rule?.actions ?? []);
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const save = useAction(async () => {
    const targets = [{ target: 'url', ...rule?.targets[0], constraint: { operator: 'matches', ...rule?.targets[0]?.constraint, value: address.trim() } }];
    const body = { targets, actions: settings, priority: Number(priority) };
    if (!rule) return call({ method: 'POST', path, body: { ...body, status: 'active' } });
    const now = await get<PageRule>(`${path}/${enc(rule.id)}`);
    if (now.modified_on !== rule.modified_on) throw new Error('This page rule was changed elsewhere after you opened it. Close this window and open the rule again, so that the other change is not lost.');
    return call({ method: 'PATCH', path: `${path}/${enc(rule.id)}`, body });
  }, { success: rule ? 'Page rule saved' : 'Page rule added', refresh: [['pagerules', zone.id]], onDone: onClose, needs: 'Page Rules', inline: true });

  const submit = () => {
    const empty = settings.find((s) => s.value === '' || (s.id === 'forwarding_url' && !(s.value as { url: string }).url.trim()));
    const number = settings.find((s) => SETTINGS[s.id]?.[1] === 'number' && !Number.isInteger(s.value));
    const problem = !address.trim() ? 'Enter an address.' : !settings.length ? 'Add at least one setting.' : empty ? `Enter a value for ${labelOf(empty.id)}.` : number ? `${labelOf(number.id)} must be a whole number.` : !/^[1-9]\d*$/.test(priority) ? 'Priority must be a whole number from 1.' : '';
    setError(problem);
    setTries(tries + 1);
    if (!problem) save.mutate();
  };
  const change = (id: string, value: unknown) => setSettings(settings.map((s) => (s.id === id ? { ...s, value } : s)));
  const free = Object.keys(SETTINGS).filter((id) => !settings.some((s) => s.id === id) && (!offered.data || offered.data.some((o) => o.id === id)));
  return (
    <Dialog wide title={rule ? 'Edit page rule' : 'Add page rule'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{rule ? 'Save page rule' : 'Add page rule'}</Button></>}>
      <div className="page-rule-head">
        <Field label="Address" hint="* stands for any text"><input className="mono" value={address} spellCheck={false} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label="Priority" hint="Highest wins"><input value={priority} inputMode="numeric" onChange={(e) => setPriority(e.target.value)} /></Field>
      </div>
      <section className="rule-part">
        <h3>Settings</h3>
        {settings.map((s) => (
          <div className="page-setting" key={s.id}>
            <span>{labelOf(s.id)}</span>
            <SettingInput setting={s} onChange={(value) => change(s.id, value)} />
            <IconButton label={`Remove ${labelOf(s.id)}`} onClick={() => setSettings(settings.filter((x) => x !== s))}><X size={15} /></IconButton>
          </div>
        ))}
        <select aria-label="Add a setting" className="rule-add" value="" onChange={(e) => setSettings([...settings, start(e.target.value)])}>
          <option value="">Add a setting</option>
          {free.map((id) => <option key={id} value={id}>{labelOf(id)}</option>)}
        </select>
      </section>
      <FormError error={error || save.error} attempt={tries} />
    </Dialog>
  );
}

function SettingInput({ setting: { id, value }, onChange }: { setting: Setting; onChange: (value: unknown) => void }) {
  const kind = SETTINGS[id]?.[1], label = labelOf(id);
  if (kind === 'on') return <span className="muted">On</span>;
  if (kind === 'toggle') return <Switch label={label} checked={value === 'on'} onChange={(on) => onChange(on ? 'on' : 'off')} />;
  if (kind === 'number') return <input aria-label={label} inputMode="numeric" value={String(value)} onChange={(e) => onChange(/^\d+$/.test(e.target.value.trim()) ? Number(e.target.value) : e.target.value)} />;
  if (kind === 'text') return <input aria-label={label} value={String(value)} spellCheck={false} onChange={(e) => onChange(e.target.value)} />;
  if (kind === 'redirect') {
    const to = value as { url: string; status_code: number };
    return (
      <div className="row">
        <input aria-label={label} value={to.url} placeholder="https://www.example.com/$1" spellCheck={false} onChange={(e) => onChange({ ...to, url: e.target.value })} />
        <select aria-label="Type of redirect" value={to.status_code} onChange={(e) => onChange({ ...to, status_code: Number(e.target.value) })}><option value={301}>301 permanent</option><option value={302}>302 temporary</option></select>
      </div>
    );
  }
  if (Array.isArray(kind)) {
    return (
      <select aria-label={label} value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {!kind.some(([v]) => v === value) && <option>{String(value)}</option>}
        {kind.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    );
  }
  return <span className="mono muted break">{JSON.stringify(value)}</span>;
}

/* ---------- Managed headers ---------- */

interface ManagedHeader {
  id: string;
  enabled: boolean;
  /** Another one that is on does not allow this one. */
  has_conflict?: boolean;
  conflicts_with?: string[];
}
type HeaderPart = 'managed_request_headers' | 'managed_response_headers';

const HEADER_PARTS: [HeaderPart, string][] = [['managed_response_headers', 'Response headers'], ['managed_request_headers', 'Request headers']];
const HEADERS: Record<string, [label: string, help: string]> = {
  add_security_headers: ['Add security headers', 'Browsers no longer guess file types, no longer show your pages inside other sites, and tell other sites less about where a visitor came from.'],
  'remove_x-powered-by_header': ['Remove X-Powered-By', 'Hides which software your server runs.'],
  add_visitor_location_headers: ['Add the visitor’s location', 'City, region, country, postal code, coordinates and time zone.'],
  add_true_client_ip_headers: ['Add True-Client-IP', 'The visitor’s IP address in one more header, for servers that look for it there.'],
  remove_visitor_ip_headers: ['Remove the visitor’s IP address', 'Your server no longer learns the IP address of visitors.'],
  add_bot_protection_headers: ['Add the bot score', 'How likely it is that a bot sent the request, and whether it is a verified bot.'],
  add_client_certificate_headers: ['Add the client certificate', 'Details of the certificate that the visitor’s device showed (mTLS).'],
  add_waf_credential_check_status_header: ['Add the check for leaked passwords', 'Says when somebody signs in with a password that is known from a leak.'],
  add_waf_content_scan_status_header: ['Add the scan of uploads', 'Says whether Cloudflare found malware in an uploaded file.'],
};
const headerName = (id: string) => HEADERS[id]?.[0] ?? id;

function ManagedHeaders({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/managed_headers`;
  const key = ['managed-headers', zone.id];
  const query = useApi(key, () => get<Partial<Record<HeaderPart, ManagedHeader[]>>>(path));
  // Cloudflare leaves everything alone that is not sent.
  const save = useAction(({ part, id, enabled }: { part: HeaderPart; id: string; enabled: boolean }) => call({ method: 'PATCH', path, body: { [part]: [{ id, enabled }] } }), {
    success: ({ id, enabled }) => `${headerName(id)} is ${enabled ? 'on' : 'off'}`, refresh: [key], needs: 'Managed headers',
  });
  return (
    <Async query={query} needs="Managed headers">
      {(all) => {
        const on = new Set(HEADER_PARTS.flatMap(([part]) => all[part] ?? []).filter((h) => h.enabled).map((h) => h.id));
        const parts = HEADER_PARTS.filter(([part]) => all[part]?.length);
        if (!parts.length) return <Card title="Managed headers"><Empty title="No managed headers">Cloudflare offers none for the plan of this domain.</Empty></Card>;
        return (
          <div className="stack">
            {parts.map(([part, title]) => (
              <Card key={part} title={title}>
                {all[part]!.map((h) => {
                  const blocked = !h.enabled && h.has_conflict, others = h.conflicts_with?.filter((id) => on.has(id)) ?? [];
                  return (
                    <div className="setting" key={h.id}>
                      <div className="grow">
                        <h3>{headerName(h.id)}</h3>
                        {HEADERS[h.id] && <p>{HEADERS[h.id][1]}</p>}
                        {blocked && <p className="why">{others.length ? `Turn off “${others.map(headerName).join('” and “')}” first.` : 'This does not work together with something else that is on.'}</p>}
                      </div>
                      <Switch label={headerName(h.id)} checked={save.isPending && save.variables.id === h.id ? save.variables.enabled : h.enabled} disabled={save.isPending || blocked} onChange={(enabled) => save.mutate({ part, id: h.id, enabled })} />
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
