import { useInfiniteQuery } from '@tanstack/react-query';
import { Ban, Download, ShieldAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { MANAGED } from '../data/phases';
import { bridge, call, graphql, useAction, useApi, type CfError } from '../lib/api';
import { withFilter, type Filter } from '../lib/filters';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, top, total, type RangeId } from '../lib/ranges';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { anyOf, EVENT_FIELDS, EVENT_PAGE, eventRows, joined, nextUntil, partOf, ruleOf, unnamed, type SecurityEvent } from '../lib/zone-events';
import { actionText, actionTone, BLOCKING, CHALLENGING, networkName, placeName, sourceName, statusName } from '../lib/zone-names';
import { canCompare, EVENTS, filterText, gather, hasField, periodsFor, rayOf, type Allowed } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, IconButton, Segmented } from '../ui/kit';
import { useRules } from '../ui/rule-editor';
import { toast } from '../ui/toast';
import { Trend } from '../ui/trend';
import { LookupLink } from './lookup';
import { FilterBar, NEED, PeriodPicker, Rankings, RANKS, RuleButton, shortOf, useFilters, useLimits, usePeriod, type Rank } from './zone-data';
import { EventFix } from './zone-managed';
import './rules.css';

/** What people call the rules that events only know by an ID. */
function useRuleNames(zone: Zone): Record<string, string> {
  const custom = useRules(zone, 'http_request_firewall_custom').data?.rules ?? [], limits = useRules(zone, 'http_ratelimit').data?.rules ?? [];
  return Object.fromEntries([...custom, ...limits].map((r) => [r.id, r.description || 'Unnamed rule']));
}

export function Events({ zone }: { zone: Zone }) {
  const { limits, ready } = useLimits(zone), names = useRuleNames(zone);
  const offered = periodsFor(limits.events), [chosen, setPeriod] = usePeriod(offered), period = shortOf(chosen);
  const [filters, setFilters] = useFilters(zone, 'events');
  const [ray, setRay] = useState(''), [wrong, setWrong] = useState(false);
  const find = () => {
    const id = rayOf(ray);
    setWrong(!id);
    if (!id) return;
    // Nobody knows by heart when it was.
    setPeriod(offered.at(-1)!);
    setFilters([{ field: 'ray', op: 'is', value: id }]);
    setRay('');
  };
  const props = { zone, period, filters, setFilters, limits, names: { ...MANAGED, ...names } };
  return (
    <div className="stack">
      <div className="row wrap">
        <PeriodPicker value={chosen} offered={offered} onChange={setPeriod} />
        <FilterBar of="events" limits={limits.events} value={filters} onChange={setFilters} names={names} />
        <RuleButton zone={zone} filters={filters} />
        <form className="row zf-ray" onSubmit={(e) => { e.preventDefault(); find(); }}>
          <input aria-label="Ray ID from an error page" placeholder="Ray ID from an error page" value={ray} spellCheck={false} onChange={(e) => { setRay(e.target.value); setWrong(false); }} />
          <Button type="submit" disabled={!ray.trim()}>Find</Button>
        </form>
      </div>
      {wrong && <p role="alert" className="form-error">A Ray ID has 16 letters and numbers, such as 9f1c2a3b4d5e6f70.</p>}
      {ready && <EventsView {...props} />}
      <p className="small muted">{pointNote(rangeOf(period))} When there are very many events, Cloudflare counts and lists a sample. <button type="button" className="link" onClick={() => go('zones', zone.id, 'analytics', 'security')}>See all requests</button>, also those that no rule touched.</p>
    </div>
  );
}

interface Props { zone: Zone; period: RangeId; filters: Filter[]; setFilters: (list: Filter[]) => void; limits: Allowed; names: Record<string, string> }
interface Count { count: number; dimensions: { time: string } }

