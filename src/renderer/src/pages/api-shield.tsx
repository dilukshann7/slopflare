import { EyeOff, Plus, RotateCcw, Tag, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { labels as LABELS, NEEDS } from '../data/api-shield';
import { call, enc, get, getAll, graphql, useAction, useApi } from '../lib/api';
import { ANSWERS, ENDPOINT_FILES, endpointLimit, endpointProblem, identity, isRisk, labelBody, labelText, METHODS, parseEndpoints, span, tallyTraffic, tidyHost, type Answer, type Endpoint, type Found, type Operation } from '../lib/api-shield';
import { ago, dash, dateTime, num } from '../lib/format';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { FileInput } from '../ui/file-input';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, SearchBox, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { AddOn, answers, askAnswer, base, checksPath, Dashboard, EDIT, EndpointList, inParts, keyOf, many, MAX, saveEndpoints, useChecks, useOperations, useOwnAnswers, withoutAddOn } from './api-shield-parts';
import { SchemaChecks } from './api-shield-schemas';
import { SessionIdentifiers } from './api-shield-sessions';
import { TokenChecks } from './api-shield-tokens';
import { LongText } from './compute-parts';
import { Parts, type PartProps } from './zone-parts';

/** The tab "API Shield" of a domain. */
export function ApiShield(props: PartProps) {
  const { zone } = props;
  return (
    <Parts
      {...props} list={[LABELS]}
      custom={[
        { id: 'endpoints', title: 'Endpoints', show: () => <Endpoints zone={zone} /> },
        { id: 'discovered', title: 'Found by Cloudflare', show: () => <Discovered zone={zone} /> },
        { id: 'schemas', title: 'Schema checks', show: () => <SchemaChecks zone={zone} /> },
        { id: 'sessions', title: 'Session identifiers', show: () => <SessionIdentifiers zone={zone} /> },
        { id: 'tokens', title: 'JWT checks', show: () => <TokenChecks zone={zone} /> },
      ]}
    />
  );
}

/* ---------- A list of endpoints ---------- */

const PAGE = 200;

interface ListProps<T extends Endpoint> {
  title: string;
  query: Parameters<typeof Async<T[]>>[0]['query'];
  idOf: (row: T) => string;
  actions?: ReactNode;
  heads: ReactNode;
  cells: (row: T) => ReactNode;
  tools: (row: T) => ReactNode;
  /** Buttons for the chosen rows. */
  bulk: (picked: T[]) => ReactNode;
  empty: ReactNode;
  foot?: string;
  /** What the filter also looks at. */
  words?: (row: T) => string;
  onOpen?: (row: T) => void;
}

function EndpointCard<T extends Endpoint>({ title, query, idOf, actions, heads, cells, tools, bulk, empty, foot, words, onOpen }: ListProps<T>) {
  const [text, setText] = useState('');
  const [host, setHost] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const all = query.data ?? [];
  const hosts = [...new Set(all.map((o) => o.host))].sort();
  const count = `${num(all.length)}${all.length >= MAX ? '+' : ''}`;
  const search = text.toLowerCase().trim();
  const list = all.filter((o) => (!host || !hosts.includes(host) || o.host === host) && (!search || `${o.method} ${o.host}${o.endpoint} ${words?.(o) ?? ''}`.toLowerCase().includes(search)));
  const picked = list.filter((o) => selected.has(idOf(o)));
  const choose = (ids: string[], on: boolean) => setSelected((old) => { const next = new Set(old); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; });
  return (
    <Card
      title={<><h2>{title}</h2>{all.length > 0 && <span className="count">{count}</span>}</>}
      actions={
        <>
          {hosts.length > 1 && (
            <select className="shield-filter" aria-label="Host" value={hosts.includes(host) ? host : ''} onChange={(e) => { setHost(e.target.value); setLimit(PAGE); }}>
              <option value="">All hosts</option>
              {hosts.map((h) => <option key={h}>{h}</option>)}
            </select>
          )}
          {(all.length > 5 || text) && <SearchBox value={text} onChange={(v) => { setText(v); setLimit(PAGE); }} placeholder={words ? 'Filter by path or label' : 'Filter by path'} />}
          {actions}
        </>
      }
    >
      <Async query={query} needs={NEEDS} rows={6}>
        {() => !all.length ? empty : !list.length ? <Empty title="No endpoint matches">Change the filter to see other endpoints.</Empty> : (
          <>
            <div className="table-wrap">
              <table className="shield-table">
                <thead>
                  <tr>
                    <th><input type="checkbox" aria-label="Select all shown" checked={picked.length === list.length} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < list.length; }} onChange={(e) => choose(list.map(idOf), e.target.checked)} /></th>
                    <th>Endpoint</th>{heads}<th><span className="sr">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, limit).map((o) => {
                    const path = `${o.method} ${o.host}${o.endpoint}`;
                    return (
                      <tr key={idOf(o)}>
                        <td><input type="checkbox" aria-label={`Select ${path}`} checked={selected.has(idOf(o))} onChange={(e) => choose([idOf(o)], e.target.checked)} /></td>
                        <td>
                          <div className="shield-endpoint">
                            <span className={`method ${o.method}`}>{o.method}</span>
                            <div className="grow">
                              <div className="cell main mono" title={o.endpoint}>{onOpen ? <button type="button" className="link" aria-label={`Details of ${path}`} onClick={() => onOpen(o)}>{o.endpoint}</button> : o.endpoint}</div>
                              <div className="cell main small faint" title={o.host}>{o.host}</div>
                            </div>
                          </div>
                        </td>
                        {cells(o)}
                        <td className="end">{tools(o)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="table-foot">
              {picked.length ? <><span>{num(picked.length)} selected</span><div className="row wrap">{bulk(picked)}</div></> : (
                <><span>{list.length === all.length ? many(all.length) : `${num(list.length)} of ${count} endpoints`}. {all.length >= MAX && `Only the first ${num(MAX)} are shown.`} {foot}</span>{list.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Show more</Button>}</>
              )}
            </div>
          </>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Saved endpoints ---------- */

const GROUPS = 1000;

/** Requests of the last day by saved endpoint, and the labels that Cloudflare gave to it. */
async function loadTraffic(zone: string) {
  const now = Date.now(), iso = (t: number) => new Date(t).toISOString().replace(/\.\d+/, '');
  const data = await graphql<{ viewer: { zones: { groups: Parameters<typeof tallyTraffic>[0] }[] } }>(
    `query EndpointTraffic($zone: string, $since: Time, $until: Time) {
      viewer { zones(filter: { zoneTag: $zone }) {
        groups: httpRequestsAdaptiveGroups(limit: ${GROUPS}, orderBy: [count_DESC], filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball" }) {
          count dimensions { webAssetsOperationId webAssetsLabelsManaged }
        }
      } }
    }`,
    // Some plans refuse anything older than exactly one day, so leave a minute for slow answers.
    { zone, since: iso(now - 86_340_000), until: iso(now) },
  );
  return tallyTraffic(data.viewer.zones[0]?.groups ?? []);
}

type Doing = { kind: 'add' } | { kind: 'details'; id: string } | { kind: 'labels' | 'answer'; list: Operation[] };

function Endpoints({ zone }: { zone: Zone }) {
  const operations = useOperations(zone), checks = useChecks(zone), own = useOwnAnswers(zone);
  const traffic = useApi(keyOf(zone, 'traffic'), () => loadTraffic(zone.id));
  const [doing, setDoing] = useState<Doing>();
  const close = () => setDoing(undefined);

  const remove = useAction(async (list: Operation[]) => {
    for (const some of inParts(list)) await call({ method: 'DELETE', path: `${base(zone)}/operations`, body: some.map((o) => ({ operation_id: o.operation_id })) });
  }, { success: (list) => `${many(list.length)} deleted`, refresh: [keyOf(zone)], needs: EDIT });
  const askRemove = async (list: Operation[]) => {
    const one = list.length === 1;
    if (await ask({ title: one ? 'Delete this endpoint?' : `Delete ${many(list.length)}?`, body: <><EndpointList list={list} /><p style={{ marginTop: 10 }}>Cloudflare no longer compares requests to {one ? 'it' : 'them'} with a schema or asks for a token, and the figures so far are lost. Your API itself stays as it is.</p></>, action: `Delete ${one ? 'endpoint' : 'endpoints'}` })) remove.mutate(list);
  };
  const answer = useAnswer(zone);

  const labelsOf = (o: Operation) => [...new Set([...(o.labels ?? []).map((l) => l.name), ...(traffic.data?.labels.get(o.operation_id) ?? [])])];
  const usual = checks.data?.validation_default_mitigation_action;
  const paused = checks.data?.validation_override_mitigation_action === 'none';
  const showLabels = !!operations.data?.some((o) => labelsOf(o).length), showTraffic = !traffic.error, showChecks = !!usual && !!own.data;
  const allowed = endpointLimit(zone.plan.name);
  const add = <Button kind="primary" onClick={() => setDoing({ kind: 'add' })}><Plus size={15} /> Add endpoints</Button>;
  return (
    <>
      <EndpointCard
        title="Saved endpoints" query={operations} idOf={(o) => o.operation_id} words={(o) => labelsOf(o).map(labelText).join(' ')}
        actions={!!operations.data?.length && add}
        onOpen={(o) => setDoing({ kind: 'details', id: o.operation_id })}
        foot={allowed ? `Your plan allows ${num(allowed)}.` : undefined}
        heads={<>{showLabels && <th>Labels</th>}{showTraffic && <th className="num">Requests, 24 hours</th>}{showChecks && <th>If it does not fit the schema</th>}</>}
        cells={(o) => {
          const names = labelsOf(o), mine = own.data?.get(o.operation_id), schema = o.features?.schema_info?.active_schema;
          return (
            <>
              {showLabels && <td>{names.length ? <div className="shield-labels" title={names.map(labelText).join('\n')}>{names.slice(0, 2).map((n) => <span key={n} className={isRisk(n) ? 'risk' : ''}>{labelText(n)}</span>)}{names.length > 2 && <span>+{names.length - 2}</span>}</div> : <span className="faint">{dash}</span>}</td>}
              {showTraffic && <td className="num">{num(traffic.data?.requests.get(o.operation_id))}</td>}
              {showChecks && (
                <td>
                  {schema || mine ? (
                    <select
                      className="shield-select" aria-label={`If a request to ${o.method} ${o.host}${o.endpoint} does not fit the schema`} title={schema?.name && `Schema: ${schema.name}`} disabled={answer.isPending} value={mine ?? ''}
                      onChange={async (e) => { const to = (e.target.value || null) as Answer | null; if (await askAnswer(`${o.method} ${o.host}${o.endpoint}`, [mine ?? usual], to ?? usual)) answer.mutate({ list: [o], to }); }}
                    >
                      <option value="">{ANSWERS[usual]} (as the domain)</option>
                      {answers(zone).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                  ) : <span className="faint">No schema</span>}
                </td>
              )}
            </>
          );
        }}
        tools={(o) => <IconButton label={`Delete ${o.method} ${o.host}${o.endpoint}`} title="Delete" danger onClick={() => askRemove([o])}><Trash2 size={15} /></IconButton>}
        bulk={(picked) => (
          <>
            <Button onClick={() => setDoing({ kind: 'labels', list: picked })}><Tag size={14} /> Labels</Button>
            {showChecks && <Button onClick={() => setDoing({ kind: 'answer', list: picked })}>Schema action</Button>}
            <Button kind="danger" busy={remove.isPending} onClick={() => askRemove(picked)}><Trash2 size={14} /> Delete selected</Button>
          </>
        )}
        empty={<Empty title="No endpoints saved yet" action={add}>An endpoint is a method, a host and a path of your API. Save the ones you have, and Cloudflare counts their requests, compares them with a schema and looks for risks.</Empty>}
      />
      {paused && showChecks && !!operations.data?.length && <p className="part-foot small muted">All schema checks are paused, so nothing happens to any request. You can resume them under Schema checks.</p>}
      {doing?.kind === 'add' && <AddDialog zone={zone} saved={operations.data ?? []} onClose={close} />}
      {doing?.kind === 'details' && <Details zone={zone} id={doing.id} requests={traffic.data?.requests.get(doing.id)} labels={labelsOf(operations.data?.find((o) => o.operation_id === doing.id) ?? ({} as Operation))} schema={operations.data?.find((o) => o.operation_id === doing.id)?.features?.schema_info?.active_schema?.name} onClose={close} />}
      {doing?.kind === 'labels' && <LabelsDialog zone={zone} list={doing.list} onClose={close} />}
      {doing?.kind === 'answer' && usual && <AnswerDialog zone={zone} list={doing.list} usual={usual} before={doing.list.map((o) => own.data?.get(o.operation_id) ?? usual)} onClose={close} />}
    </>
  );
}

/** Sets what happens at single endpoints. Null means the action of the domain. */
const useAnswer = (zone: Zone, options: { inline?: boolean; onDone?: () => void } = {}) => useAction(async ({ list, to }: { list: Operation[]; to: Answer | null }) => {
  for (const some of inParts(list, 50)) await call({ method: 'PATCH', path: `${checksPath(zone)}/operations`, body: Object.fromEntries(some.map((o) => [o.operation_id, { mitigation_action: to }])) });
}, { success: ({ list }) => `Action set for ${many(list.length)}`, refresh: [keyOf(zone, 'own'), keyOf(zone, 'operations')], needs: EDIT, ...options });

function AnswerDialog({ zone, list, usual, before, onClose }: { zone: Zone; list: Operation[]; usual: Answer; before: Answer[]; onClose: () => void }) {
  const [to, setTo] = useState<Answer | ''>('');
  const save = useAnswer(zone, { inline: true, onDone: onClose });
  const submit = async () => {
    if (await askAnswer(many(list.length), before, to || usual)) save.mutate({ list, to: to || null });
  };
  return (
    <Dialog title={`Schema action for ${many(list.length)}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Set action</Button></>}>
      <Field label="If a request does not fit the schema" hint="Has an effect only at endpoints that a schema in use describes.">
        <select value={to} onChange={(e) => setTo(e.target.value as Answer | '')}>
          <option value="">{ANSWERS[usual]} (as the domain)</option>
          {answers(zone).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <FormError error={save.error} />
    </Dialog>
  );
}

function AddDialog({ zone, saved, onClose }: { zone: Zone; saved: Operation[]; onClose: () => void }) {
  const [mode, setMode] = useState<'one' | 'several'>('one');
  const [one, setOne] = useState<Endpoint>({ method: 'GET', host: zone.name, endpoint: '/' });
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const known = new Set(saved.map(identity));
  const save = useAction((list: Endpoint[]) => saveEndpoints(zone, list), { success: (list) => `${many(list.length)} saved`, refresh: [keyOf(zone)], needs: EDIT, inline: true, onDone: onClose });
  const change = (patch: Partial<Endpoint>) => { setProblem(''); setOne({ ...one, ...patch }); };
  const submit = () => {
    setTries((n) => n + 1);
    save.reset();
    let list: Endpoint[];
    try {
      list = mode === 'one' ? [{ ...one, host: tidyHost(one.host), endpoint: one.endpoint.trim() }] : parseEndpoints(text, zone.name);
      const wrong = mode === 'one' && endpointProblem(list[0]);
      if (wrong) throw new Error(wrong);
    } catch (e) {
      return setProblem((e as Error).message);
    }
    const fresh = list.filter((o) => !known.has(identity(o)));
    if (!fresh.length) return setProblem(list.length === 1 ? 'This endpoint is saved already.' : 'All of these endpoints are saved already.');
    setProblem('');
    save.mutate(fresh);
  };
  return (
    <Dialog title="Add endpoints" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{mode === 'one' ? 'Save endpoint' : 'Save endpoints'}</Button></>}>
      <Segmented label="How many" options={[['one', 'One'], ['several', 'Several']]} value={mode} onChange={(m) => { setMode(m); setProblem(''); save.reset(); }} />
      {mode === 'one' ? (
        <>
          <div className="shield-add">
            <Field label="Method"><select value={one.method} onChange={(e) => change({ method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Host"><input value={one.host} spellCheck={false} autoComplete="off" onChange={(e) => change({ host: e.target.value })} /></Field>
          </div>
          <Field label="Path" hint="Write a part that changes in braces, such as /users/{id}."><input className="mono" value={one.endpoint} spellCheck={false} autoComplete="off" onChange={(e) => change({ endpoint: e.target.value })} /></Field>
        </>
      ) : (
        <>
          <Field label="Endpoints, one per line" hint={`Start each line with the method. A line without a host is taken for ${zone.name}. Endpoints that are saved already are left alone.`}>
            <textarea rows={7} value={text} spellCheck={false} placeholder={`GET ${zone.name}/users/{id}\nPOST ${zone.name}/orders`} onChange={(e) => { setProblem(''); setText(e.target.value); }} />
          </Field>
          <Field label="Or read them from a file"><FileInput accept={ENDPOINT_FILES} onChange={async (e) => { const file = e.target.files?.[0]; if (file) { setProblem(''); setText(await file.text()); } }} /></Field>
        </>
      )}
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}

function LabelsDialog({ zone, list, onClose }: { zone: Zone; list: Operation[]; onClose: () => void }) {
  const labels = useResource(LABELS, zone);
  const [mode, setMode] = useState<'add' | 'take'>('add');
  const [chosen, setChosen] = useState<string[]>([]);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const save = useAction(async (picked: Row[]) => {
    for (const some of inParts(list, 50)) await call({ method: mode === 'add' ? 'POST' : 'DELETE', path: `${base(zone)}/operations/labels`, body: labelBody(some.map((o) => o.operation_id), picked as { name: string; source: string }[]) });
  }, {
    success: (picked) => `${many(picked.length, 'label')} ${mode === 'add' ? 'added to' : 'taken off'} ${many(list.length)}`,
    refresh: [keyOf(zone, 'operations'), labels.key], needs: EDIT, inline: true, onDone: onClose,
  });
  const submit = (rows: Row[]) => {
    const picked = rows.filter((l) => chosen.includes(l.name));
    setTries((n) => n + 1);
    if (!picked.length) return setProblem('Choose at least one label.');
    save.mutate(picked);
  };
  // Cloudflare gives and takes the labels of risks itself, whenever it looks at the endpoints again.
  const usable = labels.query.data?.rows.filter((l) => !isRisk(l.name)) ?? [];
  const name = list.length === 1 ? `${list[0].method} ${list[0].endpoint}` : many(list.length);
  return (
    <Dialog title={`Labels of ${name}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => submit(usable)} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!usable.length}>{mode === 'add' ? 'Add labels' : 'Take off labels'}</Button></>}>
      <Segmented label="Change" options={[['add', 'Add'], ['take', 'Take off']]} value={mode} onChange={(m) => { setMode(m); save.reset(); }} />
      <Async query={labels.query} needs={NEEDS} bare>
        {() => !usable.length ? <Empty title="No labels yet" action={<Button onClick={() => { onClose(); go('zones', zone.id, 'api-shield', LABELS.id); }}>Go to endpoint labels</Button>}>Make a label first.</Empty> : (
          <div className="stack tight">
            <div className="checks shield-checks" role="group" aria-label="Labels">
              {usable.map((l) => (
                <label key={l.name}>
                  <input type="checkbox" checked={chosen.includes(l.name)} onChange={(e) => { setProblem(''); setChosen(e.target.checked ? [...chosen, l.name] : chosen.filter((n) => n !== l.name)); }} />
                  <span className="grow">{l.name}{l.description && <span className="small muted break"> {l.description}</span>}</span>
                  {l.source === 'managed' && <span className="small faint">Cloudflare</span>}
                </label>
              ))}
            </div>
            <p className="small muted">Cloudflare’s API does not say which labels an endpoint has. The list shows those of Cloudflare that it saw in the traffic, and your own only in the dashboard.</p>
          </div>
        )}
      </Async>
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}

interface FullOperation extends Operation {
  schemas?: { learned?: Row | null; uploaded?: Row | null } | null;
}

function Details({ zone, id, requests, labels, schema, onClose }: { zone: Zone; id: string; requests?: number; labels: string[]; schema?: string; onClose: () => void }) {
  const full = useApi(keyOf(zone, 'operation', id), () => get<FullOperation>(`${base(zone)}/operations/${enc(id)}`, { feature: 'thresholds', with_schemas: true }));
  return (
    <Dialog wide title="Endpoint" onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <Async query={full} needs={NEEDS} bare>
        {(o) => {
          const limits = o.features?.thresholds, expects = [['Your schema', o.schemas?.uploaded], ['What Cloudflare learned from requests', o.schemas?.learned]].filter(([, s]) => s && Object.keys(s).length) as [string, Row][];
          return (
            <div className="stack">
              <dl className="kv-list">
                <dt>Endpoint</dt><dd className="mono">{o.method} {o.host}{o.endpoint}</dd>
                <dt>ID</dt><dd className="mono row">{o.operation_id} <CopyButton text={o.operation_id} label="Copy ID" /></dd>
                <dt>Changed</dt><dd title={dateTime(o.last_updated)}>{ago(o.last_updated)}</dd>
                {requests !== undefined && <><dt>Requests, 24 hours</dt><dd>{num(requests)}</dd></>}
                {labels.length > 0 && <><dt>Labels</dt><dd>{labels.map(labelText).join(', ')}</dd></>}
                <dt>Schema in use</dt><dd>{schema ?? 'None'}</dd>
                {!!limits?.suggested_threshold && !!limits.period_seconds && (
                  <><dt>Suggested limit</dt><dd>{num(limits.suggested_threshold)} requests per {span(limits.period_seconds)} for one session
                    <div className="small muted">Half of all sessions sent up to {num(limits.p50)}, 90% up to {num(limits.p90)}, and 99% up to {num(limits.p99)}.</div></dd></>
                )}
              </dl>
              {expects.map(([title, value]) => <div key={title} className="stack tight"><b>{title}</b><LongText text={JSON.stringify(value, null, 2)} label={title} file={`${o.method} ${o.endpoint}`} /></div>)}
            </div>
          );
        }}
      </Async>
    </Dialog>
  );
}

/* ---------- Endpoints found by Cloudflare ---------- */

const ORIGINS: Record<string, string> = { ML: 'Machine learning', SessionIdentifier: 'Session identifiers', LabelDiscovery: 'Labels' };

function Discovered({ zone }: { zone: Zone }) {
  const [state, setState] = useState<'review' | 'ignored'>('review');
  const found = useApi(keyOf(zone, 'found', state), () => getAll<Found>(`${base(zone)}/discovery/operations`, { state, order: 'traffic_stats.requests', direction: 'desc' }, 50, MAX));
  const save = useAction((list: Found[]) => saveEndpoints(zone, list), { success: (list) => `${many(list.length)} saved`, refresh: [keyOf(zone)], needs: EDIT });
  const mark = useAction(async ({ list, to }: { list: Found[]; to: 'review' | 'ignored' }) => {
    for (const some of inParts(list, 50)) await call({ method: 'PATCH', path: `${base(zone)}/discovery/operations`, body: Object.fromEntries(some.map((o) => [o.id, { state: to }])) });
  }, { success: ({ list, to }) => `${many(list.length)} ${to === 'ignored' ? 'ignored' : 'put back'}`, refresh: [keyOf(zone, 'found')], needs: EDIT });
  const busy = save.isPending || mark.isPending;
  const to = state === 'review' ? 'ignored' : 'review', Icon = to === 'ignored' ? EyeOff : RotateCcw, verb = to === 'ignored' ? 'Ignore' : 'Put back';

  if (withoutAddOn(found.error) && !found.data) return <AddOn zone={zone} title="Cloudflare does not look for endpoints here" error={found.error!}>Cloudflare can find the endpoints of your API in its traffic.</AddOn>;
  return (
    <EndpointCard
      title={state === 'review' ? 'To review' : 'Ignored'} query={found} idOf={(o) => o.id}
      actions={<Segmented label="Show" options={[['review', 'To review'], ['ignored', 'Ignored']]} value={state} onChange={setState} />}
      heads={<><th>Found by</th><th className="num">Requests</th><th>Last seen</th></>}
      cells={(o) => {
        const stats = o.features?.traffic_stats;
        return <><td>{(o.origin ?? []).map((id) => ORIGINS[id] ?? id).join(', ') || <span className="faint">{dash}</span>}</td><td className="num">{stats ? <>{num(stats.requests)} <span className="small faint">per {span(stats.period_seconds)}</span></> : dash}</td><td title={dateTime(o.last_updated)}>{ago(o.last_updated)}</td></>;
      }}
      tools={(o) => { const name = `${o.method} ${o.host}${o.endpoint}`; return <><IconButton label={`Save ${name}`} title="Save endpoint" disabled={busy} onClick={() => save.mutate([o])}><Plus size={16} /></IconButton><IconButton label={`${verb} ${name}`} title={verb} disabled={busy} onClick={() => mark.mutate({ list: [o], to })}><Icon size={15} /></IconButton></>; }}
      bulk={(picked) => <><Button busy={mark.isPending} disabled={busy} onClick={() => mark.mutate({ list: picked, to })}><Icon size={14} /> {verb}</Button><Button kind="primary" busy={save.isPending} disabled={busy} onClick={() => save.mutate(picked)}><Plus size={14} /> Save selected</Button></>}
      empty={state === 'ignored' ? <Empty title="Nothing is ignored">Endpoints that you do not want to save go here.</Empty> : <Empty title="Nothing to review" action={<Dashboard zone={zone}>Open API Shield in the dashboard</Dashboard>}>Cloudflare looks for your API in the traffic. An endpoint appears after about 500 successful requests within 10 days. This is part of API Shield, a paid add-on for Enterprise plans.</Empty>}
    />
  );
}
