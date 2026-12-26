import { Activity, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, get, graphql, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { ANALYTICS, compares, delta, deltaNote, figures, today } from '../lib/data-metrics';
import { ago, bytes, num } from '../lib/format';
import { hasOwn, monthSoFar, originList, overviewName, PRICES, SOURCE_NAMES, sourceName, sourceProblem, sourcesBody, sourcesOf, type Sources, type TransformConfig } from '../lib/images';
import { course, pct, pointNames, pointNote, rangeOf, share, split, top, total, type Range, type RangeId } from '../lib/ranges';
import { changedSince } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, Field, SearchBox } from '../ui/kit';
import { Choices } from '../ui/steps';
import { Trend, Trends } from '../ui/trend';
import { EditDialog, exact, Toggle } from './media-parts';
import { Web } from './moving-parts';
import { Allowance, Remarks } from './stores';

const NEEDS = 'Zone Settings', GUIDE = 'https://developers.cloudflare.com/images/optimization/transformations/sources/';
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);

/** Pictures from elsewhere that Cloudflare makes smaller or converts on their way: what is free, what was used, and which domains do it. */
export function Transformations() {
  const [range, setRange] = useRange('images', '7d');
  return (
    <div className="stack">
      <Month />
      <TransformingDomains />
      <div className="row wrap between md-head"><h2>What was transformed</h2><RangePicker value={range} onChange={setRange} /></div>
      <Usage range={range} />
    </div>
  );
}

function Month() {
  const account = useAccount(), query = useApi(['images-unique', account.id], async () => {
    const data = await figures<{ days: { date: string; transformations: number }[] }>(account.id, `query UniqueTransformations($account: string!, $since: Date!, $until: Date!) {
      viewer { accounts(filter: { accountTag: $account }) { days: imagesUniqueTransformationsAccumulatedSinceStartOfMonth(limit: 100, filter: { date_geq: $since, date_leq: $until }) { date transformations } } }
    }`, { since: `${today().slice(0, 8)}01`, until: today() });
    return monthSoFar(data?.days ?? []);
  });
  return (
    <Figures query={query} what="how many transformations you have used" needs={ANALYTICS}>
      {({ used }) => (
        <>
          <div className="md-half">
            <Allowance label="Unique transformations this month" value={used} free={PRICES.transformations} per="a month" plan="Free:" format={exact} />
            <Tile label="Left this month without costs" value={exact(Math.max(0, PRICES.transformations - used))} note="One picture in one size counts once a month, no matter how often it is seen" />
          </div>
          {used >= PRICES.transformations ? <div className="note-box md-warn"><Activity size={16} /><div>The free part of this month is used up. On the free plan, sizes that are new now fail with error 9422, and sizes from before still work. With Images Paid, 1,000 more cost {usd(PRICES.perThousand)}.</div></div>
            : <Remarks>On the free plan, new sizes fail when the free part is used up. With Images Paid, 1,000 more cost {usd(PRICES.perThousand)}.</Remarks>}
        </>
      )}
    </Figures>
  );
}

/* ---------- Domains ---------- */

interface State { cf_zone_tag: string; value: string; editable?: boolean; modified_on?: string | null }
export const configKey = (zone: string) => ['transformations', zone];
const configPath = (zone: string) => `/zones/${zone}/settings/transformations_config`, loadConfig = async (zone: string) => (await get<{ value?: TransformConfig }>(configPath(zone))).value ?? {};
const useConfig = (zone: string, enabled = true) => useApi(configKey(zone), () => loadConfig(zone), { enabled });
const SHOWN = 20;