/** The chart asks for each kind of action, because the figures that every plan has do not tell the action. */
function useCourse({ zone, period, filters, limits }: Props) {
  const compare = canCompare(limits.events, period);
  return useApi(['zone-events-course', zone.id, period, filters, compare], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(EVENTS, filters);
    const groups = (more: string) => `firewallEventsAdaptiveByTimeGroups(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until${more}${text} }, orderBy: [${range.field}_ASC]) { count dimensions { time: ${range.field} } }`;
    const found = await gather<{ all: Count[]; blocked: Count[]; challenged: Count[]; before: { count: number }[] }>(zone.id, 'ZoneEventCourse', {
      all: groups(''), blocked: groups(`, action_in: ${anyOf(BLOCKING)}`), challenged: groups(`, action_in: ${anyOf(CHALLENGING)}`),
      before: compare && `firewallEventsAdaptiveByTimeGroups(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since${text} }) { count }`,
    }, { ...range, ...variables }, types);
    return { range, ...found };
  }, { keep: true });
}

function EventsView(props: Props) {
  const { zone, period, filters, setFilters, limits, names } = props;
  const chart = useCourse(props);
  const list = useInfiniteQuery<SecurityEvent[], CfError, SecurityEvent[], unknown[], string | undefined>({
    queryKey: ['zone-events', zone.id, period, filters],
    queryFn: async ({ pageParam }) => {
      const range = rangeOf(period), { text, variables, types } = filterText(EVENTS, filters);
      const data = await graphql<{ viewer: { zones: { events: SecurityEvent[] }[] } }>(
        `query SecurityEvents($zone: string!, $since: Time!, $until: Time!${Object.entries(types).map(([name, type]) => `, $${name}: ${type}`).join('')}) {
          viewer { zones(filter: { zoneTag: $zone }) {
            events: firewallEventsAdaptive(limit: ${EVENT_PAGE}, orderBy: [datetime_DESC], filter: { datetime_geq: $since, datetime_leq: $until${text} }) { ${EVENT_FIELDS.filter((f) => hasField(limits.events, f)).join(' ')} }
          } }
        }`,
        { zone: zone.id, since: range.since, until: pageParam ?? range.until, ...variables },
      );
      return data.viewer.zones[0]?.events ?? [];
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => nextUntil(last),
    select: (data) => joined(data.pages),
    placeholderData: (old) => old,
  });
  const events = list.data ?? [];
  const ray = filters.find((f) => f.field === 'ray');
  return (
    <Async query={list} bare needs={NEED} rows={8}>
      {() => {
        if (!events.length) {
          return (
            <Card>
              {ray ? <Empty title="No event with this Ray ID" action={<Button onClick={() => setFilters([])}>Clear filters</Button>}>No security rule stopped or noted the request {ray.value} in the last {rangeOf(period).label}. The error may come from your server, or Cloudflare left the event out of its sample.</Empty>
                : <Empty title={filters.length ? 'No event matches' : `No events in the last ${rangeOf(period).label}`} action={filters.length > 0 && <Button onClick={() => setFilters([])}>Clear filters</Button>}>{filters.length ? 'Change the filters, or choose a longer period.' : 'Requests that a security rule or feature blocked, challenged or noted are listed here.'}</Empty>}
            </Card>
          );
        }
        return (
          <div className="stack">
            {!ray && <Course query={chart} />}
            {!ray && <Lists {...props} events={events} more={!!list.hasNextPage} />}
            <Table {...props} events={events} more={!!list.hasNextPage} busy={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} names={names} />
          </div>
        );
      }}
    </Async>
  );
}

function Course({ query: { data } }: { query: ReturnType<typeof useCourse> }) {
  if (!data?.all) return null;
  const { range, all, blocked, challenged, before } = data, of = (list: Count[] | null) => course(range, list ?? [], (g) => g.dimensions.time, (g) => g.count, 'sum');
  const [sum, stop, check] = [of(all), of(blocked), of(challenged)], count = total(sum), old = before?.[0]?.count;
  return (
    <Trend wide title="Events" icon={ShieldAlert} value={num(count)} delta={change(count, old)} note={`${percent(total(stop), count)} blocked, ${percent(total(check), count)} had to prove something${old ? `. Compared with the ${range.label} before` : ''}`} bars points={pointNames(range)}
      lines={[{ name: 'Blocked', color: 'var(--bad)', values: stop }, { name: 'Challenged', color: 'var(--series-3)', values: check }, { name: 'Others', color: 'var(--series-1)', values: sum.map((n, i) => Math.max(0, n - stop[i] - check[i])) }]} />
  );
}

/** By what events can be ranked. On some plans, Cloudflare does the counting. */
function Lists({ zone, period, filters, setFilters, limits, names, events, more }: Props & { events: SecurityEvent[]; more: boolean }) {
  const rule: Rank = { id: 'rule', title: 'Rules', by: 'ruleId', text: 'description', name: (id, text) => ruleOf({ ruleId: id, description: text }, names) || unnamed(id) };
  const source: Rank = { id: 'source', title: 'Found by', by: 'source', name: sourceName }, action: Rank = { id: 'action', title: 'Actions', by: 'action', name: actionText };
  const groups: [string, string, Rank[]][] = [['why', 'Why', [action, source, rule, RANKS.path]], ['who', 'Who', [RANKS.ip, RANKS.country, RANKS.network, RANKS.agent]]];
  const [shown, setShown] = useState('why');
  if (limits.grouped?.enabled) return <Rankings zone={zone} of="grouped" period={period} filters={filters} onPick={setFilters} groups={groups} />;
  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented label="Lists" value={shown} onChange={setShown} options={groups.map(([id, label]) => [id, label])} />
        <span className="small muted">Counted from {more ? `the latest ${num(events.length)} events` : `these ${num(events.length)} events`}</span>
      </div>
      <div className="bar-lists">
        {groups.find(([id]) => id === shown)![2].map((r) => {
          const read = (e: SecurityEvent, by?: string) => String(e[by as keyof SecurityEvent] ?? '');
          return <BarList key={r.id} title={r.title} empty="Nothing was counted." items={top(events, (e) => r.name(read(e, r.by), read(e, r.text)), () => 1, (e) => read(e, r.by))} onPick={({ id }) => { if (id) setFilters(withFilter(filters, { field: r.id, op: 'is', value: id })); }} />;
        })}
      </div>
    </div>
  );
}

