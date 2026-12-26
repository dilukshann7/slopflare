import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, ExternalLink, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, copy, enc, get, graphql, useAction, useApi } from '../lib/api';
import type { Filter } from '../lib/filters';
import { num } from '../lib/format';
import {
  countOf, csvOf, eventQuery, fieldMap, fromEvent, fromLegacy, isOf, legacyQuery, LOG_PAGE, LONGEST, logFields, periodsOf, providerName, readError, readPrompt, readReply, spanOf, textsOf, took, usd, whyEmpty,
  type FieldMap, type Gateway, type LegacyDetail, type LegacyLog, type LogEntry, type Period, type Place, type TelemetryEvent, type TelemetryKey,
} from '../lib/gateway';
import { toCsv } from '../lib/resource';
import { DateInput } from '../ui/date-input';
import { Async, Badge, Button, Card, Dialog, Empty, Field, IconButton, SearchBox, Segmented } from '../ui/kit';
import { Filters } from '../ui/filters';
import { toast } from '../ui/toast';
import { Prose } from './ai';
import { LogsOff, NEEDS, useTurnOnLogs, type GatewayTabProps } from './gateway-data';

export interface LoggingState {
  platform: Place;
  migration_available: boolean;
  /** When the account moved, in milliseconds or seconds. */
  migrated_at?: number;
}
const TELEMETRY_NEED = 'Workers Observability Read';
const WHERE: Record<Place, string> = { legacy: 'the storage of the gateway', workers_observability: 'Workers Observability' };

/** Where Cloudflare keeps the requests of this account. */
export function useLogging() {
  const account = useAccount(), path = `/accounts/${account.id}/ai-gateway/logging-state`, key = ['ai-gateway-logging', account.id];
  return { path, key, query: useApi(key, () => get<LoggingState>(path)) };
}

export function GatewayLogs({ gateway }: GatewayTabProps) {
  const { query } = useLogging();
  const [other, setOther] = useState(false);
  // Older accounts have the older storage, so it is also the answer if Cloudflare does not say.
  const known = query.data?.platform ?? (query.error ? 'legacy' : undefined);
  if (!known) return <Card><Async query={query} rows={8}>{() => null}</Async></Card>;
  const place: Place = !other ? known : known === 'legacy' ? 'workers_observability' : 'legacy';
  return <Requests key={place} gateway={gateway} place={place} onSwitch={() => setOther(!other)} />;
}

