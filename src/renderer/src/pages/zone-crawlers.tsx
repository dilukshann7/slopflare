import { ArrowDownToLine, Bot, X } from 'lucide-react';
import { useState } from 'react';
import { PHASES } from '../data/phases';
import { call, enc, useAction, useApi } from '../lib/api';
import { ANY_CRAWLER, crawlerOf, CRAWLERS, findRule, lossOf, PURPOSES, readBlocks, readsOf, REFERRERS, RULE, SAID, saidTo, signalsOf, stepFor, violations, type Access, type Crawler, type Read, type Robots, type Violation } from '../lib/crawlers';
import { bytes, num, percent } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, split, top } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { statusName } from '../lib/zone-names';
import { canCompare, gather, hasField, periodsFor } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, Empty } from '../ui/kit';
import { addRule, loadRules, useRules } from '../ui/rule-editor';
import { Trend, Trends } from '../ui/trend';
import { AgentPages } from './agent-pages';
import { NEED, PeriodPicker, SAMPLED, shortOf, useFirst, useLimits, usePeriod } from './zone-data';

const PHASE = PHASES.find((p) => p.phase === 'http_request_firewall_custom')!;
interface Sums { count: number; sum: { edgeResponseBytes: number } }
type Answers = {
  points: (Sums & { dimensions: { agent: string; time: string } })[];
  totals: (Sums & { dimensions: { agent: string; status: number } })[];
  before: { count: number; dimensions: { agent: string } }[];
  paths: { count: number; dimensions: { agent: string; path: string; host: string } }[];
  referred: { sum: { visits: number }; dimensions: { host: string } }[];
};

