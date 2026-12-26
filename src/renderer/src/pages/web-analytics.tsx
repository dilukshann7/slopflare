import { ArrowUpRight, Clock, Eye, FileText, Gauge, Layers2, ServerCog } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, useApi } from '../lib/api';
import { ANALYTICS, deltaNote } from '../lib/data-metrics';
import { withFilter } from '../lib/filters';
import { num, percent } from '../lib/format';
import { course, finest, pointNames, pointNote, top, type Range } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { askView, filterFields, FIRST_VIEW, loadCulprits, loadLoads, loadSpeeds, loadVisits, milli, MOST, nameOf, pace, PERIODS, rankText, RANKS, rate, RATINGS, SETS, sharesOf, siteName, STEPS, VITALS, type Field, type Rank, type Speeds, type Sums, type View, type Vital, type VitalId } from '../lib/rum';
import { change } from '../lib/worker';
import { BarList } from '../ui/chart';
import { Figures, RangePicker, refused } from '../ui/figures';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, Empty, Segmented, Switch } from '../ui/kit';
import { allCountries } from '../ui/rule-editor';
import { Trend, Trends } from '../ui/trend';
import { AddSite, useSites, useView, type Change } from './web-site';
import './web-analytics.css';

const Sampled = ({ range, view }: { range: Range; view: View }) => <p className="small muted">{pointNote(range, true)} Cloudflare works these figures out from a sample, so they are estimates. {view.people ? 'Bots are left out.' : 'Bots are counted too.'}</p>;
const NoVisits = ({ view, site, onClear }: { view: View; site?: Row; onClear: () => void }) => (
  <Card><Empty title={view.filters.length ? 'No visit matches' : 'No visits in this period'} action={view.filters.length > 0 && <Button onClick={onClear}>Clear filters</Button>}>
    {view.filters.length ? 'Change the filters, or choose a longer period.' : site && !site.auto_install ? 'Visits are counted once the code of this site is on your pages. You find it in the settings of the site.' : 'Cloudflare adds the code by itself. Visits show up here a few minutes later.'}
  </Empty></Card>
);

/** The site, the time and the filters, which are the same in all three parts. */
function Part({ children }: { children: (props: { view: View; set: Change; sites: Row[]; site?: Row }) => ReactNode }) {
  const [view, set] = useView(), query = useSites(), sites = query.data?.rows ?? [], site = sites.find((s) => s.site_tag === view.site);
  if (query.data && !sites.length) return <Card><Empty title="No website is measured yet" action={<AddSite />}>Web Analytics counts visits and measures how fast your pages are for real people, without cookies.</Empty></Card>;
  return (
    <div className="stack">
      <div className="row wrap wa-tools">
        <select aria-label="Site" value={site ? view.site : ''} onChange={(e) => set({ site: e.target.value })}>
          <option value="">All sites</option>
          {sites.map((s) => <option key={s.site_tag} value={s.site_tag}>{siteName(s)}</option>)}
        </select>
        <RangePicker value={view.range} onChange={(range) => set({ range })} options={PERIODS} />
        <Filters fields={filterFields(allCountries())} value={view.filters} onChange={(filters) => set({ filters })} />
        <span className="wa-people"><Switch label="Without bots" checked={view.people} onChange={(people) => set({ people })} /> Without bots</span>
      </div>
      {children({ view: site ? view : { ...view, site: '' }, set, sites, site })}
    </div>
  );
}

/* ---------- Visits ---------- */

export const WebVisits = () => <Part>{(props) => <VisitFigures {...props} />}</Part>;