function TransformingDomains() {
  const account = useAccount(), zones = useZones(), states = useApi(['transformations-overview', account.id], async () => (await get<State[]>(`/accounts/${account.id}/settings/transformations`)) ?? []);
  const [text, setText] = useState(''), [all, setAll] = useState(false), [open, setOpen] = useState<Zone | null>(null);
  return (
    <Card title="Domains" actions={(zones.data?.length ?? 0) > 6 && <SearchBox value={text} onChange={setText} placeholder="Filter" />}>
      <Async query={zones} needs="Zone Read" rows={4}>
        {(list) => {
          const stateOf = (z: Zone) => states.data?.find((s) => s.cf_zone_tag === z.id), found = list.filter((z) => z.name.includes(text.trim().toLowerCase())), shown = all ? found : found.slice(0, SHOWN);
          // The ones that do something come first.
          const sorted = [...shown].sort((a, b) => Number((stateOf(b)?.value ?? 'off') !== 'off') - Number((stateOf(a)?.value ?? 'off') !== 'off'));
          return !list.length ? <Empty title="No domains yet" action={<Button onClick={() => go('zones')}>Open domains</Button>}>Transformations work on the addresses of a domain that is on Cloudflare.</Empty> : !found.length ? <Empty title="No domain fits" /> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Domain</th><th>Transformations</th><th>Pictures from</th><th>Changed</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>{sorted.map((z) => <DomainRow key={z.id} zone={z} state={stateOf(z)} known={!states.isPending} onChange={() => setOpen(z)} />)}</tbody>
                </table>
              </div>
              {found.length > SHOWN && <div className="table-foot"><span>{num(shown.length)} of {num(found.length)} domains</span><Button onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</Button></div>}
            </>
          );
        }}
      </Async>
      {open && <SourcesDialog zone={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}
function DomainRow({ zone, state, known, onChange }: { zone: Zone; state?: State; known: boolean; onChange: () => void }) {
  const on = !!state && state.value !== 'off', { data: config } = useConfig(zone.id, on), kind = config && sourcesOf(config);
  return (
    <tr>
      <td><button type="button" className="link" onClick={() => go('zones', zone.id, 'speed')}>{zone.name}</button></td>
      <td>{state ? <Badge status={on ? 'active' : 'off'} label={on ? 'On' : 'Off'} /> : <span className="faint">{known ? 'Unknown' : '\u2026'}</span>}</td>
      <td><div className="cell">{!on ? <span className="faint">{'\u2013'}</span> : kind === 'list' ? originList(config!.allowed_origins).join(', ') : kind ? SOURCE_NAMES[kind] : overviewName(state.value).replace('On, a', 'A').replace(/^On$/, '\u2026')}</div></td>
      <td>{state?.modified_on ? ago(state.modified_on) : <span className="faint">{'\u2013'}</span>}</td>
      <td className="end"><Button disabled={state?.editable === false} title={state?.editable === false ? 'Your plan or your token does not allow this' : undefined} aria-label={`Change transformations of ${zone.name}`} onClick={onChange}><Pencil size={14} /> Change</Button></td>
    </tr>
  );
}

/** Loads the settings of the domain first, so that nothing is overwritten unseen. */
export function SourcesDialog({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  const query = useConfig(zone.id);
  if (query.data) return <SourcesForm zone={zone} config={query.data} onClose={onClose} />;
  return <EditDialog title={`Transformations of ${zone.name}`} action="Save" needs={NEEDS} success="" refresh={[]} problem={() => 'The settings are not loaded yet.'} body={() => null} save={async () => {}} onClose={onClose}><Async query={query} bare needs={NEEDS} rows={3}>{() => null}</Async></EditDialog>;
}
function SourcesForm({ zone, config: given, onClose }: { zone: Zone; config: TransformConfig; onClose: () => void }) {
  const account = useAccount(), config = useOpened(given), before = sourcesOf(config), old = originList(config.allowed_origins).filter((o) => o !== '*');
  const [sources, setSources] = useState<Sources>(before), [list, setList] = useState(old.length ? old.join('\n') : `${zone.name}\n*.${zone.name}`), [c2pa, setC2pa] = useState(config.c2pa === 'on');
  const lacksOwn = sources === 'list' && !sourceProblem(list) && !hasOwn(list.split('\n').map((l) => l.trim().toLowerCase()), zone.name);
  return (
    <EditDialog
      wide title={`Transformations of ${zone.name}`} action="Save" needs={NEEDS} success="Transformations saved" refresh={[configKey(zone.id), ['transformations-overview', account.id], ['setting', zone.id, 'transformations']]} onClose={onClose}
      problem={() => (sources === 'list' ? sourceProblem(list) : null)} body={() => sourcesBody(config, sources, list, c2pa)}
      sure={async () => {
        if (sources === 'any' && before !== 'any') return ask({ title: 'Transform pictures from any website?', body: `Everybody can then use ${zone.name} to change pictures from other websites. Each one counts for your account. ${exact(PRICES.transformations)} a month are free, and with Images Paid 1,000 more cost ${usd(PRICES.perThousand)}.`, action: 'Allow any website' });
        if (sources === 'off' && before !== 'off') return ask({ title: `Turn off transformations of ${zone.name}?`, body: 'Pictures on your pages stop loading if their address starts with /cdn-cgi/image/.', action: 'Turn off' });
        if (before === 'any' && sources !== 'any') return ask({ title: 'Allow fewer websites?', body: 'Pictures from all other websites stop loading if a page asks for them through this domain.', action: 'Allow fewer' });
        return true;
      }}
      save={async (body) => {
        if (changedSince(config as object, await loadConfig(zone.id) as object, body.value, {})) throw new Error('These settings were changed elsewhere after you opened them, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
        await call({ method: 'PATCH', path: configPath(zone.id), body });
      }}
    >
      <Choices label="Which pictures may be transformed?" value={sources} onChange={setSources} options={[['off', SOURCE_NAMES.off, 'Addresses with /cdn-cgi/image/ do not work.'], ['own', SOURCE_NAMES.own, `Pictures on ${zone.name} and its subdomains.`], ['list', SOURCE_NAMES.list, 'Only pictures from websites on your list, such as your storage.'], ['any', SOURCE_NAMES.any, 'Everybody can use your domain for any picture. This can cost money.']]} />
      {sources === 'list' && <Field label="Websites" hint="One per line, such as images.example.net, *.example.net or example.net/shop. Add only websites that you trust: if one of them forwards to another website, that picture is allowed too."><textarea rows={4} value={list} spellCheck={false} onChange={(e) => setList(e.target.value)} /></Field>}
      {lacksOwn && <p className="small md-hint">Your own domain is not on the list. Its pictures are then not transformed any more.</p>}
      {sources !== 'off' && <Toggle label="Sign content credentials" text="Adds to the proof in a picture that Cloudflare changed its size, if the picture has such a proof." checked={c2pa} onChange={setC2pa} />}
      <p className="small"><Web to={GUIDE}>More about allowed websites</Web></p>
    </EditDialog>
  );
}

/* ---------- One domain, on its page ---------- */

interface Resized { sum: { requests: number; originalBytes: number; resizedBytes: number }; dimensions: { resizeError: string } }
/** Among the settings for pictures of a domain: where they may come from, and what was saved. */
export function TransformedPictures({ zone }: { zone: Zone }) {
  const config = useConfig(zone.id), [open, setOpen] = useState(false), kind = config.data && sourcesOf(config.data), on = !!kind && kind !== 'off';
  const query = useApi(['zone-transformed', zone.id], async () => {
    const { since, until } = rangeOf('7d');
    const data = await graphql<{ viewer: { zones: { sizes: Resized[] }[] } }>(`query ZonePictures($zone: string!, $since: Time!, $until: Time!) {
      viewer { zones(filter: { zoneTag: $zone }) { sizes: imageResizingRequests1mGroups(limit: 50, filter: { datetime_geq: $since, datetime_leq: $until }) { sum { requests originalBytes resizedBytes } dimensions { resizeError } } } }
    }`, { zone: zone.id, since, until });
    return data.viewer.zones[0]?.sizes ?? [];
  }, { enabled: on });
  const add = (key: 'requests' | 'originalBytes' | 'resizedBytes', list = query.data ?? []) => list.reduce((n, g) => n + g.sum[key], 0), wrong = (query.data ?? []).filter((g) => g.dimensions.resizeError), all = add('requests'), error = config.error;
  return (
    <div className="setting">
      <div className="grow">
        <h3>Image transformations</h3>
        <p>Resizes and converts pictures through addresses that start with /cdn-cgi/image/.</p>
        {kind && <p className="break">{kind === 'off' ? 'Off.' : <>On for {kind === 'list' ? originList(config.data!.allowed_origins).join(', ') : SOURCE_NAMES[kind].toLowerCase()}.</>}{on && query.data && (all ? <> In the last 7 days {plural(all, 'time')}, {bytes(add('resizedBytes'))} in place of {bytes(add('originalBytes'))}.{wrong.length > 0 && ` ${num(add('requests', wrong))} could not be made.`}</> : ' Not used in the last 7 days.')}</p>}
        {error && <p style={{ color: 'var(--bad-ink)' }}>{error.denied ? 'Your API token cannot read this setting.' : error.message}</p>}
      </div>
      <Button disabled={!config.data} aria-label="Change image transformations" onClick={() => setOpen(true)}>Change</Button>
      {open && <SourcesDialog zone={zone} onClose={() => setOpen(false)} />}
    </div>
  );
}

/* ---------- Figures ---------- */

const DATA = 'imagesTransformationsAdaptiveGroups', NO_ZONE = /^0*$/;
interface Group<K extends string> { sum: { requests: number; billableEventCount: number }; dimensions: Record<K, string> }
interface Answer { slots: Group<'slot' | 'requestSource'>[]; before: { sum: { requests: number } }[]; zones: Group<'zoneTag'>[]; hosts: Group<'originHost'>[]; sizes: Group<'transformation'>[]; workers: Group<'scriptName'>[] }

async function load(account: string, at: RangeId) {
  const range = rangeOf(at), { since, until, before, field } = range, compare = compares(range), now = 'datetime_geq: $since, datetime_leq: $until';
  const list = (dimension: string, more = '') => `${DATA}(limit: 30, filter: { ${now}${more} }, orderBy: [sum_requests_DESC]) { sum { requests billableEventCount } dimensions { ${dimension} } }`;
  const data = await figures<Answer>(account, `query Transformed($account: string!, $since: Time!, $until: Time!${compare ? ', $before: Time!' : ''}) {
    viewer { accounts(filter: { accountTag: $account }) {
      slots: ${DATA}(limit: 10000, filter: { ${now} }) { sum { requests billableEventCount } dimensions { slot: ${field} requestSource } }
      ${compare ? `before: ${DATA}(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { sum { requests } }` : ''}
      zones: ${list('zoneTag')}
      hosts: ${list('originHost', ', originHost_neq: ""')}
      sizes: ${list('transformation')}
      workers: ${list('scriptName', ', scriptName_neq: ""')}
    } }
  }`, { since, until, ...(compare && { before }) });
  return { range, slots: [], before: [], zones: [], hosts: [], sizes: [], workers: [], ...data } as Answer & { range: Range };
}

function Usage({ range: at }: { range: RangeId }) {
  const account = useAccount(), zones = useZones(), query = useApi(['images-transformed', account.id, at], () => load(account.id, at), { keep: true });
  const zoneOf = (id: string) => zones.data?.find((z) => z.id === id), of = (g: { sum: { requests: number } }) => g.sum.requests;
  return (
    <Async query={query} bare needs={ANALYTICS} rows={6}>
      {({ range, slots, before: [before], zones: domains, hosts, sizes, workers }) => {
        const slotOf = (g: Answer['slots'][number]) => g.dimensions.slot, points = pointNames(range), sum = slots.reduce((n, g) => n + of(g), 0), billed = course(range, slots, slotOf, (g) => g.sum.billableEventCount, 'sum');
        if (!sum) return <Card><Empty title="Nothing was transformed in this period">Turn it on for a domain above. Then an address such as /cdn-cgi/image/width=400/photo.jpg gives you the picture in a smaller size. <Web to="https://developers.cloudflare.com/images/optimization/transformations/overview/">How it works</Web></Empty></Card>;
        return (
          <div className="stack">
            <Trends><Trend title="Transformations" icon={Activity} value={num(sum)} delta={delta(range, sum, before?.sum.requests)} note={total(billed) > 0 ? `${pct(share(total(billed), sum))} of them can be billed` : deltaNote(range)} bars wide points={points} lines={split(range, slots, slotOf, (g) => sourceName(g.dimensions.requestSource), of)} /></Trends>
            <div className="md-half">
              <BarList title="Domains" items={top(domains, (g) => zoneOf(g.dimensions.zoneTag)?.name ?? (NO_ZONE.test(g.dimensions.zoneTag) ? 'Workers without a domain' : g.dimensions.zoneTag), of)} empty="No domain is known." />
              <BarList title="Sizes and formats" items={top(sizes, (g) => g.dimensions.transformation || 'Without a change', of)} empty="Nothing is known about them." />
              <BarList title="Websites the originals are on" items={top(hosts, (g) => g.dimensions.originHost, of)} empty="No website is known." />
              {workers.length > 0 && <BarList title="Workers" items={top(workers, (g) => g.dimensions.scriptName, of, (g) => g.dimensions.scriptName)} empty="" onPick={({ id }) => go('workers', id)} pickLabel="Open" />}
            </div>
            <Remarks>{pointNote(range)} Only transformations that Cloudflare really made count here. Pictures from the cache do not. Figures are estimates from samples, and not the numbers of your bill.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