/** Which AI crawlers come, what they read, whether they keep to robots.txt, and who is let in. */
export function AiCrawlers({ zone, onPart }: { zone: Zone; onPart: (part: string) => void }) {
  const { limits, ready } = useLimits(zone);
  const offered = periodsFor(limits.requests).filter((p) => p !== '1h'), [chosen, setPeriod] = usePeriod(offered), period = shortOf(chosen);
  const compare = canCompare(limits.requests, period), referrers = hasField(limits.requests, 'clientRefererHost');
  const [only, setOnly] = useState<string>();
  const query = useApi(['zone-crawlers', zone.id, period, compare, referrers], async () => {
    const range = rangeOf(period), from = 'httpRequestsAdaptiveGroups', now = 'datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"', sums = 'count sum { edgeResponseBytes }';
    const found = await gather<Answers>(zone.id, 'ZoneCrawlers', {
      points: `${from}(limit: 5000, filter: { ${now}, ${ANY_CRAWLER} }, orderBy: [count_DESC]) { ${sums} dimensions { agent: userAgent time: ${range.field} } }`,
      totals: `${from}(limit: 2000, filter: { ${now}, ${ANY_CRAWLER} }, orderBy: [count_DESC]) { ${sums} dimensions { agent: userAgent status: edgeResponseStatus } }`,
      before: compare && `${from}(limit: 1000, filter: { datetime_geq: $before, datetime_lt: $since, requestSource: "eyeball", ${ANY_CRAWLER} }, orderBy: [count_DESC]) { count dimensions { agent: userAgent } }`,
      paths: `${from}(limit: 3000, filter: { ${now}, ${ANY_CRAWLER} }, orderBy: [count_DESC]) { count dimensions { agent: userAgent path: clientRequestPath host: clientRequestHTTPHost } }`,
      referred: referrers && `${from}(limit: 50, filter: { ${now}, clientRefererHost_in: ${JSON.stringify(Object.keys(REFERRERS))} }, orderBy: [sum_visits_DESC]) { sum { visits } dimensions { host: clientRefererHost } }`,
    }, { ...range });
    return { range, ...found };
  }, { keep: true, enabled: ready });
  const reads = readsOf(query.data?.paths ?? []);
  // The address of the domain itself is looked at first, then where the crawlers went.
  const main = ascii(zone.name), hosts = [...new Set([main, ...top(reads, (r) => r.host, (r) => r.count).map((h) => h.id)])].filter((h) => h === main || h.endsWith(`.${main}`)).slice(0, 25);
  const robots = useApi(['zone-robots', zone.id, hosts], async () => (await call<Record<string, Robots>>({ method: 'POST', path: `/zones/${zone.id}/ai-audit/robots/bulk`, body: hosts })).result ?? {}, { enabled: !!query.data, keep: true });

  return (
    <div className="stack">
      <div className="row wrap">
        <PeriodPicker value={chosen} offered={offered} onChange={setPeriod} />
        {only && <button type="button" className="filter" aria-label={`Show all crawlers again, not only ${only}`} onClick={() => setOnly(undefined)}><span>Only {only}</span><X size={13} /></button>}
      </div>
      <Async query={query} bare needs={NEED} rows={8}>
        {({ range, points, totals, before, referred }) => {
          const fits = (agent: string) => { const by = crawlerOf(agent); return !!by && (!only || by.name === only); }, nameOf = (g: { dimensions: { agent: string } }) => crawlerOf(g.dimensions.agent)?.name ?? '';
          const all = (totals ?? []).filter((g) => fits(g.dimensions.agent)), times = (points ?? []).filter((g) => fits(g.dimensions.agent)), refused = all.filter((g) => g.dimensions.status >= 400);
          const sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0), sent = (list: Sums[]) => list.reduce((n, g) => n + g.sum.edgeResponseBytes, 0), count = sum(all), timeOf = (g: { dimensions: { time: string } }) => g.dimensions.time;
          const mine = reads.filter((r) => !only || r.crawler.name === only), broken = robots.data ? violations(mine, robots.data) : [], old = before?.filter((g) => fits(g.dimensions.agent));
          const lines = split(range, times, timeOf, nameOf, (g) => g.count), visits = (referred ?? []).reduce((n, r) => n + r.sum.visits, 0);
          return (
            <div className="stack">
              {count > 0 && (
                <Trends>
                  <Trend title="Requests of AI crawlers" icon={Bot} value={num(count)} delta={old && change(count, sum(old))} note={`${percent(sum(refused), count)} of them were not served`} bars points={pointNames(range)} lines={lines.length ? lines : [{ name: 'Requests', values: range.points.map(() => 0) }]} />
                  <Trend title="Data sent to them" icon={ArrowDownToLine} value={bytes(sent(all))} note={`About ${bytes(sent(all) / count)} per request`} bars format={bytes} points={pointNames(range)} lines={[{ name: 'Data', values: course(range, times, timeOf, (g) => g.sum.edgeResponseBytes, 'sum') }]} />
                </Trends>
              )}
              <Who zone={zone} totals={totals ?? []} before={before} reads={reads} robots={robots.data} only={only} onOnly={setOnly} />
              {count > 0 && (
                <div className="bar-lists">
                  <BarList title="What they read most" empty="Nothing was counted." items={top(mine, (r) => (r.host === main ? r.path : `${r.host}${r.path}`), (r) => r.count)} />
                  <BarList title="What they got" empty="Nothing was counted." items={top(all, (g) => statusName(g.dimensions.status), (g) => g.count)} />
                </div>
              )}
              {broken.length > 0 && <Broken name={main} list={broken} />}
              {visits > 0 && <BarList title="Visitors who came from an answer of an AI" empty="" items={top(referred!, (r) => REFERRERS[r.dimensions.host] ?? r.dimensions.host, (r) => r.sum.visits)} />}
              <Files robots={robots} hosts={hosts} onPart={onPart} />
              <AgentPages zone={zone} />
              <p className="small muted">{pointNote(range)} {SAMPLED} Crawlers are recognized by the name that they send, which others can use as well. {referrers ? '' : 'Visitors from AI services are only counted on paid plans. '}</p>
              <p className="ai-quiet">AI companies can also pay for reading your pages. <button type="button" className="link go" onClick={() => onPart('pay-per-crawl')}>Open pay per crawl</button></p>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

/* ---------- Every crawler, and who may come in ---------- */

function Who({ zone, totals, before, reads, robots, only, onOnly }: { zone: Zone; totals: Answers['totals']; before: Answers['before'] | null; reads: Read[]; robots?: Record<string, Robots>; only?: string; onOnly: (name: string | undefined) => void }) {
  const [absent, setAbsent] = useState(false);
  const rules = useRules(zone, PHASE.phase), rule = findRule(rules.data), blocks = readBlocks(rule);
  const save = useAction(async ({ crawler, access }: { crawler: Crawler; access: 'allow' | 'block' }) => {
    // The rule as it is at Cloudflare now, so that a crawler that was blocked elsewhere stays blocked.
    const set = await loadRules(zone.id, PHASE.phase), step = stepFor(findRule(set), crawler, access);
    if (step.kind === 'none') return;
    if (step.kind === 'add') return addRule(zone.id, PHASE.phase, step.rule as Row);
    const path = `/zones/${zone.id}/rulesets/${enc(set!.id)}/rules/${enc(step.id)}`;
    return call(step.kind === 'delete' ? { method: 'DELETE', path } : { method: 'PATCH', path, body: step.rule });
  }, { success: (v) => (v.access === 'block' ? `${v.crawler.name} is blocked` : `${v.crawler.name} is no longer blocked`), refresh: [['rules', zone.id, PHASE.phase]], needs: PHASE.needs });
  const choose = async (crawler: Crawler, access: 'allow' | 'block') => {
    if (access === 'block' && !(await ask({
      title: `Block ${crawler.name}?`, action: `Block ${crawler.name}`,
      body: <><p>Every request to {zone.name} whose user agent contains “{crawler.id}” is refused from now on. {lossOf(crawler)}</p><p style={{ marginTop: 10 }}>All blocked crawlers share one custom rule with the name “{RULE}”, which counts towards the custom rules of your plan.</p></>,
    }))) return;
    save.mutate({ crawler, access });
  };
  const rows = CRAWLERS.map((crawler) => {
    const mine = totals.filter((g) => crawlerOf(g.dimensions.agent) === crawler), sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0), read = reads.filter((r) => r.crawler === crawler);
    return { crawler, count: sum(mine), refused: sum(mine.filter((g) => g.dimensions.status >= 400)), data: mine.reduce((n, g) => n + g.sum.edgeResponseBytes, 0), before: before && sum(before.filter((g) => crawlerOf(g.dimensions.agent) === crawler)), broken: robots ? sum(violations(read, robots)) : 0, access: blocks.of(crawler) };
  }).sort((a, b) => b.count - a.count);
  const came = rows.filter((r) => r.count > 0 || r.access !== 'allow'), others = rows.length - came.length, shown = absent || !came.length ? rows : came;
  const toRules = <button type="button" className="link go" onClick={() => go('zones', zone.id, 'security', PHASE.id)}>Open custom rules</button>;
  const waiting = save.isPending ? save.variables : undefined;
  return (
    <Card title={<><h2>Crawlers</h2><span className="count">{num(rows.filter((r) => r.count > 0).length)}</span></>}>
      {!rows.some((r) => r.count) && <p className="zf-lead">No AI crawler that Cloudflare names in its documentation came in this period. You can still block them before they come.</p>}
      {rules.error && !rules.data && <p className="zf-lead">{rules.error.denied ? 'To see and change who is blocked, add the permission “Zone WAF Edit” to your API token.' : `Could not load who is blocked. ${rules.error.message}`}</p>}
      {blocks.locked && <p className="zf-lead">{blocks.locked === 'off' ? `The rule “${RULE}” is turned off, so it blocks nobody.` : `The rule “${RULE}” was changed in a way that this page cannot read, so crawlers cannot be blocked or allowed here.`} {toRules}</p>}
      <div className="table-wrap">
        <table className="zf-crawlers">
          <thead><tr><th>Crawler</th><th className="num">Requests</th><th className="num">Data</th><th className="num">Not served</th><th>robots.txt</th><th>Access</th></tr></thead>
          <tbody>
            {shown.map((r) => {
              const said = saidTo(robots?.[ascii(zone.name)], r.crawler), delta = r.before ? change(r.count, r.before) : null, access: Access = waiting?.crawler === r.crawler ? waiting.access : r.access;
              return (
                <tr key={r.crawler.id}>
                  <td><div className="cell">{r.count ? <button type="button" className="link" aria-pressed={only === r.crawler.name} title={`Show only ${r.crawler.name}`} onClick={() => onOnly(only === r.crawler.name ? undefined : r.crawler.name)}>{r.crawler.name}</button> : r.crawler.name}</div><div className="small muted truncate">{r.crawler.operator}. {PURPOSES[r.crawler.purpose]}</div></td>
                  <td className="num">{num(r.count)}{delta && <div className="small muted">{delta}</div>}</td>
                  <td className="num">{bytes(r.data)}</td>
                  <td className="num">{r.count ? percent(r.refused, r.count) : <span className="faint">{'\u2013'}</span>}</td>
                  <td>{robots ? <Badge status={SAID[said][0]} label={SAID[said][1]} /> : <span className="faint">{'\u2013'}</span>}{r.broken > 0 && <div className="small zf-broken">{num(r.broken)} against it</div>}</td>
                  <td>
                    {rules.data === undefined ? <span className="faint">{'\u2013'}</span> : access === 'partly' ? <button type="button" className="link small" onClick={() => go('zones', zone.id, 'security', PHASE.id)}>Partly blocked</button>
                      : <select aria-label={`Access of ${r.crawler.name}`} value={access} disabled={!!blocks.locked || save.isPending} onChange={(e) => choose(r.crawler, e.target.value as 'allow' | 'block')}><option value="allow">Allow</option><option value="block">Block</option></select>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="table-foot"><span>“Not served” counts answers from status code 400, such as blocked or not found. “Allow” means that this list does not block it. Other rules and the settings under Bots still can.</span>{came.length > 0 && others > 0 && <Button onClick={() => setAbsent(!absent)}>{absent ? 'Show fewer' : `Show ${others} more`}</Button>}</div>
    </Card>
  );
}

/* ---------- robots.txt ---------- */

function Broken({ name, list }: { name: string; list: Violation[] }) {
  const [shown, more] = useFirst(list);
  return (
    <Card title={<><h2>Against robots.txt</h2><span className="count">{num(list.reduce((n, v) => n + v.count, 0))} requests</span></>}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Address</th><th>Crawler</th><th>Forbidden by</th><th className="num">Requests</th></tr></thead>
          <tbody>{shown.map((v) => <tr key={`${v.crawler.id} ${v.host}${v.path}`}><td><div className="cell main mono" title={`${v.host}${v.path}`}>{v.host !== name && v.host}{v.path}</div></td><td>{v.crawler.name}</td><td><div className="cell mono" title={v.line}>Disallow: {v.line}</div></td><td className="num">{num(v.count)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="table-foot"><span>Compared with the file as it is now. If it was changed lately, older requests may have been allowed.</span>{more}</div>
    </Card>
  );
}

function Files({ robots, hosts, onPart }: { robots: { data?: Record<string, Robots>; error: Error | null }; hosts: string[]; onPart: (part: string) => void }) {
  if (robots.error && !robots.data) return <p className="ai-quiet">Could not load robots.txt. {robots.error.message}</p>;
  if (!robots.data) return null;
  const files = robots.data;
  return (
    <Card title="robots.txt" actions={<Button onClick={() => onPart('bots')}>Let Cloudflare manage it</Button>}>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Hostname</th><th>File</th><th>Groups</th><th>What content may be used for</th></tr></thead>
          <tbody>
            {hosts.map((host) => {
              const file = files[host], good = !!file && (!file.status || file.status < 400);
              return (
                <tr key={host}>
                  <td><div className="cell">{host}</div></td>
                  <td>{!file ? <span className="faint">Not checked</span> : good ? <Badge status="active" label="Found" /> : <span title={statusName(file.status!)}><Badge status="pending" label={file.status === 404 ? 'Missing' : `Error ${file.status}`} /></span>}</td>
                  <td>{good ? num(Object.keys(file.userAgents).length) : <span className="faint">{'\u2013'}</span>}</td>
                  <td>{(good && signalsOf(file)) || <span className="faint">Says nothing</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!Object.keys(files).length && <Empty title="No file was found" />}
    </Card>
  );
}
