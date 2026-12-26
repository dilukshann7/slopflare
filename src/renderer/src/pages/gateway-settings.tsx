import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, graphql, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { dateTime, num, percent } from '../lib/format';
import { changesOf, countOf, deleteOld, FORMS, lasting, limitText, readHeaders, roomQuestion, storage, type Gateway, type LegacyLog, type Otel } from '../lib/gateway';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { ask, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { FormDialog } from '../ui/resource';
import { FIGURES_NEED, NEEDS, useGateway, useSettings, useTurnOnLogs, type GatewayTabProps } from './gateway-data';
import { useLogging } from './gateway-logs';

const PRICES = 'https://developers.cloudflare.com/observability/pricing/';
const CREDITS = 'https://developers.cloudflare.com/ai-gateway/features/unified-billing/';

/** A setting with its state in words, and the way to change it at the right. */
const Line = ({ title, children, control }: { title: string; children: ReactNode; control?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><p>{children}</p></div>{control}</div>;

type Open = keyof typeof FORMS | 'delete' | null;

export function GatewaySettings({ gateway: g }: GatewayTabProps) {
  const save = useSettings(g.id);
  const logs = useTurnOnLogs(g.id), { query: place } = useLogging();
  const [open, setOpen] = useState<Open>(null);
  const busy = save.isPending || logs.busy;
  const set = (change: Row, done: string) => save.mutate({ change, done });
  /** Switches save at once, so those that somebody may regret ask first. */
  const sure = async (question: Parameters<typeof ask>[0], change: Row, done: string) => { if (await ask(question)) set(change, done); };
  const edit = (name: keyof typeof FORMS) => <Button disabled={busy} aria-label={`Change: ${FORMS[name].title}`} onClick={() => setOpen(name)}><Pencil size={13} /> Change</Button>;
  const legacy = (place.data?.platform ?? 'legacy') === 'legacy', limit = limitText(g);

  return (
    <div className="stack">
      <Card title="Logs">
        <Line title="Keep logs" control={<Switch label="Keep logs" checked={g.collect_logs} disabled={busy} onChange={(on) => (on ? logs.turnOn() : sure({ title: 'Turn off logs?', body: `New requests are not stored any more, so you can no longer open them. The figures go on, and logs that are stored already stay. Requests that are paid with credits are always stored, without their texts.${g.log_classification ? ' Conversations are no longer sorted by task, because that needs logs.' : ''}`, action: 'Turn off logs' }, { collect_logs: false }, 'Logs are off for new requests'))} />}>
          {g.collect_logs ? 'Every request is stored with its prompt and answer.' : 'Requests are only counted.'}
        </Line>
        <Line title="Sort conversations by task" control={<Switch label="Sort conversations by task" checked={!!g.log_classification} disabled={busy || !g.collect_logs} onChange={(on) => (on ? sure({ title: 'Sort conversations by task?', body: 'Cloudflare then reads the stored prompts and answers of new requests, to say what they are about and whether the model fits.', action: 'Turn on', safe: true }, { log_classification: true }, 'New conversations are sorted by task') : set({ log_classification: false }, 'New conversations are not sorted any more'))} />}>
          {g.collect_logs ? 'Cloudflare reads the stored texts and shows under Analytics where a cheaper model would do.' : 'This needs logs.'}
        </Line>
        {place.data && legacy && <Stored gateway={g} change={edit('storage')} onDelete={() => setOpen('delete')} />}
        {place.data && !legacy && <Line title="Stored logs" control={<Button onClick={() => bridge.openExternal(PRICES)}>See the prices</Button>}>They are kept in Workers Observability, for as long as your plan says. They count as Workers Logs.</Line>}
        {place.data?.migration_available && legacy && <Move />}
      </Card>

      <Card title="Requests">
        <Line title="Cache" control={edit('cache')}>{g.cache_ttl ? `The same request gets the same answer for ${lasting(g.cache_ttl)}, without a new cost.` : 'Off. Every request goes to the provider.'}</Line>
        <Line title="Request limit" control={edit('limit')}>{limit ? `At most ${limit}. More are refused.` : 'Off. Apps can send as many requests as they like.'}</Line>
        <Line title="Try again after an error" control={edit('retries')}>{g.retry_max_attempts ? `Up to ${g.retry_max_attempts} time${g.retry_max_attempts === 1 ? '' : 's'}${g.retry_delay ? `, after ${num(g.retry_delay)} ms${g.retry_backoff && g.retry_backoff !== 'constant' ? ' and then longer' : ''}` : ''}.` : 'Off. An app gets the error of the provider at once.'}</Line>
      </Card>

      <Card title="Access and payment">
        <Line title="Require a Cloudflare token" control={g.authentication ? <Badge status="on" label="On" /> : <Switch label="Require a Cloudflare token" checked={false} disabled={busy} onChange={() => sure({ title: 'Require a Cloudflare token?', body: 'Apps that do not send a Cloudflare API token with the permission AI Gateway Run are refused at once. Cloudflare does not let you turn this off again.', action: 'Require a token', typeToConfirm: g.id }, { authentication: true }, 'This gateway needs a token now')} />}>
          {g.authentication ? 'Only apps with a token of your account get through. This cannot be turned off again.' : 'Everybody who knows the address can send requests, and fill your logs.'}
        </Line>
        <Line title="Only with your own keys" control={<Switch label="Only with your own keys" checked={!!g.byok_only} disabled={busy} onChange={(on) => sure(on ? { title: 'Only allow your own keys?', body: 'Requests to other providers fail if the app sends no key and none is stored for this gateway. Nothing is paid with credits by accident.', action: 'Only own keys' } : { title: 'Allow requests without your own key?', body: 'Cloudflare then pays the provider with the credits of your account if a request has no key.', action: 'Allow' }, { byok_only: on }, on ? 'Only requests with your own keys get through' : 'Credits are used if there is no key')} />}>
          {g.byok_only ? 'A request without a key of the provider is refused.' : 'A request without a key of the provider is paid with the credits of your account.'}
        </Line>
        <Line title="Pay for Workers AI with credits" control={<Switch label="Pay for Workers AI with credits" checked={g.workers_ai_billing_mode === 'unified'} disabled={busy} onChange={(on) => sure(on ? { title: 'Pay for Workers AI with credits?', body: 'Workers AI requests through this gateway take their price from your AI Gateway credits right away. Without credits they fail.', action: 'Use credits' } : { title: 'Pay for Workers AI at the end of the month?', body: 'Workers AI requests through this gateway go on your normal Cloudflare bill.', action: 'Use the bill' }, { workers_ai_billing_mode: on ? 'unified' : 'postpaid' }, on ? 'Workers AI is paid with credits' : 'Workers AI goes on the bill')} />}>
          {g.workers_ai_billing_mode === 'unified' ? 'Models of Workers AI use up your credits.' : 'Models of Workers AI are on your normal Cloudflare bill.'} <button type="button" className="link go" onClick={() => bridge.openExternal(CREDITS)}>About credits</button>
        </Line>
        <Line title="Providers must not keep the texts" control={<Switch label="Providers must not keep the texts" checked={!!g.zdr} disabled={busy} onChange={(on) => (on ? sure({ title: 'Only use providers that keep nothing?', body: 'Requests that are paid with credits then go only to addresses of providers that do not keep prompts and answers. Some models do not offer that. Requests with your own keys and your own logs stay as they are.', action: 'Turn on', safe: true }, { zdr: true }, 'Zero data retention is on') : sure({ title: 'Let providers keep the texts?', body: 'Providers may then store the prompts and answers of requests that are paid with credits, as their own rules say.', action: 'Turn off' }, { zdr: false }, 'Zero data retention is off'))} />}>
          Zero data retention, for requests that are paid with credits.
        </Line>
      </Card>

      <Exports gateway={g} />
      <Remove gateway={g} />

      {open === 'delete' && <DeleteLogs gateway={g} onClose={() => setOpen(null)} />}
      {open && open !== 'delete' && <SettingDialog name={open} gateway={g} onClose={() => setOpen(null)} />}
    </div>
  );
}

function SettingDialog({ name, gateway, onClose }: { name: keyof typeof FORMS; gateway: Gateway; onClose: () => void }) {
  const g = useOpened(gateway), save = useSettings(g.id, true), account = useAccount(), client = useQueryClient(), { title, note, fields, start, change } = FORMS[name];
  return (
    <FormDialog
      title={title} note={note} action="Save" mode="edit" json={false} fields={fields} row={start(g)}
      body={(values) => changesOf(g, change(values))}
      confirm={(next) => roomQuestion(g, next, client.getQueryData<number | null>(storedKey(account.id, g.id)))}
      send={async (next) => { if (Object.keys(next as Row).length) await save.mutateAsync({ change: next as Row, seen: g }); onClose(); }}
      onClose={onClose}
    />
  );
}

/* ---------- Stored logs ---------- */

const storedKey = (account: string, gateway: string) => ['ai-gateway-stored', account, gateway];

function Stored({ gateway: g, change, onDelete }: { gateway: Gateway; change: ReactNode; onDelete: () => void }) {
  const account = useAccount();
  const query = useApi(storedKey(account.id, g.id), async () => {
    const data = await graphql<{ viewer: { accounts: { sizes: { max: { rows: number } }[] }[] } }>(
      `query GatewayStored($account: string!, $gateway: string!, $since: Time!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            sizes: aiGatewaySizeAdaptiveGroups(limit: 1, filter: { gateway: $gateway, datetime_geq: $since }, orderBy: [datetimeHour_DESC]) { max { rows } dimensions { datetimeHour } }
          }
        }
      }`,
      { account: account.id, gateway: g.id, since: new Date(Date.now() - 7 * 86_400_000).toISOString() },
    );
    return data.viewer.accounts[0]?.sizes[0]?.max.rows ?? null;
  });
  const rows = query.data ?? null, { limit, full, near, stops } = storage(rows ?? 0, g);
  return (
    <div className="setting gw-stored">
      <div className="grow">
        <h3>Stored logs</h3>
        <p>{rows === null ? (query.error ? `The number of stored logs is not known. ${explain(query.error, FIGURES_NEED)}` : query.isPending ? 'Counting' : 'Cloudflare has not counted the stored logs in the last 7 days.') : <>{num(rows)}{limit ? ` of ${num(limit)}, ${percent(rows, limit)}` : ''}. {limit ? (stops ? 'When it is full, no more are stored.' : 'When it is full, the oldest ones are deleted.') : 'There is no limit of your own.'}</>}</p>
        {rows !== null && limit && <div className={`bar-track gw-track ${full ? 'full' : ''}`}><i style={{ width: `${Math.min(100, (rows / limit) * 100)}%` }} /></div>}
        {rows !== null && near && stops && <p className="gw-warn">{full ? 'New requests are not stored. Delete old logs or make more room.' : 'It is nearly full. Delete old logs, or let Cloudflare delete the oldest ones.'}</p>}
      </div>
      <span className="row wrap gw-end">{change}<Button kind="danger" onClick={onDelete}>Delete logs</Button></span>
    </div>
  );
}

function Move() {
  const account = useAccount(), { path, key } = useLogging();
  const move = useAction(() => call({ method: 'PATCH', path }), { success: 'New requests are kept in Workers Observability', refresh: [key, ['ai-gateway-logs', account.id]], needs: NEEDS });
  const start = async () => {
    if (await ask({ title: 'Keep logs in Workers Observability?', body: 'This changes all gateways of the account, and it cannot be undone. New requests are kept for a few days, as your plan for Workers Logs says, and not until you delete them. They cost what Workers Logs cost. Ratings and the room for logs of a gateway are not there. Save what you still need from the old logs first.', action: 'Move', typeToConfirm: 'move' })) move.mutate();
  };
  return <Line title="Workers Observability" control={<Button busy={move.isPending} onClick={start}>Move there</Button>}>Your account can keep the logs beside those of your Workers. New accounts already do. <button type="button" className="link go" onClick={() => bridge.openExternal(PRICES)}>See the prices</button></Line>;
}

const AGES: [string, string][] = [['7', 'Older than 7 days'], ['30', 'Older than 30 days'], ['90', 'Older than 90 days'], ['365', 'Older than a year'], ['0', 'All logs until now']];
/** How long one request of the list is. */
const PER_PAGE = 50;

function DeleteLogs({ gateway: g, onClose }: { gateway: Gateway; onClose: () => void }) {
  const account = useAccount(), client = useQueryClient(), path = `/accounts/${account.id}/ai-gateway/gateways/${enc(g.id)}/logs`;
  const [age, setAge] = useState('30');
  const [done, setDone] = useState(0);
  // Fixed when the choice is made, so that what was counted is what gets deleted.
  const [now] = useState(() => Date.now());
  const before = now - Number(age) * 86_400_000, end = new Date(before).toISOString();
  const count = async () => countOf((await call({ path, query: { per_page: 1, end_date: end } })).resultInfo) ?? 0;
  const found = useApi(['ai-gateway-old', account.id, g.id, age], count);
  const remove = useAction(() => deleteOld({
    count,
    timeOf: async (place) => { const page = Math.ceil(place / PER_PAGE), list = (await call<LegacyLog[]>({ path, query: { per_page: PER_PAGE, page, order_by: 'created_at', order_by_direction: 'asc' } })).result ?? []; const hit = list[(place - 1) % PER_PAGE]; return hit && Date.parse(hit.created_at); },
    remove: (many) => call({ method: 'DELETE', path, query: { order_by: 'created_at', order_by_direction: 'asc', limit: many } }),
  }, before, setDone), {
    success: 'Logs deleted', refresh: [['ai-gateway-logs', account.id, g.id], ['ai-gateway-old', account.id, g.id], storedKey(account.id, g.id)], needs: NEEDS, inline: true, onDone: onClose,
  });
  const many = found.data ?? 0;
  const start = async () => {
    if (!many || remove.isPending) return;
    if (await ask({ title: `Delete ${many.toLocaleString('en-US')} log${many === 1 ? '' : 's'}?`, body: `${age === '0' ? 'All logs of this gateway' : `All logs of this gateway from before ${dateTime(before)}`} are deleted, with their prompts, answers and ratings. This cannot be undone. The figures stay.`, action: 'Delete logs', typeToConfirm: g.id })) { setDone(0); remove.mutate(); }
  };
  const close = () => { if (!remove.isPending) { void client.invalidateQueries({ queryKey: storedKey(account.id, g.id) }); onClose(); } };
  return (
    <Dialog title="Delete logs" stay={remove.isPending} loose onClose={close} onSubmit={start} footer={<><Button disabled={remove.isPending} onClick={close}>Cancel</Button><Button type="submit" kind="danger" className="solid" busy={remove.isPending} disabled={!many}>Delete logs</Button></>}>
      <Field label="Which logs"><select value={age} disabled={remove.isPending} onChange={(e) => { setAge(e.target.value); setDone(0); remove.reset(); }}>{AGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      <p className="muted" role="status">{remove.isPending ? `${num(done)} deleted so far. Keep this window open.` : found.isPending ? 'Counting' : found.error ? explain(found.error, NEEDS) : many ? `${many.toLocaleString('en-US')} log${many === 1 ? '' : 's'} with prompts and answers.` : 'There are no such logs.'}</p>
      <FormError error={remove.error} />
    </Dialog>
  );
}

/* ---------- Export ---------- */

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const MOST_EXPORTS = 5;

function Exports({ gateway: g }: { gateway: Gateway }) {
  const list = g.otel ?? [];
  const save = useSettings(g.id), form = useSettings(g.id, true);
  /** The list as it was when the window opened, because it is sent as a whole. */
  const [open, setOpen] = useState<{ was: Gateway; at?: number } | null>(null), before = open?.was.otel ?? [];
  const old = open?.at === undefined ? undefined : before[open.at];
  const add = <Button disabled={list.length >= MOST_EXPORTS} title={list.length >= MOST_EXPORTS ? 'A gateway can have 5 of them' : undefined} onClick={() => setOpen({ was: g })}><Plus size={14} /> Add address</Button>;
  return (
    <Card title={<><h2>Send traces to another service</h2>{list.length > 0 && <span className="count">{list.length}</span>}</>} actions={list.length > 0 && add}>
      {!list.length ? <Empty title="Nothing is sent" action={add}>The gateway can report every request to a service that understands OpenTelemetry, with model, tokens, cost, prompt and answer.</Empty> : list.map((o, i) => (
        <Line key={`${o.url} ${i}`} title={hostOf(o.url)} control={<span className="row gw-tools">
          <IconButton label={`Change ${hostOf(o.url)}`} onClick={() => setOpen({ was: g, at: i })}><Pencil size={15} /></IconButton>
          <IconButton danger label={`Remove ${hostOf(o.url)}`} disabled={save.isPending} onClick={async () => { if (await ask({ title: `Stop sending to ${hostOf(o.url)}?`, body: 'New requests are not reported there any more. What the service has already stays there.', action: 'Remove' })) save.mutate({ change: { otel: list.filter((_, n) => n !== i) }, seen: g, done: 'Address removed' }); }}><Trash2 size={15} /></IconButton>
        </span>}>
          <span className="break">{o.url}</span><br />{o.content_type === 'protobuf' ? 'Protobuf' : 'JSON'}{Object.keys(o.headers ?? {}).length > 0 && `, with the header${Object.keys(o.headers).length === 1 ? '' : 's'} ${Object.keys(o.headers).join(', ')}`}{o.authorization && ', signs in with a secret from Secrets Store'}
        </Line>
      ))}
      {open && <ExportDialog old={old} onClose={() => setOpen(null)} onSave={async (next) => { await form.mutateAsync({ change: { otel: old ? before.map((o, i) => (i === open.at ? next : o)) : [...before, next] }, seen: open.was, done: old ? 'Address saved' : 'New requests are sent there' }); setOpen(null); }} />}
    </Card>
  );
}

/** Headers often carry a password, so those that are saved are named and not shown. */
function ExportDialog({ old, onSave, onClose }: { old?: Otel; onSave: (next: Otel) => Promise<void>; onClose: () => void }) {
  const [url, setUrl] = useState(old?.url ?? '');
  const [headers, setHeaders] = useState('');
  const [type, setType] = useState<'json' | 'protobuf'>(old?.content_type ?? 'json');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const kept = Object.keys(old?.headers ?? {});
  const submit = async () => {
    if (busy) return;
    setAttempt((n) => n + 1);
    setError('');
    try {
      const address = url.trim();
      if (!/^https?:\/\/[^\s/]+/i.test(address) || !URL.canParse(address)) throw new Error('Enter the whole address, starting with https://.');
      if (address.length > 2048) throw new Error('The address is longer than 2,048 characters.');
      const next: Otel = { ...old, url: address, headers: headers.trim() ? readHeaders(headers) : (old?.headers ?? {}), content_type: type };
      if (address.startsWith('http:') && !(await ask({ title: 'Send without encryption?', body: 'The address starts with http. Prompts, answers and headers then travel openly.', action: 'Send openly' }))) return;
      setBusy(true);
      await onSave(next);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={old ? 'Change the address' : 'Send traces to another service'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{old ? 'Save' : 'Add'}</Button></>}>
      <p className="muted">The service gets every new request with its prompt and answer.</p>
      <Field label="Address for traces" hint="The service names it as its OTLP endpoint over HTTP."><input value={url} spellCheck={false} placeholder="https://otel.example.com/v1/traces" onChange={(e) => setUrl(e.target.value)} /></Field>
      <Field label="Headers" hint={kept.length ? `Saved: ${kept.join(', ')}. Leave this empty to keep them. New ones replace all of them.` : 'One per line, for example for the key of the service.'}><textarea rows={3} value={headers} spellCheck={false} placeholder="Authorization: Bearer the-key" onChange={(e) => setHeaders(e.target.value)} /></Field>
      <Field label="Format"><select value={type} onChange={(e) => setType(e.target.value as 'json' | 'protobuf')}><option value="json">JSON</option><option value="protobuf">Protobuf</option></select></Field>
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Delete ---------- */

function Remove({ gateway: g }: { gateway: Gateway }) {
  const { path, listKey } = useGateway(g.id);
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${g.id} deleted`, refresh: [listKey], needs: NEEDS, onDone: () => leave(['ai-gateway', 'ai-gateway', g.id], 'ai-gateway', 'ai-gateway') });
  const start = async () => {
    if (await ask({ title: `Delete the gateway ${g.id}?`, body: `Apps that send requests through it fail at once, and its logs are deleted.${g.id === 'default' ? ' Cloudflare makes a new gateway with this name when the next request without a name arrives.' : ''}`, action: 'Delete gateway', typeToConfirm: g.id })) remove.mutate();
  };
  return <Card><Line title="Delete this gateway" control={<Button kind="danger" busy={remove.isPending} onClick={start}>Delete gateway</Button>}>{g.created_at ? `Created ${dateTime(g.created_at)}. ` : ''}Apps that use it stop working.</Line></Card>;
}

