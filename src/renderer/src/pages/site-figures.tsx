import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { graphql, useApi } from '../lib/api';
import { country, dash, num } from '../lib/format';
import { getPath, type Row } from '../lib/resource';
import { PERIODS, perSlot, ranked, rate, slotsOf, startOf, VITALS, type Group, type Period, type Rating, type Vitals } from '../lib/rum';
import { BarList, LineChart } from '../ui/chart';
import { Figures, refused, Tile } from '../ui/figures';
import { Badge, Card, Empty, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import './zone.css';

/** What people call a site: its domain, or the hostname that they entered for it. */
export const siteName = (r: Row) => String(getPath(r, 'ruleset.zone_name') || getPath(r, 'rules.0.host') || r.site_tag);

/** One question about the visits of a site. Each card asks its own, because Cloudflare refuses a whole query for a single field that it does not know. */
function useVisits<T = Group>(site: string, period: Period, what: string, fields: string, options: string, dataset = 'rumPageloadEventsAdaptiveGroups') {
  const account = useAccount();
  return useApi(['site-figures', account.id, site, period.id, what], async () => {
    const data = await graphql<{ viewer: { accounts: { groups: T[] }[] } }>(
      `query SiteFigures($account: string!, $site: string!, $start: Time!, $end: Time!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            groups: ${dataset}(filter: { siteTag: $site, datetime_geq: $start, datetime_leq: $end }, ${options}) { ${fields} }
          }
        }
      }`,
      { account: account.id, site, start: startOf(slotsOf(period)[0]), end: new Date().toISOString() },
    );
    // The period belongs to the figures: while another one loads, the old figures stay with the old period.
    return { period, groups: data.viewer.accounts[0]?.groups ?? [] };
  }, { keep: true });
}

/** Visits and page speed of the sites in Web Analytics. */
export function SiteFigures() {
  const sites = useResource(SECTIONS['web-analytics'][0]).query.data?.rows ?? [];
  const [picked, setPicked] = useState('');
  const [id, setId] = useState('7d');
  const site = sites.find((r) => r.site_tag === picked) ?? sites[0];
  if (!site) return null;
  const period = PERIODS.find((p) => p.id === id)!;
  return (
    <div className="stack">
      <div className="row wrap">
        <select aria-label="Site" value={site.site_tag} onChange={(e) => setPicked(e.target.value)} style={{ width: 'auto', maxWidth: 320 }}>{sites.map((r) => <option key={r.site_tag} value={r.site_tag}>{siteName(r)}</option>)}</select>
        <Segmented label="Time range" value={id} onChange={setId} options={PERIODS.map((p) => [p.id, p.label])} />
        <span className="muted small">{period.hourly ? 'Hourly, your local time' : 'Daily, UTC'}</span>
      </div>
      {/* A new site starts without the figures of the last one. */}
      <Visits key={site.site_tag} site={site} period={period} />
    </div>
  );
}

function Visits({ site, period }: { site: Row; period: Period }) {
  const tag: string = site.site_tag;
  const query = useVisits(tag, period, 'visits', `count sum { visits } dimensions { value: ${period.hourly ? 'datetimeHour' : 'date'} }`, `limit: ${period.slots}`);
  if (query.error && !query.data && !refused(query.error)) return <p className="ai-quiet">Could not load the visits. Use “Open in Cloudflare” to see them there.</p>;
  return (
    <Figures query={query} what="visits and page speed" needs="Account Analytics Read">
      {({ period, groups }) => {
        const points = perSlot(slotsOf(period), groups);
        const views = points.reduce((n, p) => n + p.views, 0), visits = points.reduce((n, p) => n + p.visits, 0);
        if (!views) return <Card><Empty title="No visits in this period">{site.auto_install ? 'Cloudflare adds the code to this site itself. Visits show up here a few minutes later.' : 'Visits are counted once the code below is on your pages.'}</Empty></Card>;
        const labels = points.map(({ slot }) => period.hourly
          ? new Date(slot).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          : new Date(startOf(slot)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }));
        return (
          <div className="stack">
            <div className="tiles">
              <Tile label="Visits" value={num(visits)} note="People who came from another site or directly" />
              <Tile label="Page views" value={num(views)} note="Every page that was opened" />
              <Tile label="Pages per visit" value={visits ? (views / visits).toFixed(1) : dash} />
            </div>
            <LineChart title="Visits and page views" labels={labels} series={[{ name: 'Page views', values: points.map((p) => p.views) }, { name: 'Visits', values: points.map((p) => p.visits) }]} height={230} />
            <Speed site={tag} period={period} />
            <div className="bar-lists">
              <Top site={tag} period={period} title="Page views by page" by="requestPath" views name={(v) => v || 'Unknown'} />
              <Top site={tag} period={period} title="Visits by referring site" by="refererHost" name={(v) => v || 'Direct or unknown'} />
              <Top site={tag} period={period} title="Visits by country" by="countryName" name={(v) => (v ? country(v) : 'Unknown')} />
              <Top site={tag} period={period} title="Visits by device" by="deviceType" name={(v) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : 'Unknown')} />
            </div>
            <p className="ai-quiet">Cloudflare works these figures out from a sample, so they are estimates.</p>
          </div>
        );
      }}
    </Figures>
  );
}

/** Goes away if Cloudflare does not answer it: the other cards do not need it. */
function Top({ site, period, title, by, views, name }: { site: string; period: Period; title: string; by: string; /** Counts page views instead of visits. */ views?: boolean; name: (value: string) => string }) {
  const query = useVisits(site, period, by, `count sum { visits } dimensions { value: ${by} }`, `limit: 20, orderBy: [${views ? 'count' : 'sum_visits'}_DESC]`);
  if (query.error && !query.data) return null;
  return <Figures query={query} what={title}>{({ groups }) => <BarList title={title} empty="Nothing was counted." items={ranked(groups, name, (g) => (views ? g.count : g.sum?.visits ?? 0))} />}</Figures>;
}

const RATINGS: Record<Rating, [status: string, label: string]> = { good: ['active', 'Good'], fair: ['pending', 'Could be better'], poor: ['critical', 'Poor'] };

function Speed({ site, period }: { site: string; period: Period }) {
  const query = useVisits<{ quantiles?: Vitals }>(site, period, 'vitals', `quantiles { ${VITALS.map((v) => v.id).join(' ')} }`, 'limit: 1', 'rumWebVitalsEventsAdaptiveGroups');
  const values = query.data?.groups[0]?.quantiles;
  const measured = VITALS.map((v) => ({ ...v, value: values?.[v.id], rating: rate(v, values?.[v.id]) }));
  if (measured.every((v) => !v.rating)) return null;
  return (
    <div className="stack tight">
      <div className="tiles">
        {measured.map((v) => <Tile key={v.id} label={v.label} value={v.rating ? v.show(v.value!) : dash} note={v.rating ? <><Badge status={RATINGS[v.rating][0]} label={RATINGS[v.rating][1]} /> Good is up to {v.limit}.</> : 'Not measured yet'} />)}
      </div>
      <p className="ai-quiet">Three out of four page views were this fast or faster. These are the Core Web Vitals.</p>
    </div>
  );
}