function VisitFigures({ view, set, sites, site }: { view: View; set: Change; sites: Row[]; site?: Row }) {
  const account = useAccount();
  const query = useApi(['web-visits', account.id, view], () => loadVisits(account.id, view), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, now: [all], before: [old], points, median: [half], speed }) => {
        if (!all?.count) return <NoVisits view={view} site={site} onClear={() => set({ filters: [] })} />;
        const names = pointNames(range), of = (f: (p: Sums) => number) => course(range, points, (p) => p.dimensions.time, f, 'sum'), load = milli(half?.quantiles.pageLoadTimeP50);
        return (
          <div className="stack">
            <Trends>
              <Trend title="Visits" icon={Eye} value={num(all.sum.visits)} delta={change(all.sum.visits, old?.sum.visits)} note={old ? deltaNote(range) : 'People who came from another site or directly'} bars points={names} lines={[{ name: 'Visits', values: of((p) => p.sum.visits) }]} />
              <Trend title="Page views" icon={FileText} value={num(all.count)} delta={change(all.count, old?.count)} note={all.sum.visits ? `${num(all.count / all.sum.visits)} pages per visit` : 'Every page that was opened'} bars points={names} lines={[{ name: 'Page views', values: of((p) => p.count) }]} />
              <Trend title="Page load time" icon={Gauge} value={load === null ? '\u2013' : pace(load)} note="Half of the page views were faster" format={pace} points={pointNames(finest(range))} lines={[{ name: 'Load time', values: course(finest(range), speed, (p) => p.dimensions.time, (p) => milli(p.quantiles.pageLoadTimeP50), 'last'), color: 'var(--series-2)' }]} />
            </Trends>
            <Lists view={view} set={set} sites={sites} />
            <Sampled range={range} view={view} />
          </div>
        );
      }}
    </Async>
  );
}

/** What was counted most, a few lists at a time. A click on a bar filters the page. */
function Lists({ view, set, sites }: { view: View; set: Change; sites: Row[] }) {
  const account = useAccount(), [shown, setShown] = useState(RANKS[0][0]);
  const everywhere = !view.site && sites.length > 1;
  const ranks: Rank[] = [...(everywhere && shown === 'what' ? [{ id: 'site', title: 'Page views by site', by: 'views' } as const] : []), ...RANKS.find(([id]) => id === shown)![2]];
  const query = useApi(['web-lists', account.id, view, ranks.map((r) => r.id)], async () => ({ ranks, found: await askView<Record<Field, (Sums & { dimensions: { value: string } })[]>>(account.id, 'WebLists', view, ({ now }) => Object.fromEntries(ranks.map((r) => [r.id, rankText(r, now)])) as Record<Field, string>) }), { keep: true });
  const pick = (field: Field, id: string) => (field === 'site' ? set({ site: id }) : set({ filters: withFilter(view.filters, { field, op: 'is', value: id }) }));
  return (
    <>
      <Segmented label="Lists" value={shown} onChange={setShown} options={RANKS.map(([id, label]) => [id, label])} />
      <Figures query={query} what="these lists">
        {(data) => (
          <div className={`bar-lists ${query.isPlaceholderData ? 'stale' : ''}`}>
            {data.ranks.map((r) => {
              const items = top(data.found[r.id], (g) => nameOf(r.id, g.dimensions.value ?? '', sites), (g) => (r.by === 'views' ? g.count : g.sum.visits), (g) => g.dimensions.value ?? '');
              return <BarList key={r.id} title={r.title} empty="Nothing was counted." items={items} onPick={({ id }) => id && pick(r.id, id)} />;
            })}
          </div>
        )}
      </Figures>
    </>
  );
}

/** Real visitors of one domain, as a part of its page. */
export function Visits({ site, period }: { site: Row; period: View['range'] }) {
  const [own, setOwn] = useState<View>({ ...FIRST_VIEW, site: site.site_tag }), view = { ...own, range: period }, [, setView] = useView();
  const set: Change = (next) => setOwn((old) => ({ ...old, ...next }));
  const open = (part: string) => { setView({ ...view }); go('web-analytics', part); };
  return (
    <div className="stack">
      <div className="row wrap wa-tools"><Filters fields={filterFields(allCountries())} value={view.filters} onChange={(filters) => set({ filters })} /><span className="wa-people"><Switch label="Without bots" checked={view.people} onChange={(people) => set({ people })} /> Without bots</span></div>
      <VisitFigures view={view} set={set} sites={[site]} site={site} />
      <Short view={view} onOpen={() => open('vitals')} />
    </div>
  );
}
/** The three vitals in short. They go away if Cloudflare does not answer: the page does not need them. */
function Short({ view, onOpen }: { view: View; onOpen: () => void }) {
  const query = useSpeeds(view), all = query.data?.all[0];
  if (!all?.count) return null;
  return <><div className="row between"><h2 className="zf-title">How fast your pages are</h2><Button onClick={onOpen}>See more</Button></div><VitalCards all={all} onPick={onOpen} /></>;
}