function Table({ zone, events, more, busy, onMore, names, filters, setFilters }: Props & { events: SecurityEvent[]; more: boolean; busy: boolean; onMore: () => void }) {
  const [open, setOpen] = useState<SecurityEvent | null>(null);
  const block = useAction((ip: string) => call({ method: 'POST', path: `/zones/${zone.id}/firewall/access_rules/rules`, body: { mode: 'block', configuration: { target: ip.includes(':') ? 'ip6' : 'ip', value: ip }, notes: 'Blocked from the security events' } }), {
    success: (ip) => `${ip} is blocked`, refresh: [['resource', `/zones/${zone.id}/firewall/access_rules/rules`]], onDone: () => setOpen(null), needs: 'Firewall Services' });
  const askBlock = async (ip: string) => {
    if (await ask({ title: `Block ${ip}?`, body: `Every request from this address to ${zone.name} is refused from now on. To undo it, delete the rule under IP access rules.`, action: 'Block this IP address' })) block.mutate(ip);
  };
  const save = async (text: string, ending: string) => {
    const res = await bridge.saveText(text, `${zone.name}-security-events.${ending}`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'The file could not be saved.');
  };
  const only = (field: string, value: string) => { setOpen(null); setFilters(withFilter(filters, { field, op: 'is', value })); };
  return (
    <Card title={<><h2>Latest events</h2><span className="count">{num(events.length)}{more && '+'}</span></>} actions={<><Button onClick={() => save(toCsv(eventRows(events, names)), 'csv')}><Download size={14} /> Export CSV</Button><Button onClick={() => save(JSON.stringify(events, null, 2), 'json')}>Export JSON</Button></>}>
      <table className="event-table">
        <thead><tr><th>Time</th><th>Action</th><th>Visitor</th><th>Country</th><th>Request</th><th>Rule</th><th><span className="sr">Block</span></th></tr></thead>
        <tbody>
          {events.map((e, i) => {
            const rule = ruleOf(e, names);
            return (
              <tr key={`${e.rayName} ${e.datetime} ${i}`}>
                <td><button type="button" className="link" title={dateTime(e.datetime)} aria-label={`Details of the event from ${dateTime(e.datetime)}`} onClick={() => setOpen(e)}>{ago(e.datetime)}</button></td>
                <td><Badge status={actionTone(e.action)} label={actionText(e.action)} /></td>
                <td className="mono break">{e.clientIP}</td>
                <td>{placeName(e.clientCountryName)}</td>
                <td className="mono"><div className="truncate" title={`${e.clientRequestHTTPHost}${e.clientRequestPath}`}>{e.clientRequestPath}</div></td>
                <td><div className="truncate" title={rule || sourceName(e.source)}>{rule || sourceName(e.source)}</div>{rule && <div className="truncate small muted">{sourceName(e.source)}</div>}</td>
                <td className="end"><IconButton label={`Block ${e.clientIP}`} danger disabled={block.isPending} onClick={() => askBlock(e.clientIP)}><Ban size={15} /></IconButton></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {more && <div className="table-foot"><span>The latest {num(events.length)} events</span><Button busy={busy} onClick={onMore}>Load more</Button></div>}
      {open && (
        <Dialog wide title="Security event" onClose={() => setOpen(null)} footer={<><Button kind="danger" className="left" busy={block.isPending} onClick={() => askBlock(open.clientIP)}><Ban size={14} /> Block this IP address</Button><Button onClick={() => save(JSON.stringify(open, null, 2), 'json')}>Save as JSON</Button><Button onClick={() => setOpen(null)}>Close</Button></>}>
          <Details zone={zone} event={open} names={names} only={only} />
        </Dialog>
      )}
    </Card>
  );
}

function Details({ zone, event: e, names, only }: { zone: Zone; event: SecurityEvent; names: Record<string, string>; only: (field: string, value: string) => void }) {
  const Only = ({ field, value, children }: { field: string; value: string; children?: ReactNode }) => <button type="button" className="link small" aria-label={`Show only events with ${value}`} onClick={() => only(field, value)}>{children ?? 'Show only this'}</button>;
  const rule = ruleOf(e, names), part = partOf(e.source);
  return (
    <dl className="kv-list event-details">
      <dt>Action</dt><dd><Badge status={actionTone(e.action)} label={actionText(e.action)} /></dd>
      <dt>Time</dt><dd>{dateTime(e.datetime)}</dd>
      <dt>Found by</dt><dd>{sourceName(e.source)}</dd>
      <dt>Rule</dt>
      <dd>
        {rule || (e.ruleId ? <span className="mono">{e.ruleId}</span> : dash)}
        <div className="zf-links">{part && <button type="button" className="link small" onClick={() => go('zones', zone.id, 'security', part)}>Open these rules</button>}{e.ruleId && <Only field="rule" value={e.ruleId}>Show only this rule</Only>}{part === 'managed' && <EventFix zone={zone} event={e} />}</div>
      </dd>
      <dt>Request</dt><dd className="mono">{e.clientRequestHTTPMethodName} {e.clientRequestHTTPHost}{e.clientRequestPath}{e.clientRequestQuery}</dd>
      <dt>Answer</dt><dd>{e.edgeResponseStatus ? statusName(e.edgeResponseStatus) : dash}{!!e.originResponseStatus && `. Your server said ${statusName(e.originResponseStatus)}`}</dd>
      <dt>IP address</dt><dd className="row"><LookupLink value={e.clientIP} /><CopyButton text={e.clientIP} label="Copy IP address" /><Only field="ip" value={e.clientIP} /></dd>
      <dt>Network</dt><dd className="row">{Number(e.clientAsn) ? <><LookupLink value={`AS${e.clientAsn}`} /> <span>{e.clientASNDescription}</span></> : networkName(0)}</dd>
      <dt>Country</dt><dd>{placeName(e.clientCountryName)}{e.edgeColoName && `, data center ${e.edgeColoName}`}</dd>
      <dt>Came from</dt><dd>{e.clientRefererHost || 'Not sent'}</dd>
      <dt>User agent</dt><dd>{e.userAgent || 'None sent'}</dd>
      <dt>Ray ID</dt><dd className="row"><span className="mono">{e.rayName}</span><CopyButton text={e.rayName} label="Copy Ray ID" /></dd>
    </dl>
  );
}
