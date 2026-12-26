import { FileInput, MousePointerClick, Server, Zap } from 'lucide-react';
import { graphql, useApi } from '../lib/api';
import { num } from '../lib/format';
import { course, pct, pointNames, pointNote, rangeOf, share, split, top, type RangeId } from '../lib/ranges';
import { listed } from '../lib/zaraz';
import { statusName } from '../lib/zone-names';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { Async, Card, Empty } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { Remarks } from './stores';
import type { PartProps } from './zaraz';
import './zone-figures.css';

interface Group { count: number; dimensions: { time: string; name: string; tool: string; status: number; url: string; page: string } }
type Answer = Record<'events' | 'eventNames' | 'pages' | 'triggers' | 'actions' | 'tools' | 'fetches' | 'hosts', Group[]>;
/** Cloudflare counts a page that loads Zaraz as an event of this name. */
const isLoad = (name: string) => /^(pageview|page view|__zarazpageload|zaraz ?load|load)$/i.test(name);
const good = (status: number) => status >= 200 && status < 400;
const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return url || 'Unknown'; } };

async function load(zone: string, id: RangeId) {
  const range = rangeOf(id), byDay = range.field === 'date', filter = byDay ? 'date_geq: $since, date_leq: $until' : `${range.field}_geq: $since, ${range.field}_leq: $until`, type = byDay ? 'Date!' : 'Time!', time = `time: ${range.field}`;
  const set = (name: string, dataset: string, limit: number, dimensions: string) => `${name}: zaraz${dataset}AdaptiveGroups(limit: ${limit}, filter: { ${filter} }, orderBy: [count_DESC]) { count dimensions { ${dimensions} } }`;
  const data = await graphql<{ viewer: { zones: Answer[] } }>(`query ZarazMonitoring($zone: string!, $since: ${type}, $until: ${type}) {
    viewer { zones(filter: { zoneTag: $zone }) {
      ${set('events', 'Track', 5000, `${time} name: trackName`)}
      ${set('pages', 'Track', 50, 'page: urlPath')}
      ${set('triggers', 'Triggers', 100, 'name: triggerName')}
      ${set('actions', 'Actions', 200, 'tool: toolName name: actionName')}
      ${set('tools', 'Actions', 5000, `${time} tool: toolName`)}
      ${set('fetches', 'Fetch', 5000, `${time} status`)}
      ${set('hosts', 'Fetch', 200, 'url status')}
    } }
  }`, { zone, since: byDay ? range.firstDay : range.since, until: byDay ? range.lastDay : range.until });
  return { range, ...data.viewer.zones[0] };
}

/** Whether the tools really work: what visitors did, what followed from it, and what the other services answered. */
export function Monitoring({ zone, setup }: PartProps) {
  const [id, setRange] = useRange('zaraz', '7d'), query = useApi(['zaraz-figures', zone.id, id], () => load(zone.id, id), { keep: true });
  return (
    <div className="stack">
      <RangePicker value={id} onChange={setRange} />
      <Async query={query} bare needs="Analytics Read" rows={8}>
        {({ range, events = [], pages = [], triggers = [], actions = [], tools = [], fetches = [], hosts = [] }) => {
          const sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0), all = sum(events), loads = sum(events.filter((g) => isLoad(g.dimensions.name))), done = sum(tools), sent = sum(fetches), bad = fetches.filter((g) => !good(Number(g.dimensions.status))), time = (g: Group) => g.dimensions.time, points = pointNames(range);
          if (!all && !done && !sent) return <Card><Empty title="Zaraz did nothing in this period">{Object.keys(setup.doc.config.tools ?? {}).length ? 'No visitor loaded it. If your site had visitors, look under Settings whether Zaraz is added to your pages, and under Consent whether it waits for a permission.' : 'Add a tool first. The figures show then whether it works.'}</Empty></Card>;
          const silent = Object.values(setup.doc.config.tools ?? {}).filter((t) => t.enabled !== false && t.name && !actions.some((g) => g.dimensions.tool === t.name)).map((t) => t.name as string), broken = top(hosts.filter((g) => !good(Number(g.dimensions.status))), (g) => `${hostOf(g.dimensions.url)}: ${statusName(Number(g.dimensions.status))}`, (g) => g.count);
          return (
            <div className="stack">
              {silent.length > 0 && done > 0 && <div className="note-box"><div>{listed(silent)} did nothing in this period. Check whether {silent.length === 1 ? 'its' : 'their'} triggers fire, or whether consent is missing.</div></div>}
              <div className="zf-four">
                <Trends>
                  <Trend title="Events" icon={MousePointerClick} value={num(all)} note={loads ? `${num(loads)} of them were page views` : 'What visitors did on your pages'} bars points={points} lines={split(range, events, time, (g) => g.dimensions.name || 'No name', (g) => g.count)} />
                  <Trend title="Actions of tools" icon={Zap} value={num(done)} note="What the tools did after a trigger" bars points={points} lines={split(range, tools, time, (g) => g.dimensions.tool || 'No name', (g) => g.count)} />
                  <Trend title="Requests to other services" icon={Server} value={num(sent)} note="Sent by Cloudflare, not by the browser" bars points={points} lines={[{ name: 'Accepted', values: course(range, fetches.filter((g) => good(Number(g.dimensions.status))), time, (g) => g.count, 'sum') }, { name: 'Refused or failed', values: course(range, bad, time, (g) => g.count, 'sum'), color: 'var(--series-3)' }]} />
                  <Trend title="Refused by other services" icon={FileInput} value={pct(share(sum(bad), sent))} note={sum(bad) ? `${num(sum(bad))} requests, which these services do not count` : 'Every request was accepted'} format={(n) => pct(n)} points={points} lines={[{ name: 'Refused or failed', values: course(range, fetches, time, (g) => g.count, 'sum').map((n, i) => (n ? (course(range, bad, time, (g) => g.count, 'sum')[i] / n) * 100 : null)) }]} />
                </Trends>
              </div>
              <div className="bar-lists">
                <BarList title="Triggers" empty="No trigger fired." items={top(triggers, (g) => g.dimensions.name || 'No name', (g) => g.count)} />
                <BarList title="Actions" empty="No tool did anything." items={top(actions, (g) => [g.dimensions.tool, g.dimensions.name].filter(Boolean).join(': '), (g) => g.count)} />
                <BarList title="Pages with the most events" empty="No page sent an event." items={top(pages, (g) => g.dimensions.page || '/', (g) => g.count)} />
                <BarList title="Refused or failed, by service" empty="Every request was accepted." items={broken} />
              </div>
              <Remarks>{pointNote(range)} The figures are estimates from samples, and can differ from what Cloudflare bills.</Remarks>
            </div>
          );
        }}
      </Async>
    </div>
  );
}