/* ---------- Core Web Vitals ---------- */

const useSpeeds = (view: View) => { const account = useAccount(); return useApi(['web-vitals', account.id, view], () => loadSpeeds(account.id, view), { keep: true }); };

function VitalCards({ all, open, onPick }: { all: Speeds['all'][number]; open?: VitalId; onPick: (id: VitalId) => void }) {
  return (
    <div className="wa-vitals">
      {VITALS.map((v) => {
        const value = all.quantiles[`${v.field}P75`], rating = rate(v, value), shares = sharesOf(all.sum, v.id), total = shares[0] + shares[1] + shares[2];
        return (
          <button key={v.id} type="button" className="card wa-vital" aria-pressed={open === undefined ? undefined : open === v.id} onClick={() => onPick(v.id)}>
            <span>{v.label}</span>
            <span className="amount"><b>{rating ? v.show(value) : '\u2013'}</b>{rating && <Badge status={RATINGS[rating][0]} label={RATINGS[rating][1]} />}</span>
            <span className="wa-share" aria-hidden>{total ? shares.map((n, i) => n > 0 && <i key={i} className={['', 'fair', 'poor'][i]} style={{ flexGrow: n }} />) : <i className="none" />}</span>
            <small>{total ? <><b>{percent(shares[0], total)}</b> of page views were good. Good is up to {v.limit}.</> : 'Not measured yet.'}</small>
          </button>
        );
      })}
    </div>
  );
}

export const WebVitals = () => <Part>{(props) => <VitalFigures {...props} />}</Part>;

function VitalFigures({ view, set, site }: { view: View; set: Change; site?: Row }) {
  const query = useSpeeds(view), [open, setOpen] = useState<VitalId>('lcp'), vital = VITALS.find((v) => v.id === open)!;
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, all: [all], before: [old], points }) => {
        if (!all?.count) return <NoVisits view={view} site={site} onClear={() => set({ filters: [] })} />;
        const names = pointNames(range), key = `${vital.field}P75`, value = all.quantiles[key], rating = rate(vital, value), timeOf = (p: Speeds['points'][number]) => p.dimensions.time;
        const lines = (['Good', 'Could be better', 'Poor'] as const).map((name, i) => ({ name, color: ['var(--good)', 'var(--warn)', 'var(--bad)'][i], values: course(range, points, timeOf, (p) => sharesOf(p.sum, vital.id)[i], 'sum') }));
        const parts = vital.parts.map(([field, label, about]) => ({ label, about, value: milli(all.quantiles[`${field}P75`]) }));
        return (
          <div className="stack">
            <VitalCards all={all} open={open} onPick={setOpen} />
            <div className="stack tight"><h2 className="zf-title">{vital.term}</h2><p className="muted">{vital.about}</p></div>
            <div className="wa-half">
              <Trend title={vital.label} icon={Clock} value={rating ? vital.show(value) : '\u2013'} delta={rating ? change(value, old?.quantiles[key]) : null} note={`Three out of four page views were ${vital.id === 'cls' ? 'this calm or calmer' : 'this fast or faster'}`} format={vital.show} points={pointNames(finest(range))} lines={[{ name: vital.label, values: course(finest(range), points, timeOf, (p) => (rate(vital, p.quantiles[key]) ? p.quantiles[key] : null), 'last'), color: 'var(--series-2)' }]} />
              <Trend title="Good page views" icon={Layers2} value={percent(sharesOf(all.sum, vital.id)[0], sharesOf(all.sum, vital.id).reduce((a, b) => a + b, 0))} note={`Good is up to ${vital.limit}`} bars points={names} lines={lines} />
            </div>
            {parts.some((p) => p.value !== null) && (
              <Card title="Where the time goes">
                <ol className="wa-steps">{parts.map((p) => <li key={p.label}><span>{p.label}</span><b>{p.value === null ? '\u2013' : pace(p.value)}</b><small>{p.about}</small></li>)}</ol>
              </Card>
            )}
            <Culprits key={vital.id} view={view} vital={vital} onPick={(path) => set({ filters: withFilter(view.filters, { field: 'path', op: 'is', value: path }) })} />
            <Sampled range={range} view={view} />
          </div>
        );
      }}
    </Async>
  );
}

