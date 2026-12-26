import { ArrowUpRight, BellOff, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { alertBody, alertProblem, draftOf, filterForms, filterLabel, HOURS, messageOf, MONITOR, muteUntil, readFilters, silenceOf, summary, typeName, typesIn, valueName, type AlertDraft, type AlertPolicy, type AlertTypes, type FilterForm, type Sent, type Silence, type Source } from '../lib/alerts';
import { bridge, call, copy, enc, get, getAll, useAction, useApi, type CfError } from '../lib/api';
import { sameAlert, switched } from '../lib/billing';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { getPath, type Row } from '../lib/resource';
import { go } from '../lib/route';
import type { PagesProject, Tunnel } from '../lib/types';
import { DateInput } from '../ui/date-input';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, Page, Segmented, Switch } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import { Choices } from '../ui/steps';
import { confirmWord, EditDialog, Setting } from './media-parts';
import type { ItemProps } from './registry';
import './alerts.css';

const def = (id: string, page = 'notifications') => SECTIONS[page].find((r) => r.id === id)!;
const ALERTS = def('alerts'), LIST = ['notifications', ALERTS.id], NEEDS = 'Notifications';

/* ---------- What the pages share ---------- */

const useTypes = () => { const account = useAccount(); return useApi(['alert-types', account.id], () => get<AlertTypes>(`/accounts/${account.id}/alerting/v3/available_alerts`)); };
const useHooks = () => useResource(def('webhooks')).query.data?.rows;
/** Only for accounts with a Business domain. The others get a refusal, and have none. */
const usePagers = () => {
  const account = useAccount();
  return useApi(['pagerduty', account.id], async () => (await get<{ id: string; name: string }[] | null>(`/accounts/${account.id}/alerting/v3/destinations/pagerduty`).catch((e: CfError) => { if (e.status >= 400 && e.status < 500 && e.status !== 429) return null; throw e; })) ?? []).data ?? [];
};
const useSilences = () => {
  const account = useAccount(), key = ['silences', account.id], path = `/accounts/${account.id}/alerting/v3/silences`;
  return { key, path, query: useApi(key, async () => (await get<Silence[] | null>(path)) ?? []) };
};
/** The policy as it is now. Stops if somebody else changed it after the person saw it. */
function useFresh() {
  const { key, resolve, reload } = useResource(ALERTS);
  return {
    key, base: resolve(ALERTS.path),
    fresh: async (seen: AlertPolicy) => {
      const now = (await reload()).rows.find((r) => r.id === seen.id) as AlertPolicy | undefined;
      if (!now) throw new Error('This notification no longer exists. It may have been deleted elsewhere.');
      if (!sameAlert(seen, now)) throw new Error('This notification was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
      return now;
    },
  };
}
function useRecipients({ mechanisms: m }: AlertPolicy): { name: string; kind: string; row?: Row }[] {
  const hooks = useHooks(), pagers = usePagers();
  return [
    ...(m?.email ?? []).map((e) => ({ name: e.id ?? '', kind: 'Email' })),
    ...(m?.webhooks ?? []).map((w) => { const row = hooks?.find((h) => h.id === w.id); return { name: String(row?.name ?? 'A webhook'), kind: 'Webhook', row }; }),
    ...(m?.pagerduty ?? []).map((p) => ({ name: pagers.find((x) => x.id === p.id)?.name ?? 'A service', kind: 'PagerDuty' })),
  ];
}

/* ---------- Beside the list ---------- */

function SentTo({ row }: { row: Row }) {
  const list = useRecipients(row as AlertPolicy), muted = silenceOf(useSilences().query.data, row.id);
  const names = list.map((r) => r.name);
  return <><div className="cell" title={names.join('\n')}>{names.length ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}` : <span className="faint">Nobody</span>}</div>{muted && <div className="small faint">Muted until {dateTime(muted.end_time)}</div>}</>;
}
export const ALERT_COLUMNS: MoreColumn[] = [{ label: 'Sent to', cell: SentTo, text: true }];

export function AddAlert() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add notification</Button>{open && <AlertForm onClose={() => setOpen(false)} />}</>;
}

/* ---------- The form ---------- */

/** What a filter can be set to, from the lists of this account. */
function useChoices(source?: Source): { options?: [string, string][]; error: CfError | null } {
  const account = useAccount(), zones = useZones(), pools = useResource(def('pools', 'load-balancing'), undefined, source === 'pools').query, inputs = useResource(def('live', 'stream'), undefined, source === 'inputs').query, tokens = useResource(def('service-tokens', 'access'), undefined, source === 'tokens').query;
  const projects = useApi(['pages', account.id], () => getAll<PagesProject>(`/accounts/${account.id}/pages/projects`, {}, 10), { enabled: source === 'projects' });
  const tunnels = useApi(['alert-tunnels', account.id], () => getAll<Tunnel>(`/accounts/${account.id}/cfd_tunnel`, { is_deleted: false }, 100), { enabled: source === 'tunnels' });
  const from = (query: { data?: { rows: Row[] }; error: CfError | null }, id: string, name: string) => ({ options: query.data?.rows.map((r): [string, string] => [String(getPath(r, id)), String(getPath(r, name) || getPath(r, id))]), error: query.error });
  const list = <T extends { id: string; name: string }>(query: { data?: T[]; error: CfError | null }, id: 'id' | 'name' = 'id') => ({ options: query.data?.map((x): [string, string] => [x[id], x.name]), error: query.error });
  switch (source) {
    case 'zones': return list(zones);
    case 'zoneNames': return list(zones, 'name');
    case 'pools': return from(pools, 'id', 'name');
    case 'inputs': return from(inputs, 'uid', 'meta.name');
    case 'tokens': return from(tokens, 'id', 'name');
    case 'projects': return list(projects as { data?: { id: string; name: string }[]; error: CfError | null });
    case 'tunnels': return list(tunnels);
    default: return { error: null };
  }
}

function Checks({ label, hint, options, value, onChange, none }: { label: string; hint?: ReactNode; options?: [string, string][]; value: string[]; onChange: (value: string[]) => void; none: string }) {
  // What is chosen and not in the list, for example something that was deleted, can still be taken out.
  const all = options && [...options, ...value.filter((id) => !options.some(([o]) => o === id)).map((id): [string, string] => [id, id])];
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="checks">
        {!all ? <span className="hint">Loading</span> : !all.length ? <span className="hint" style={{ padding: 6 }}>{none}</span> : all.map(([id, text]) => <label key={id}><input type="checkbox" checked={value.includes(id)} onChange={() => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])} /> {text}</label>)}
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

function FilterInput({ form: f, value, onChange }: { form: FilterForm; value: string[]; onChange: (value: string[]) => void }) {
  const { options = f.options, error } = useChoices(f.source), label = f.needed ? f.label : `${f.label} (optional)`;
  // Without the list, the IDs can still be entered.
  if (f.kind === 'lines' || error) return <Field label={label} hint={error ? `Could not load the list: ${error.message}. You can enter IDs, one per line.` : f.hint ?? 'One value per line'}><textarea rows={2} value={value.join('\n')} spellCheck={false} onChange={(e) => onChange(e.target.value.split('\n'))} /></Field>;
  if (f.kind === 'number') return <Field label={label} hint={f.hint}><input inputMode="decimal" value={value[0] ?? ''} onChange={(e) => onChange([e.target.value])} /></Field>;
  if (f.kind === 'select') return <Field label={label} hint={f.hint}><select value={value[0] ?? ''} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}><option value="">{!options ? 'Loading' : f.needed ? 'Choose one' : 'Any'}</option>{options?.map(([id, text]) => <option key={id} value={id}>{text}</option>)}{value[0] && !options?.some(([id]) => id === value[0]) && <option value={value[0]}>{valueName(value[0])}</option>}</select></Field>;
  return <Checks label={label} hint={f.hint ?? (f.needed ? undefined : 'Without a choice, all of them count.')} options={options} value={value} onChange={onChange} none="There is nothing to choose yet." />;
}

function AlertForm({ alert: given, onClose }: { alert?: AlertPolicy; onClose: () => void }) {
  // As it was when the form opened. The list is loaded again meanwhile.
  const [old] = useState(given), [start] = useState(() => draftOf(given)), [d, setDraft] = useState(start), [json, setJson] = useState<string | null>(null);
  const types = useTypes(), hooks = useHooks(), pagers = usePagers(), { key, base, fresh } = useFresh();
  const set = (change: Partial<AlertDraft>) => setDraft((now) => ({ ...now, ...change }));
  const type = types.data && typesIn(types.data).find((t) => t.type === d.type), forms = filterForms(type), monitor = d.type === MONITOR;
  const draft = () => (json === null ? d : { ...d, filters: readFilters(json) });
  /** Filters that this app has no field for. They stay as they are. */
  const others = monitor ? [] : Object.keys(d.filters).filter((k) => !forms.some((f) => f.key === k) && d.filters[k]?.length);
  const choose = (next: string) => { const picked = types.data && typesIn(types.data).find((t) => t.type === next); setJson(null); set({ type: next, filters: {}, ...((!d.name || d.name === type?.display_name) && picked && { name: picked.display_name }) }); };
  return (
    <EditDialog
      title={old ? `Edit ${old.name}` : 'Add notification'} action={old ? 'Save' : 'Add notification'} needs={NEEDS} success={old ? 'Changes saved' : 'Notification added'} refresh={[key]} onClose={onClose}
      problem={() => { try { return alertProblem(draft(), json === null && !monitor ? forms : []); } catch (e) { return (e as Error).message; } }}
      body={() => (old && JSON.stringify(draft()) === JSON.stringify(start) ? null : draft())}
      save={async (next) => (old ? call({ method: 'PUT', path: `${base}/${enc(old.id)}`, body: alertBody(next, await fresh(old)) }) : call({ method: 'POST', path: base, body: alertBody(next) }))}
    >
      {old ? <p className="muted">{type?.description ?? typeName(types.data, d.type)}</p> : (
        <Field label="Tell me about" hint={type?.description ?? (types.error ? `Could not load the choices: ${types.error.message}` : undefined)}>
          <select value={d.type} onChange={(e) => choose(e.target.value)}>
            <option value="">{types.isLoading ? 'Loading' : 'Choose one'}</option>
            {Object.entries(types.data ?? {}).map(([group, list]) => { const shown = list.filter((t) => t.type !== MONITOR); return shown.length > 0 && <optgroup key={group} label={group}>{shown.map((t) => <option key={t.type} value={t.type}>{t.display_name}</option>)}</optgroup>; })}
          </select>
        </Field>
      )}
      {d.type && (
        <>
          <Field label="Name"><input value={d.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          {monitor ? <p className="note-box">This one runs a query of its own. What it looks at can only be changed in the Cloudflare dashboard.</p>
            : json !== null ? <Field label="Filters as JSON" hint="A list of texts for each filter"><textarea rows={5} value={json} spellCheck={false} onChange={(e) => setJson(e.target.value)} /></Field>
            : forms.map((f) => <FilterInput key={`${d.type} ${f.key}`} form={f} value={d.filters[f.key] ?? []} onChange={(v) => set({ filters: { ...d.filters, [f.key]: v } })} />)}
          {!monitor && json === null && others.length > 0 && <p className="small muted">Also set, and kept as it is: {others.map(filterLabel).join(', ')}.</p>}
          {!monitor && (forms.length > 0 || others.length > 0) && json === null && <button type="button" className="link al-json" onClick={() => setJson(JSON.stringify(d.filters, null, 2))}>Edit filters as JSON</button>}
          <Field label="Send email to" hint="One address per line"><textarea rows={2} value={d.emails} spellCheck={false} placeholder="you@example.com" onChange={(e) => set({ emails: e.target.value })} /></Field>
          {!!hooks?.length && <Checks label="Send to webhooks" options={hooks.map((h): [string, string] => [h.id, h.name])} value={d.webhooks} onChange={(webhooks) => set({ webhooks })} none="" />}
          {pagers.length > 0 && <Checks label="Send to PagerDuty" options={pagers.map((p): [string, string] => [p.id, p.name])} value={d.pagerduty} onChange={(pagerduty) => set({ pagerduty })} none="" />}
          <Field label="Note (optional)"><input value={d.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        </>
      )}
    </EditDialog>
  );
}

/* ---------- One notification ---------- */

export function AlertPage({ id }: ItemProps) {
  const { query } = useResource(ALERTS), types = useTypes().data, alert = query.data?.rows.find((r) => r.id === id) as AlertPolicy | undefined;
  return (
    <Page title={alert ? alert.name : undefined} back={{ label: 'Notifications', onClick: () => go(...LIST) }} sub={alert && typeName(types, alert.alert_type)} actions={alert && <Tools alert={alert} />}>
      <Async query={query} needs={NEEDS}>{() => (alert ? <Alert alert={alert} /> : <Card><Empty title="This notification no longer exists">It may have been deleted since the list was loaded.</Empty></Card>)}</Async>
    </Page>
  );
}

function Tools({ alert }: { alert: AlertPolicy }) {
  const { base } = useFresh(), [open, setOpen] = useState<'edit' | 'mute' | null>(null), to = useRecipients(alert).map((r) => r.name);
  const test = useAction(() => call({ method: 'POST', path: `${base}/${enc(alert.id)}/test`, body: {} }), { success: 'Test sent. It can take a minute to arrive', refresh: [['alert-history']], needs: NEEDS });
  return (
    <>
      <Button busy={test.isPending} disabled={!to.length} onClick={async () => { if (await ask({ title: 'Send a test?', body: `Cloudflare sends a made-up message to ${to.join(', ')}.`, action: 'Send test', safe: true })) test.mutate(); }}>{!test.isPending && <Send size={14} />} Send test</Button>
      <Button onClick={() => setOpen('mute')}><BellOff size={14} /> Mute</Button>
      <Button kind="primary" onClick={() => setOpen('edit')}><Pencil size={14} /> Edit</Button>
      {open === 'edit' && <AlertForm alert={alert} onClose={() => setOpen(null)} />}
      {open === 'mute' && <Mute alert={alert} onClose={() => setOpen(null)} />}
    </>
  );
}

function Mute({ alert, onClose }: { alert: AlertPolicy; onClose: () => void }) {
  const { key, path, query } = useSilences(), [hours, setHours] = useState('1'), [own, setOwn] = useState(''), result = () => muteUntil(hours, own);
  return (
    <EditDialog
      title={`Mute ${alert.name}`} action="Mute" needs={NEEDS} success="Notification muted" refresh={[key]} onClose={onClose}
      problem={() => { const r = result(); return 'problem' in r ? r.problem : null; }} body={() => (result() as { until: string }).until}
      save={async (end_time) => {
        // One that is running gets a new end, so that two of them do not contradict each other.
        const now = silenceOf(await get<Silence[]>(path).catch(() => query.data), alert.id), start_time = new Date().toISOString();
        return now ? call({ method: 'PUT', path, body: [{ id: now.id, start_time, end_time }] }) : call({ method: 'POST', path, body: [{ policy_id: alert.id, start_time, end_time }] });
      }}
    >
      <Choices label="For how long?" value={hours} onChange={setHours} options={HOURS.map(([id, label]) => [id, label])} />
      {hours === 'own' && <Field label="Until" hint="In your local time"><DateInput type="datetime-local" value={own} onChange={(e) => setOwn(e.target.value)} /></Field>}
      <p className="muted small">Nothing is sent until then. What happened meanwhile still appears under “Sent notifications”.</p>
    </EditDialog>
  );
}

/** The names of what a filter chose from a list of the account. */
function Names({ source, values }: { source: Source; values: string[] }) {
  const { options } = useChoices(source);
  return <>{values.map((v) => options?.find(([id]) => id === v)?.[1] ?? v).join(', ')}</>;
}
/** One filter in words. */
const FilterLine = ({ form, name, values }: { form?: FilterForm; name: string; values: string[] }) => <><dt>{form?.label ?? filterLabel(name)}</dt><dd>{form?.source ? <Names source={form.source} values={values} /> : values.map((v) => form?.options?.find(([id]) => id === v)?.[1] ?? (form?.kind === 'number' ? num(Number(v)) : valueName(v))).join(', ')}</dd></>;

function Alert({ alert }: { alert: AlertPolicy }) {
  const types = useTypes().data, type = types && typesIn(types).find((t) => t.type === alert.alert_type), forms = filterForms(type), to = useRecipients(alert), silences = useSilences(), muted = silenceOf(silences.query.data, alert.id), { key, base, fresh } = useFresh();
  const turn = useAction(async (on: boolean) => call({ method: 'PUT', path: `${base}/${enc(alert.id)}`, body: switched(await fresh(alert), on) }), { success: (on) => `${alert.name} is ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const loud = useAction(() => call({ method: 'DELETE', path: `${silences.path}/${enc(muted!.id)}` }), { success: 'Notification is no longer muted', refresh: [silences.key], needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path: `${base}/${enc(alert.id)}` }), { success: 'Notification deleted', refresh: [key], needs: NEEDS, onDone: () => leave([...LIST, alert.id], ...LIST) });
  const filters = Object.entries(alert.filters ?? {}).filter(([, v]) => v?.length);
  return (
    <div className="stack">
      {muted && <div className="note-box al-muted"><BellOff size={16} /><div className="grow">Muted until {dateTime(muted.end_time)}. Nothing is sent before that.</div><Button busy={loud.isPending} onClick={() => loud.mutate()}>End mute</Button></div>}
      <div className="al-half">
        <Card title="What it tells you about" pad>
          <p>{type?.description ?? typeName(types, alert.alert_type)}</p>
          {alert.alert_type === MONITOR ? <p className="muted">It runs a query of its own, which stands in the Cloudflare dashboard.</p> : filters.length > 0 ? <dl className="kv-list al-facts">{filters.map(([k, v]) => <FilterLine key={k} name={k} form={forms.find((f) => f.key === k)} values={v} />)}</dl> : forms.length > 0 && <p className="muted">Without a filter, so it covers everything of this kind.</p>}
          {alert.description && <p className="muted al-facts">{alert.description}</p>}
        </Card>
        <Card title="Where it goes">
          {!to.length ? <p className="muted al-none">Nobody gets it. Add an address or a webhook with “Edit”.</p> : (
            <ul className="al-to">{to.map((r, i) => <li key={i}><span className="grow"><b className="truncate">{r.name}</b><small>{r.kind}{r.row?.last_success && `, last delivered ${ago(r.row.last_success)}`}</small></span>{r.row?.last_failure && !(Date.parse(r.row.last_success) > Date.parse(r.row.last_failure)) && <Badge status="failed" label={`Failed ${ago(r.row.last_failure)}`} />}</li>)}</ul>
          )}
        </Card>
      </div>
      <SentList policy={alert.id} />
      <Card title="Settings">
        <Setting title="Send this notification" action={<Switch label={`On: ${alert.name}`} checked={alert.enabled} disabled={turn.isPending} onChange={async (on) => { if (on || (await ask({ title: `Turn off ${alert.name}?`, body: 'You are not told about this any more, until you turn it on again.', action: 'Turn off' }))) turn.mutate(on); }} />}>{alert.enabled ? 'It is on.' : 'It is off, so nothing is sent.'}</Setting>
        <Setting title="Delete this notification" action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${alert.name}?`, body: 'You are no longer told about this. What was already sent stays in the list.', action: 'Delete notification', typeToConfirm: confirmWord(alert.name) })) remove.mutate(); }}><Trash2 size={14} /> Delete</Button>}>To stop it only for a while, mute it.</Setting>
      </Card>
    </div>
  );
}

/* ---------- What was sent ---------- */

type Days = '7' | '30' | '90';
const PER = 100;

/** Everything that was sent, or only what belongs to one notification. */
export function SentList({ policy }: { policy?: string }) {
  const account = useAccount(), [days, setDays] = useState<Days>('30'), [picked, setPicked] = useState(''), [open, setOpen] = useState<Sent | null>(null), hooks = useHooks(), types = useTypes().data;
  const alerts = (useResource(ALERTS).query.data?.rows ?? []) as AlertPolicy[], only = policy ?? picked;
  const query = useInfiniteQuery<{ rows: Sent[]; since: string; before: string; total?: number }, CfError, Sent[], unknown[], { page: number; since: string; before: string } | undefined>({
    queryKey: ['alert-history', account.id, days],
    queryFn: async ({ pageParam }) => {
      const now = Date.now(), { page, since, before } = pageParam ?? { page: 1, since: new Date(now - Number(days) * 86_400_000).toISOString(), before: new Date(now).toISOString() };
      const res = await call<Sent[] | null>({ path: `/accounts/${account.id}/alerting/v3/history`, query: { since, before, page, per_page: PER } });
      return { rows: res.result ?? [], since, before };
    },
    initialPageParam: undefined,
    getNextPageParam: ({ rows, since, before }, all) => (rows.length < PER ? undefined : { page: all.length + 1, since, before }),
    select: (data) => data.pages.flatMap((p) => p.rows),
    placeholderData: (old) => old,
  });
  const rows = (query.data ?? []).filter((s) => !only || s.policy_id === only), to = (s: Sent) => (s.mechanism_type === 'webhook' ? String(hooks?.find((h) => h.id === s.mechanism)?.name ?? s.mechanism ?? dash) : s.mechanism ?? dash);
  return (
    <Card title={<><h2>{policy ? 'Sent lately' : 'Sent notifications'}</h2>{rows.length > 0 && <span className="count">{num(rows.length)}{query.hasNextPage && '+'}</span>}</>} actions={
      <div className="row wrap al-tools">
        {!policy && alerts.length > 0 && <select aria-label="Notification" value={picked} onChange={(e) => setPicked(e.target.value)}><option value="">All notifications</option>{alerts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <Segmented<Days> label="Time" value={days} onChange={setDays} options={[['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} />
      </div>
    }>
      <Async query={query} rows={4} needs={NEEDS}>
        {() => !rows.length ? <Empty title="Nothing was sent in this time">{query.hasNextPage ? 'Only the newest entries were looked through. Load more to see older ones.' : 'Cloudflare keeps this list for 30 days, and for 90 days with an Enterprise plan.'}</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Sent</th>{!policy && <th>Notification</th>}<th>What it said</th><th>To</th></tr></thead>
              <tbody>{rows.map((s) => (
                <tr key={s.id}>
                  <td className="al-when"><button type="button" className="link" onClick={() => setOpen(s)}>{dateTime(s.sent)}</button><div className="small faint">{ago(s.sent)}</div></td>
                  {!policy && <td><div className="cell" title={s.name}>{s.name || dash}</div><div className="small faint cell">{typeName(types, s.alert_type ?? '')}</div></td>}
                  <td><div className="al-text" title={summary(s)}>{summary(s) || <span className="faint">No text</span>}</div></td>
                  <td><div className="cell" title={to(s)}>{to(s)}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Async>
      {query.isFetchNextPageError && <p className="form-error al-none" role="alert">{query.error.message}</p>}
      {query.hasNextPage && <div className="table-foot"><span>{num(query.data?.length)} loaded</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button></div>}
      {open && <Message sent={open} to={to(open)} known={!policy && alerts.some((a) => a.id === open.policy_id)} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function Message({ sent, to, known, onClose }: { sent: Sent; to: string; /** Its notification still exists. */ known: boolean; onClose: () => void }) {
  const { text, facts } = messageOf(sent.alert_body);
  return (
    <Dialog wide title={sent.name || 'Notification'} onClose={onClose} footer={<><Button className="left" onClick={() => copy(sent.alert_body ?? '', 'Message copied')}>Copy message</Button>{known && <Button onClick={() => { onClose(); go(...LIST, sent.policy_id!); }}>Open notification</Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}>
      <p className="muted">Sent {dateTime(sent.sent)} to {to}</p>
      {text && <div className="inset al-message">{text}</div>}
      {facts.length > 0 && <dl className="kv-list">{facts.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {!text && !facts.length && <p className="muted">Cloudflare did not keep the text of this message.</p>}
    </Dialog>
  );
}

/** Beside the webhooks, because the other services are connected in the dashboard. */
export function ConnectPager() {
  const account = useAccount();
  return <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/notifications/destinations`)}><ArrowUpRight size={14} /> Connect PagerDuty</Button>;
}
