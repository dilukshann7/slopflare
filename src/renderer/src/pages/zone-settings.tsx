import { Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { call, CfError, get, useAction, useApi } from '../lib/api';
import { ago, lines, ttl } from '../lib/format';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { ask, Button, Card, ErrorBox, Field, Segmented, Switch } from '../ui/kit';
import { WordPress } from './domain-settings';
import { TransformedPictures } from './images-transform';
import { CacheLine } from './zone-cache';
import './zone.css';

export interface Setting {
  id: string;
  value: unknown;
  editable?: boolean;
  modified_on?: string | null;
  time_remaining?: number;
}

export interface SettingDef {
  id: string;
  label: string;
  help: string;
  /** Left out for plain on/off settings. */
  options?: [string | number, string][];
  /** Below the zone, for settings that have an endpoint of their own. */
  path?: string;
  /** Smallest plan that may change it. */
  plan?: 'Pro' | 'Enterprise';
  /** Cloudflare bills its use. */
  paid?: boolean;
  /** Asked before a change. Returns nothing if the new value is harmless. */
  warn?: (next: string | number, zone: Zone) => { title: string; body: ReactNode; action: string; safe?: boolean } | undefined;
  /** Settings that Cloudflare changes along with this one. */
  also?: string[];
}

const settingKey = (zone: Zone, id: string) => ['setting', zone.id, id];

export function useSetting(zone: Zone, id: string, path = `settings/${id}`) {
  return useApi(settingKey(zone, id), async () => {
    try {
      return await get<Setting>(`/zones/${zone.id}/${path}`);
    } catch (error) {
      // Cloudflare has no value for cache settings that were never changed.
      if (error instanceof CfError && error.errors.some((e) => e.code === 1142)) return { id, value: 'off' } as Setting;
      throw error;
    }
  });
}

export function useSaveSetting(zone: Zone, { id, label, path = `settings/${id}`, also = [] }: Pick<SettingDef, 'id' | 'label' | 'path' | 'also'>) {
  return useAction((value: unknown) => call({ method: 'PATCH', path: `/zones/${zone.id}/${path}`, body: { value } }), {
    success: `${label} updated`,
    refresh: [id, ...also].map((s) => settingKey(zone, s)), needs: 'Zone Settings' });
}

/** One setting with its control. `blocked` says why it cannot be used right now. */
export function SettingRow({ zone, def, blocked, children }: { zone: Zone; def: SettingDef; blocked?: string; children?: (setting: Setting) => ReactNode }) {
  const query = useSetting(zone, def.id, def.path);
  const save = useSaveSetting(zone, def);
  const value = save.isPending ? save.variables : query.data?.value;
  const locked = query.data?.editable === false;
  const disabled = !query.data || locked || save.isPending || !!blocked;
  const left = value === 'on' ? query.data?.time_remaining : undefined;

  const change = async (next: string | number) => {
    const question = def.warn?.(next, zone);
    if (!question || (await ask(question))) save.mutate(next);
  };

  return (
    <div className={`setting ${locked ? 'locked' : ''}`}>
      <div className="grow">
        <h3>{def.label}{def.paid && <span className="delta">Costs extra</span>}</h3>
        <p>{def.help}</p>
        {locked && <p className="why"><Lock size={12} /> {def.plan === 'Enterprise' ? 'Part of the Enterprise plan.' : def.plan ? `Part of the ${def.plan} plan and higher.` : 'Cloudflare does not allow changes for this domain.'}</p>}
        {!locked && blocked && <p className="why">{blocked}</p>}
        {!!left && left > 0 && <p className="why">Turns itself off {ago(Date.now() + left * 1000)}.</p>}
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this setting.' : query.error.message}</p>}
        {query.data && children?.(query.data)}
      </div>
      {def.options ? (
        <select aria-label={def.label} disabled={disabled} value={String(value ?? '')} onChange={(e) => change(def.options!.find(([v]) => String(v) === e.target.value)![0])}>
          {/* Values that only the API offers still have to be shown. */}
          {!def.options.some(([v]) => String(v) === String(value ?? '')) && <option value={String(value ?? '')}>{value === undefined || value === null ? '' : def.id === 'browser_cache_ttl' ? ttl(Number(value)) : String(value)}</option>}
          {def.options.map(([v, label]) => <option key={v} value={String(v)}>{label}</option>)}
        </select>
      ) : (
        <Switch label={def.label} checked={value === 'on' || value === 'zrt'} disabled={disabled} onChange={(on) => change(on ? 'on' : 'off')} />
      )}
    </div>
  );
}

/** Shows one explanation instead of an error in every row if the token cannot read settings at all. */
export function SettingsGate({ zone, probe, children }: { zone: Zone; probe: string; children: ReactNode }) {
  const query = useSetting(zone, probe);
  if (query.error?.denied) return <ErrorBox bare error={query.error} needs="Zone Settings Read" retry={() => query.refetch()} />;
  return children;
}

const Group = ({ zone, title, defs, children }: { zone: Zone; title: string; defs: SettingDef[]; children?: ReactNode }) => <Card title={title}>{defs.map((def) => <SettingRow key={def.id} zone={zone} def={def} />)}{children}</Card>;

/* ---------- Speed and network ---------- */

const PAGES: SettingDef[] = [
  { id: 'speed_brain', label: 'Speed Brain', help: 'Lets browsers load the page that a visitor will probably open next.' },
  { id: 'early_hints', label: 'Early Hints', help: 'Tells browsers which files a page needs while your server is still preparing it.' },
  { id: 'rocket_loader', label: 'Rocket Loader', help: 'Runs JavaScript after the page has been drawn. Some scripts stop working with it.' },
  { id: 'fonts', label: 'Cloudflare Fonts', help: 'Delivers Google Fonts from your own domain.' },
  { id: 'brotli', label: 'Brotli compression', help: 'Makes text files smaller for browsers that support Brotli.' },
];

const IMAGES: SettingDef[] = [
  { id: 'polish', label: 'Polish', help: 'Compresses images on their way to the visitor.', plan: 'Pro', options: [['off', 'Off'], ['lossless', 'Lossless'], ['lossy', 'Lossy']] },
  { id: 'webp', label: 'Convert to WebP', help: 'With Polish, sends WebP if it is smaller and the browser supports it.', plan: 'Pro' },
  { id: 'avif', label: 'Convert to AVIF', help: 'With Polish, sends AVIF if it is smaller and the browser supports it.', plan: 'Pro' },
];

const NETWORK: SettingDef[] = [
  { id: 'http2', label: 'HTTP/2', help: 'Loads many files over one connection.' },
  { id: 'http3', label: 'HTTP/3', help: 'Connects over QUIC, which is faster on unreliable networks.' },
  { id: '0rtt', label: '0-RTT connection resumption', help: 'Returning visitors connect faster. Someone on the network could repeat their first request.', also: ['tls_1_3'] },
  { id: 'h2_prioritization', label: 'HTTP/2 prioritization', help: 'Sends the files that a page needs first before the others.', plan: 'Pro', options: [['off', 'Off'], ['on', 'On'], ['custom', 'Set by a Worker']] },
  { id: 'ipv6', label: 'IPv6', help: 'Makes proxied records reachable over IPv6.' },
  { id: 'websockets', label: 'WebSockets', help: 'Allows WebSocket connections to your server.' },
  { id: 'opportunistic_onion', label: 'Onion routing', help: 'Visitors with Tor Browser reach your site inside the Tor network.' },
];

const megabytes = [100, 125, 150, 175, 200, 225, 250, 275, 300, 325, 350, 375, 400, 425, 450, 475, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
const ORIGIN: SettingDef[] = [
  { id: 'max_upload', label: 'Maximum upload size', help: 'Larger requests are refused. Free and Pro allow 100 MB, Business 200 MB.', options: megabytes.map((m) => [m, m < 1000 ? `${m} MB` : `${m / 1000} GB`]) },
  { id: 'origin_max_http_version', label: 'HTTP version to your server', help: 'The newest version that Cloudflare tries.', options: [['1', 'HTTP/1.1'], ['2', 'HTTP/2']] },
  { id: 'ip_geolocation', label: 'IP geolocation', help: 'Adds the visitor’s country to requests, in the CF-IPCountry header.' },
  { id: 'pseudo_ipv4', label: 'Pseudo IPv4', help: 'Gives visitors with IPv6 a made-up IPv4 address, for servers that need one.', options: [['off', 'Off'], ['add_header', 'Add a header'], ['overwrite_header', 'Replace the address']] },
  { id: 'response_buffering', label: 'Response buffering', help: 'Waits for the whole answer of your server before sending it on.', plan: 'Enterprise' },
  { id: 'true_client_ip_header', label: 'True-Client-IP header', help: 'Adds the visitor’s IP address in this header as well.', plan: 'Enterprise' },
];

export function Speed({ zone }: { zone: Zone }) {
  return (
    <SettingsGate zone={zone} probe="http3">
      <div className="zone-columns">
        <div className="stack">
          <Group zone={zone} title="Faster pages" defs={PAGES} />
          <Group zone={zone} title="Images" defs={IMAGES}><TransformedPictures zone={zone} /></Group>
          <WordPress zone={zone} />
          <p className="ai-quiet">Hotlink protection, hidden email addresses and the checks of visitors are under Security. <button type="button" className="link go" onClick={() => go('zones', zone.id, 'security', 'settings')}>Open the security settings</button></p>
        </div>
        <div className="stack">
          <Group zone={zone} title="Visitors’ connections" defs={NETWORK} />
          <Group zone={zone} title="Requests to your server" defs={ORIGIN} />
        </div>
      </div>
    </SettingsGate>
  );
}

/* ---------- Caching ---------- */

const BROWSER_TTL = [0, 1800, 3600, 7200, 14_400, 28_800, 86_400, 172_800, 604_800, 2_678_400, 31_536_000];

export const DEVELOPMENT: SettingDef = { id: 'development_mode', label: 'Development mode', help: 'Skips the cache for three hours, so that changes on your server show at once.' };

const CACHE: SettingDef[] = [
  DEVELOPMENT,
  { id: 'cache_level', label: 'Caching level', help: 'Which copy a visitor gets when the address contains a query string.', options: [['basic', 'No query string'], ['simplified', 'Ignore query string'], ['aggressive', 'Standard']] },
  { id: 'browser_cache_ttl', label: 'Browser cache time', help: 'How long browsers keep files. A longer time from your server wins.', options: BROWSER_TTL.map((s) => [s, s ? ttl(s) : 'As your server says']) },
  { id: 'always_online', label: 'Always Online', help: 'Shows a copy from the Internet Archive while your server is down.' },
  { id: 'sort_query_string_for_cache', label: 'Query string sort', help: 'Treats addresses as the same file if only the order of their parameters differs.', plan: 'Enterprise' },
];

const TIERED: SettingDef = { id: 'tiered_caching', path: 'argo/tiered_caching', label: 'Tiered Cache', help: 'Data centers ask each other for a file before they ask your server.' };
const SMART: SettingDef = { id: 'tiered_cache_smart_topology_enable', path: 'cache/tiered_cache_smart_topology_enable', label: 'Smart topology', help: 'Sends those requests through the data center with the best connection to your server.' };
const REGIONAL: SettingDef = { id: 'regional_tiered_cache', path: 'cache/regional_tiered_cache', label: 'Regional tiers', help: 'Asks a data center in the same region first. Good for visitors all over the world.', plan: 'Enterprise' };
const RESERVE: SettingDef = {
  id: 'cache_reserve', path: 'cache/cache_reserve', label: 'Cache Reserve', help: 'Stores files permanently, so that your server is asked for them less often.', paid: true,
  warn: (next) => next === 'on'
    ? { title: 'Turn on Cache Reserve?', body: 'Cloudflare bills this by the amount stored and by the number of reads and writes. It needs a paid Cache Reserve subscription, which you can only start in the dashboard.', action: 'Turn on and accept the cost' }
    : { title: 'Turn off Cache Reserve?', body: 'More requests go to your server again. Files that are already stored stay there, and keep costing, until they expire or you delete them.', action: 'Turn off' },
};
const ARGO: SettingDef = {
  id: 'smart_routing', path: 'argo/smart_routing', label: 'Argo Smart Routing', help: 'Finds the fastest path between Cloudflare and your server.', paid: true,
  warn: (next) => next === 'on' ? { title: 'Turn on Argo Smart Routing?', body: 'Cloudflare bills Argo as an extra, and the bill grows with your traffic. It has to be part of your subscription, which you can only change in the dashboard.', action: 'Turn on and accept the cost' } : undefined,
};

interface Clearing {
  state: 'In-progress' | 'Completed';
  start_ts: string;
}

/** Offered once Cache Reserve has been used and is off, because its files go on costing money. */
function ClearReserve({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/cache/cache_reserve_clear`;
  const key = ['cache-reserve-clear', zone.id];
  const query = useApi(key, () => get<Clearing>(path).catch((error) => {
    if (error instanceof CfError && error.errors.some((e) => e.code === 1142)) return null;
    throw error;
  }));
  const clear = useAction(() => call({ method: 'POST', path }), { success: 'Cloudflare is deleting the stored files', refresh: [key], needs: 'Zone Settings' });
  if (query.data === undefined) return null;
  if (query.data?.state === 'In-progress') return <p className="why">Cloudflare has been deleting the stored files since {ago(query.data.start_ts)}. This can take a day.</p>;
  return (
    <button className="link go small" disabled={clear.isPending} onClick={async () => {
      if (await ask({ title: 'Delete all files in Cache Reserve?', body: 'This cannot be undone or stopped, and can take a day. You cannot turn on Cache Reserve while it runs.', action: 'Delete stored files' })) clear.mutate();
    }}>Delete stored files</button>
  );
}

type Purge = 'files' | 'hosts' | 'prefixes' | 'tags';
const PURGE: Record<Purge, { label: string; placeholder: string }> = {
  files: { label: 'URLs, one per line', placeholder: 'https://example.com/logo.png' },
  hosts: { label: 'Hostnames, one per line', placeholder: 'images.example.com' },
  prefixes: { label: 'Prefixes without https://, one per line', placeholder: 'example.com/blog' },
  tags: { label: 'Cache tags, one per line', placeholder: 'product-42' },
};
/** Accepted by Cloudflare in one purge request on every plan. */
const PURGE_BATCH = 30;
/** What happens to the copies. Both take the same choices, and count towards the same limits. */
type Way = 'purge' | 'check';
const WAYS: Record<Way, { path: string; about: string; one: string; many: (n: number) => string; all: string; done: string; allDone: string; ask: (zone: string) => { title: string; body: string; action: string; safe?: boolean } }> = {
  purge: {
    path: 'purge_cache', about: 'The copies are deleted. Your server sends every file again. Choose this if nobody may see the old content any more.',
    one: 'Purge', many: (n) => `Purge ${n} entries`, all: 'Purge everything', done: 'Purged. New copies are fetched on the next request.', allDone: 'The whole cache was purged',
    ask: (zone) => ({ title: `Purge everything for ${zone}?`, body: 'Every cached file is removed. Your server gets all the traffic until the cache fills again.', action: 'Purge everything' }),
  },
  check: {
    path: 'invalidate_cache', about: 'The copies stay. With the next request, Cloudflare asks your server whether each one is still right, and only loads what changed. Your server has to send ETag or Last-Modified. While it does not answer, visitors can still get the old copy.',
    one: 'Mark as outdated', many: (n) => `Mark ${n} entries as outdated`, all: 'Mark everything as outdated', done: 'Marked. Cloudflare asks your server with the next request.', allDone: 'Everything in the cache is marked as outdated',
    ask: (zone) => ({ title: `Mark everything of ${zone} as outdated?`, body: 'With the next request for each file, Cloudflare asks your server whether its copy is still right. That makes many small requests to your server for a while.', action: 'Mark everything as outdated', safe: true }),
  },
};

export function Caching({ zone }: { zone: Zone }) {
  const [kind, setKind] = useState<Purge>('files');
  const [text, setText] = useState('');
  const [way, setWay] = useState<Way>('purge'), words = WAYS[way], pathOf = (w: Way) => `/zones/${zone.id}/${WAYS[w].path}`;
  // A comma can be part of a URL.
  const items = kind === 'files' || kind === 'prefixes' ? [...new Set(text.split('\n').map((s) => s.trim()).filter(Boolean))] : lines(text);
  const tiered = useSetting(zone, TIERED.id, TIERED.path);
  const purge = useAction(
    async (w: Way) => {
      for (let i = 0; i < items.length; i += PURGE_BATCH) await call({ method: 'POST', path: pathOf(w), body: { [kind]: items.slice(i, i + PURGE_BATCH) } });
    },
    { success: (w) => WAYS[w].done, onDone: () => setText(''), needs: 'Cache Purge' },
  );
  const purgeAll = useAction((w: Way) => call({ method: 'POST', path: pathOf(w), body: { purge_everything: true } }), { success: (w) => WAYS[w].allDone, needs: 'Cache Purge' });
  return (
    <div className="stack">
      <CacheLine zone={zone} />
      <div className="zone-columns">
        <div className="stack">
          <Card title="Refresh the cache" pad>
            <form className="stack" onSubmit={(e) => { e.preventDefault(); purge.mutate(way); }}>
              <div className="stack tight">
                <Segmented label="What happens to the copies" value={way} onChange={setWay} options={[['purge', 'Delete copies'], ['check', 'Check them again']]} />
                <p className="small muted">{words.about}</p>
              </div>
              <Segmented label="Which copies" value={kind} onChange={setKind} options={[['files', 'URL'], ['hosts', 'Hostname'], ['prefixes', 'Prefix'], ['tags', 'Tag']]} />
              <Field label={PURGE[kind].label}><textarea rows={5} value={text} placeholder={PURGE[kind].placeholder} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
              <div className="row between wrap">
                <Button type="submit" kind="primary" disabled={!items.length} busy={purge.isPending}>{items.length > 1 ? words.many(items.length) : words.one}</Button>
                <Button kind={way === 'purge' ? 'danger' : undefined} busy={purgeAll.isPending} onClick={async () => { if (await ask(words.ask(zone.name))) purgeAll.mutate(way); }}>{words.all}</Button>
              </div>
            </form>
          </Card>
          <Card title="Between Cloudflare and your server">
            <SettingRow zone={zone} def={TIERED} />
            <SettingRow zone={zone} def={SMART} blocked={tiered.data?.value === 'off' ? 'Turn on Tiered Cache first.' : undefined} />
            {/enterprise/i.test(zone.plan.name) && <SettingRow zone={zone} def={REGIONAL} blocked={tiered.data?.value === 'off' ? 'Turn on Tiered Cache first.' : undefined} />}
            <SettingRow zone={zone} def={RESERVE}>{(s) => s.value === 'off' && s.modified_on && <ClearReserve zone={zone} />}</SettingRow>
            <SettingRow zone={zone} def={ARGO} />
          </Card>
        </div>
        <SettingsGate zone={zone} probe="cache_level"><Group zone={zone} title="Cache settings" defs={CACHE} /></SettingsGate>
      </div>
    </div>
  );
}