/** Which parts of which pages are slow or jump. */
function Culprits({ view, vital, onPick }: { view: View; vital: Vital; onPick: (path: string) => void }) {
  const account = useAccount(), query = useApi(['web-culprits', account.id, view, vital.id], () => loadCulprits(account.id, view, vital), { keep: true });
  const read = (q: Record<string, number>, at: string) => { const n = q[`${vital.field}${at}`]; return rate(vital, n) ? vital.show(n) : '\u2013'; };
  return (
    <Card title="Parts of your pages to look at first">
      <Async query={query} rows={3} needs={ANALYTICS}>
        {(list) => !list.length ? <p className="muted wa-none">Cloudflare does not name any part for this period.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Part of the page</th><th>Page</th><th className="num">Poor</th><th className="num">Median</th><th className="num">3 of 4 below</th><th className="num">9 of 10 below</th></tr></thead>
              <tbody>
                {list.map((c, i) => {
                  const shares = sharesOf(c.sum, vital.id), rating = rate(vital, c.quantiles[`${vital.field}P75`]);
                  return (
                    <tr key={i}>
                      <td><div className="cell mono" title={c.dimensions.element}>{c.dimensions.element}</div>{c.dimensions.file && <div className="small faint cell" title={c.dimensions.file}>{c.dimensions.file}</div>}</td>
                      <td><button className="link cell" title={`Show only ${c.dimensions.path}`} onClick={() => onPick(c.dimensions.path)}>{c.dimensions.path || 'Unknown'}</button></td>
                      <td className="num">{percent(shares[2], shares[0] + shares[1] + shares[2])}</td>
                      <td className="num">{read(c.quantiles, 'P50')}</td>
                      <td className="num">{rating ? <Badge status={RATINGS[rating][0]} label={read(c.quantiles, 'P75')} /> : '\u2013'}</td>
                      <td className="num">{read(c.quantiles, 'P90')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Load time ---------- */

export const WebLoad = () => <Part>{(props) => <LoadFigures {...props} />}</Part>;

function LoadFigures({ view, set, site }: { view: View; set: Change; site?: Row }) {
  const account = useAccount(), query = useApi(['web-loads', account.id, view], () => loadLoads(account.id, view), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS} rows={8}>
      {({ range, all: [all], before: [old], points, pages, places }) => {
        if (!all?.count) return <NoVisits view={view} site={site} onClear={() => set({ filters: [] })} />;
        const each = finest(range), names = pointNames(each), of = (field: string) => course(each, points, (p) => p.dimensions.time, (p) => milli(p.quantiles[field]), 'last'), show = (n: number | undefined) => { const ms = milli(n); return ms === null ? '\u2013' : pace(ms); };
        const slow = pages.map((p) => ({ path: p.dimensions.value, views: p.count, half: milli(p.quantiles.pageLoadTimeP50), most: milli(p.quantiles.pageLoadTimeP75) })).sort((a, b) => (b.most ?? 0) - (a.most ?? 0)).slice(0, 10);
        return (
          <div className="stack">
            <Trends>
              <Trend title="Page load time" icon={Gauge} value={show(all.quantiles.pageLoadTimeP50)} delta={change(all.quantiles.pageLoadTimeP50, old?.quantiles.pageLoadTimeP50)} note={`Half of the page views. Three out of four took up to ${show(all.quantiles.pageLoadTimeP75)}`} format={pace} points={names} lines={[{ name: 'Half', values: of('pageLoadTimeP50') }, { name: 'Three out of four', values: of('pageLoadTimeP75') }]} />
              <Trend title="Something to see after" icon={Eye} value={show(all.quantiles.firstContentfulPaintP75)} note="The first text or picture, for three out of four" format={pace} points={names} lines={[{ name: 'First text or picture', values: of('firstContentfulPaintP75') }]} />
              <Trend title="Answer of the server after" icon={ServerCog} value={show(all.quantiles.requestTimeP75)} note={`For three out of four, and for half after ${show(all.quantiles.requestTimeP50)}`} format={pace} points={names} lines={[{ name: 'Answer of the server', values: of('requestTimeP75') }]} />
            </Trends>
            <div className="wa-half">
              <BarList title="Where the time goes, on average" empty="Nothing was measured." format={pace} items={STEPS.map(([field, label]) => ({ label, value: milli(all.avg[field]) ?? 0 }))} />
              <BarList title="Load time by country" empty="Nothing was measured." format={pace} onPick={({ id }) => id && set({ filters: withFilter(view.filters, { field: 'country', op: 'is', value: id }) })} items={places.map((p) => ({ id: p.dimensions.value, label: nameOf('country', p.dimensions.value), value: milli(p.quantiles.pageLoadTimeP50) ?? 0 })).filter((p) => p.value > 0).sort((a, b) => b.value - a.value)} />
            </div>
            <Card title={pages.length < MOST ? 'Slowest pages' : `Slowest of your ${MOST} most opened pages`}>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Page</th><th className="num">Half took up to</th><th className="num">3 of 4 took up to</th><th className="num">Page views</th></tr></thead>
                  <tbody>{slow.map((p) => <tr key={p.path}><td><button className="link cell" title={`Show only ${p.path}`} onClick={() => p.path && set({ filters: withFilter(view.filters, { field: 'path', op: 'is', value: p.path }) })}>{p.path || 'Unknown'}</button></td><td className="num">{p.half === null ? '\u2013' : pace(p.half)}</td><td className="num">{p.most === null ? '\u2013' : pace(p.most)}</td><td className="num">{num(p.views)}</td></tr>)}</tbody>
                </table>
              </div>
            </Card>
            <p className="small muted">The parts do not add up to the whole time, because browsers also need time between them.</p>
            <Sampled range={range} view={view} />
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- Beside the list of sites ---------- */

/** Visits of each site, in one question for the whole list. */
const useEach = () => {
  const account = useAccount();
  return useApi(['web-each', account.id], async () => {
    const each = await askView<{ now: (Sums & { dimensions: { siteTag: string } })[]; before: (Sums & { dimensions: { siteTag: string } })[] }>(account.id, 'WebSites', { ...FIRST_VIEW, range: '7d' }, ({ now, before }) => ({
      now: `${SETS.pages}(limit: 1000, filter: { ${now} }, orderBy: [count_DESC]) { count sum { visits } dimensions { siteTag } }`,
      before: `${SETS.pages}(limit: 1000, filter: { ${before} }, orderBy: [count_DESC]) { count sum { visits } dimensions { siteTag } }`,
    }));
    const by = (list: typeof each.now) => new Map(list.map((g) => [g.dimensions.siteTag, g]));
    return { now: by(each.now), before: by(each.before) };
  });
};
function Count({ row, of }: { row: Row; of: (g: Sums) => number }) {
  const { data, error } = useEach();
  if (!data) return <span className="faint" title={error ? (refused(error) ? 'Your API token may not read figures' : error.message) : undefined}>{'\u2013'}</span>;
  const now = data.now.get(row.site_tag), before = data.before.get(row.site_tag), delta = now && before && change(of(now), of(before));
  return <>{num(now ? of(now) : 0)}{delta && <div className="small faint" title="Compared with the 7 days before">{delta}</div>}</>;
}
export const SITE_COLUMNS = [
  { label: 'Visits, 7 days', cell: ({ row }: { row: Row }) => <Count row={row} of={(g) => g.sum.visits} /> },
  { label: 'Page views', cell: ({ row }: { row: Row }) => <Count row={row} of={(g) => g.count} /> },
];

/** Leads to the same place in the dashboard. */
export function OpenWebAnalytics() {
  const account = useAccount();
  return <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/web-analytics`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>;
}