interface Next { from: number; to: number; page: number; offset?: string }
interface Found {
  entries: LogEntry[];
  total?: number;
  next?: Next;
}
const NONE = { providers: [] as string[], models: [] as string[] };
const DASHBOARD: Record<Place, string> = { legacy: 'ai/ai-gateway', workers_observability: 'workers-and-pages/observability' };
const clock = (time: number) => new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Requests({ gateway, place, onSwitch }: { gateway: Gateway; place: Place; onSwitch: () => void }) {
  const account = useAccount(), client = useQueryClient(), other: Place = place === 'legacy' ? 'workers_observability' : 'legacy';
  const base = `/accounts/${account.id}/ai-gateway/gateways/${enc(gateway.id)}`, telemetry = `/accounts/${account.id}/workers/observability/telemetry`;
  const [period, setPeriod] = useState<Period>('7d');
  const [own, setOwn] = useState({ from: '', to: '' });
  const [filters, setFilters] = useState<Filter[]>([]);
  const [text, setText] = useState('');
  const [words, setWords] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { turnOn, busy } = useTurnOnLogs(gateway.id);
  // Cloudflare searches through everything it has, so it is asked only after the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 500);
    return () => clearTimeout(timer);
  }, [text]);

  const chosen = spanOf(period, own, place), problem = typeof chosen === 'string' ? chosen : '';
  const fields = useApi(['ai-gateway-log-fields', account.id], async () => {
    const to = Date.now();
    return fieldMap((await call<TelemetryKey[]>({ method: 'POST', path: `${telemetry}/keys`, body: { datasets: ['ai-gateway'], from: to - LONGEST, to, limit: 1000 } })).result ?? []);
  }, { enabled: place === 'workers_observability' });
  const map: FieldMap = fields.data ?? {};
  const key = ['ai-gateway-logs', account.id, gateway.id, place, period, ...(period === 'own' ? [own.from, own.to] : []), words, filters, map.gateway?.key];

  const query = useInfiniteQuery<Found, CfError, Found[], unknown[], Next | undefined>({
    queryKey: key,
    enabled: !problem && (place === 'legacy' || !!fields.data),
    queryFn: async ({ pageParam }) => {
      const span = spanOf(period, own, place);
      if (typeof span === 'string') throw new Error(span);
      const at = pageParam ?? { ...span, page: 1 }, asked = { filters, words, from: at.from, to: at.to };
      if (place === 'legacy') {
        const res = await call<LegacyLog[]>({ path: `${base}/logs`, query: legacyQuery(asked, at.page) }), list = res.result ?? [];
        return { entries: list.map(fromLegacy), total: countOf(res.resultInfo), next: list.length < LOG_PAGE ? undefined : { ...at, page: at.page + 1 } };
      }
      const ask = async (fields: FieldMap) => (await call<{ events?: { count?: number; events?: TelemetryEvent[] } }>({ method: 'POST', path: `${telemetry}/query`, body: eventQuery(fields, gateway, asked, { offset: at.offset }) })).result?.events ?? {};
      let sure = !!map.gateway, { events = [], count } = await ask(map);
      // The field that looks like the gateway may hold something else. Then its name is searched for in the whole event.
      if (sure && !events.length && !at.offset && !words && !filters.length) { sure = false; ({ events = [], count } = await ask({ ...map, gateway: undefined })); }
      const mine = sure ? events : events.filter((e) => isOf(e, gateway));
      return { entries: mine.map(fromEvent), total: sure ? count : undefined, next: events.length < LOG_PAGE ? undefined : { ...at, offset: events.at(-1)!.$metadata.id } };
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => last.next,
    select: (data) => data.pages,
    placeholderData: (old) => old,
  });
  const entries = [...new Map(query.data?.flatMap((p) => p.entries).map((e) => [e.id, e])).values()];
  const total = Math.max(query.data?.[0]?.total ?? 0, entries.length), sureTotal = query.data?.[0]?.total !== undefined;
  const narrowed = filters.length > 0 || !!words;

  // What the figures know: names for the filters, and how many requests there should be.
  const known = useApi(['ai-gateway-counted', account.id, gateway.id, period, own], async () => {
    if (typeof chosen === 'string') return { count: null, ...NONE };
    const month = 30 * 86_400_000, to = Math.min(chosen.to, Date.now()), from = Math.max(chosen.from, to - month), day = (t: number) => new Date(t).toISOString();
    if (from < Date.now() - 2 * month) return { count: null, ...NONE };
    const data = await graphql<{ viewer: { accounts: { kinds: { count: number; dimensions: { provider: string; model: string } }[] }[] } }>(
      `query GatewayCounted($account: string!, $gateway: string!, $since: Time!, $until: Time!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            kinds: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { gateway: $gateway, datetime_geq: $since, datetime_leq: $until }, orderBy: [count_DESC]) { count dimensions { provider model } }
          }
        }
      }`,
      { account: account.id, gateway: gateway.id, since: day(from), until: day(to) },
    );
    const kinds = data.viewer.accounts[0]?.kinds ?? [], names = (of: 'provider' | 'model') => [...new Set(kinds.map((k) => k.dimensions[of]).filter(Boolean))];
    return { count: kinds.reduce((n, k) => n + k.count, 0), providers: names('provider'), models: names('model') };
  }, { keep: true, enabled: !problem });

  const why = whyEmpty({ counted: known.data?.count ?? null, collects: gateway.collect_logs, place, narrowed });
  const clear = () => { setFilters([]); setText(''); setWords(''); };
  const at = entries.findIndex((e) => e.id === open);
  const save = async () => {
    const res = await bridge.saveText(toCsv(csvOf(entries)), `${gateway.id}-requests.csv`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'The file could not be saved.');
  };
  // Filters are offered only if this storage can answer them.
  const offered = logFields(place, map, known.data ?? NONE);

  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented label="Period" value={period} onChange={setPeriod} options={periodsOf(place)} />
        {offered.length > 0 && <Filters fields={offered} value={filters} onChange={setFilters} />}
      </div>
      {period === 'own' && (
        <div className="row wrap gw-dates">
          <Field label="From"><DateInput type="datetime-local" value={own.from} onChange={(e) => setOwn({ ...own, from: e.target.value })} /></Field>
          <Field label="Until, or empty for now"><DateInput type="datetime-local" value={own.to} onChange={(e) => setOwn({ ...own, to: e.target.value })} /></Field>
        </div>
      )}
      {!gateway.collect_logs && entries.length > 0 && <LogsOff gateway={gateway}>This gateway keeps no new logs. The requests below were stored before, or were paid with credits: those are always stored, without their texts.</LogsOff>}
      <Card
        title={<><h2>Requests</h2>{entries.length > 0 && !problem && <span className="count">{num(total)}{!sureTotal && query.hasNextPage && '+'}</span>}</>}
        actions={
          <>
            <SearchBox value={text} onChange={setText} placeholder={place === 'legacy' ? 'Search labels' : 'Search in requests'} />
            <span className="row gw-tools">
              <IconButton label="Load the newest requests" disabled={query.isFetching || !!problem} onClick={() => client.resetQueries({ queryKey: key, exact: true })}><RefreshCw size={15} className={query.isFetching && !query.isFetchingNextPage ? 'spin' : ''} /></IconButton>
              <IconButton label="Save these requests as CSV, without their texts" disabled={!entries.length || !!problem} onClick={save}><Download size={15} /></IconButton>
              <IconButton label="Open the logs in the Cloudflare dashboard" onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/${DASHBOARD[place]}`)}><ExternalLink size={15} /></IconButton>
            </span>
          </>
        }
      >
        {problem ? <Empty title="Choose a period">{problem}</Empty> : (
          <Async query={place === 'legacy' || fields.data ? query : { ...fields, data: undefined }} rows={8} needs={place === 'legacy' ? NEEDS : TELEMETRY_NEED}>
            {() => !entries.length ? (
              <Empty title={why.title} action={narrowed ? <Button onClick={clear}>Clear filters</Button> : (
                <div className="row wrap gw-center">
                  {!gateway.collect_logs && <Button kind="primary" busy={busy} onClick={turnOn}>Turn on logs</Button>}
                  {gateway.collect_logs && !!known.data?.count && <Button onClick={onSwitch}>Look in {WHERE[other]}</Button>}
                </div>
              )}>{why.text}</Empty>
            ) : (
              <div className="table-wrap">
                <table className="gw-log">
                  <thead><tr><th>Time</th><th>Model</th><th>Result</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th><th className="num">Took</th></tr></thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td><button type="button" className="link" onClick={() => setOpen(e.id)}>{clock(e.time)}</button></td>
                        <td><div className="cell" title={e.model}>{e.model ?? 'Unknown model'}</div><div className="small faint cell">{providerName(e.provider)}</div></td>
                        <td><Result entry={e} /></td>
                        <td className="num">{num(e.tokensIn)}</td><td className="num">{num(e.tokensOut)}</td><td className="num">{usd(e.cost)}</td><td className="num">{took(e.ms)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Async>
        )}
        {(entries.length > 0 || query.hasNextPage) && !problem && (
          <div className="table-foot">
            <span>{entries.length > 0 ? `Showing ${num(entries.length)}${sureTotal ? ` of ${num(total)}` : ''}, newest first.` : 'Nothing in the newest requests.'} Read from {WHERE[place]}. <button type="button" className="link go" onClick={onSwitch}>Look in {WHERE[other]}</button></span>
            {query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}
          </div>
        )}
      </Card>
      {open && at >= 0 && <OneRequest key={open} entry={entries[at]} place={place} gateway={gateway} onClose={() => setOpen(null)} onNewer={at > 0 ? () => setOpen(entries[at - 1].id) : undefined} onOlder={at < entries.length - 1 ? () => setOpen(entries[at + 1].id) : undefined} />}
    </div>
  );
}

const Result = ({ entry: { failed, status, cached } }: { entry: LogEntry }) => (
  <span className="row gw-result">
    <Badge status={failed ? 'failed' : 'success'} label={status ? String(status) : failed ? 'Failed' : 'Answered'} />
    {cached && <span className="tag plain">Cache</span>}
  </span>
);

/* ---------- One request ---------- */

interface Texts { request?: unknown; response?: unknown; /** What Cloudflare keeps is no text. */ odd?: boolean }
const readJson = (text: string): unknown => { try { return JSON.parse(text); } catch { return text; } };
const pretty = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));

/** The texts are loaded when somebody opens the request, and forgotten when it is closed. */
function useTexts(entry: LogEntry, place: Place, gateway: Gateway) {
  const account = useAccount(), base = `/accounts/${account.id}/ai-gateway/gateways/${enc(gateway.id)}/logs/${enc(entry.id)}`;
  return useQuery<Texts, CfError>({
    queryKey: ['ai-gateway-texts', account.id, gateway.id, entry.id], gcTime: 0, staleTime: Infinity,
    queryFn: async () => {
      if (place === 'legacy') {
        const log = await get<LegacyDetail>(base);
        let odd = false;
        const part = async (name: 'request' | 'response', head: string | undefined, whole: boolean | undefined) => {
          if (head && whole) return readJson(head);
          if (log.collect_log_payload === false) return undefined;
          try {
            const res = await call({ path: `${base}/${name}`, raw: true });
            if (res.binary) odd = true;
            return res.text ? readJson(res.text) : undefined;
          } catch (error) {
            // Not stored. The beginning is still better than nothing.
            if (error instanceof CfError && error.status === 404) return head ? readJson(head) : undefined;
            throw error;
          }
        };
        const [request, response] = await Promise.all([part('request', log.request_head, log.request_head_complete), part('response', log.response_head, log.response_head_complete)]);
        return { request, response, odd };
      }
      const path = `/accounts/${account.id}/workers/observability/telemetry/query`, near = { filters: [], words: '', from: entry.time - 1000, to: entry.time + 1000 };
      const ask = async (one?: string) => (await call<{ events?: { events?: TelemetryEvent[] } }>({ method: 'POST', path, body: eventQuery({}, gateway, near, { one, limit: one ? 1 : 200 }) })).result?.events?.events?.find((e) => e.$metadata.id === entry.id);
      const event = (await ask(entry.id)) ?? (await ask());
      if (!event) throw new CfError([{ message: 'Cloudflare does not find this request any more. It may be older than your plan keeps it.' }], 404);
      return textsOf(event.source);
    },
  });
}

function OneRequest({ entry: e, place, gateway, onClose, onNewer, onOlder }: { entry: LogEntry; place: Place; gateway: Gateway; onClose: () => void; onNewer?: () => void; onOlder?: () => void }) {
  const query = useTexts(e, place, gateway);
  const [view, setView] = useState<'talk' | 'json'>('talk');
  const facts: [string, React.ReactNode][] = [
    ['Sent', clock(e.time)], ['Took', took(e.ms)], ['Tokens', `${num(e.tokensIn)} in, ${num(e.tokensOut)} out`], ['Cost', e.cached && !e.cost ? 'Nothing, it came from the cache' : usd(e.cost)],
    ['Provider', providerName(e.provider)], ...(e.asked ? [['Asked for', e.asked] as [string, string]] : []), ...(e.kind ? [['Kind', e.kind] as [string, string]] : []), ...(e.path ? [['Path', <span className="mono">{e.path}</span>] as [string, React.ReactNode]] : []),
    ...(e.agent ? [['App', e.agent] as [string, string]] : []), ...(e.step ? [['Fallback', `Answered at step ${e.step + 1}`] as [string, string]] : []), ['ID', <span className="mono">{e.id}</span>],
  ];
  return (
    <Dialog wide title={e.model ?? 'Request'} onClose={onClose} footer={
      <>
        <span className="row left gw-tools"><Button disabled={!onNewer} onClick={onNewer}><ChevronLeft size={14} /> Newer</Button><Button disabled={!onOlder} onClick={onOlder}>Older <ChevronRight size={14} /></Button></span>
        <Button kind="primary" onClick={onClose}>Close</Button>
      </>
    }>
      <div className="row wrap between"><Result entry={e} />{place === 'legacy' && <Rating entry={e} gateway={gateway.id} />}</div>
      <dl className="gw-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {e.labels.length > 0 && <div className="row wrap gw-labels">{e.labels.map(([name, value]) => <span key={name} className="tag plain" title={`${name}: ${value}`}>{name}: {value}</span>)}</div>}
      <div className="row wrap between gw-line">
        <Segmented label="Show the texts" value={view} onChange={setView} options={[['talk', 'Conversation'], ['json', 'JSON']]} />
        <span className="row gw-tools">
          <Button disabled={!query.data?.request} onClick={() => copy(pretty(query.data!.request), 'Request copied')}>Copy request</Button>
          <Button disabled={!query.data?.response} onClick={() => copy(pretty(query.data!.response), 'Answer copied')}>Copy answer</Button>
        </span>
      </div>
      <Async query={query} bare needs={place === 'legacy' ? NEEDS : TELEMETRY_NEED} rows={6}>
        {({ request, response, odd }) => request === undefined && response === undefined ? (
          <Empty title={odd ? 'The texts cannot be shown' : 'The texts were not stored'}>{odd ? 'They are not text, or too large.' : 'Requests that are paid with credits, or that ask for it with cf-aig-collect-log-payload: false, are stored without prompt and answer.'}</Empty>
        ) : view === 'json' ? <><Json title="Request" value={request} /><Json title="Answer" value={response} /></> : <Talk request={request} response={response} />}
      </Async>
    </Dialog>
  );
}

/** Longer texts would make the window slow. */
const LONG = 20_000;
const cut = (text: string) => (text.length > LONG ? `${text.slice(0, LONG)}\n\n…` : text);
const Json = ({ title, value }: { title: string; value: unknown }) => {
  const text = value === undefined ? 'Not stored' : pretty(value);
  return <div className="ai-code"><header><span>{title}{text.length > LONG && ', only the beginning. Copy it to get all of it'}</span></header><pre>{cut(text)}</pre></div>;
};

const WHO = { system: 'System', user: 'User', assistant: 'Model', tool: 'Tool' };
function Talk({ request, response }: { request: unknown; response: unknown }) {
  const turns = readPrompt(request), answer = readReply(response), error = answer ? null : readError(response);
  return (
    <div className="gw-talk">
      {turns ? turns.map((t, i) => (
        <section key={i} className={t.role}>
          <h3>{WHO[t.role]}</h3>
          <div>{t.role === 'system' && t.text.length > 300 ? <details><summary>{t.text.slice(0, 160).trim()}…</summary><Prose text={cut(t.text)} /></details> : t.text && <Prose text={cut(t.text)} />}{t.parts?.map((p, n) => <span key={n} className="tag plain">{p}</span>)}</div>
        </section>
      )) : <Json title="Request" value={request} />}
      {error ? <section className="failed"><h3>Error</h3><p className="break">{error}</p></section> : answer ? (
        <section className="answer">
          <h3>Answer</h3>
          <div>
            {answer.thinking && <details><summary>Thoughts of the model</summary><Prose text={cut(answer.thinking)} /></details>}
            {answer.text && <Prose text={cut(answer.text)} />}
            {answer.parts?.map((p, n) => <span key={n} className="tag plain">{p}</span>)}
            {answer.cut && <p className="small muted">The answer stopped because it reached the token limit.</p>}
          </div>
        </section>
      ) : <Json title="Answer" value={response} />}
    </div>
  );
}

/** The list does not say how a request was rated, so it is asked for among the good and the bad ones of the same moment. */
function Rating({ entry, gateway }: { entry: LogEntry; gateway: string }) {
  const account = useAccount(), base = `/accounts/${account.id}/ai-gateway/gateways/${enc(gateway)}/logs`, key = ['ai-gateway-rating', account.id, gateway, entry.id];
  const query = useApi(key, async () => {
    const near = { per_page: 50, start_date: new Date(entry.time - 1000).toISOString(), end_date: new Date(entry.time + 1000).toISOString() };
    const has = async (feedback: 1 | -1) => (await get<LegacyLog[]>(base, { ...near, feedback })).some((l) => l.id === entry.id);
    const [good, bad] = await Promise.all([has(1), has(-1)]);
    return good ? 1 : bad ? -1 : 0;
  });
  const save = useAction((feedback: 1 | 0 | -1) => call({ method: 'PATCH', path: `${base}/${enc(entry.id)}`, body: { feedback } }), { success: (n) => (n ? 'Rating saved' : 'Rating removed'), refresh: [key], needs: NEEDS });
  const now = save.isPending ? save.variables : query.data;
  const button = (value: 1 | -1, label: string, Icon: typeof ThumbsUp) => <IconButton label={label} aria-pressed={now === value} disabled={save.isPending || query.isPending} onClick={() => save.mutate(now === value ? 0 : value)}><Icon size={15} /></IconButton>;
  return <span className="row gw-rating"><span className="small muted">{now === 1 ? 'Rated good' : now === -1 ? 'Rated bad' : 'Rate the answer'}</span>{button(1, 'Good answer', ThumbsUp)}{button(-1, 'Bad answer', ThumbsDown)}</span>;
}

