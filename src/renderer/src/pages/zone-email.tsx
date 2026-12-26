import { Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime } from '../lib/format';
import { usePins } from '../lib/pins';
import { changedSince } from '../lib/resource';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { DnsRecord, WorkerScript, Zone } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, IconButton, Segmented, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import './zone.css';

interface Rule {
  id?: string;
  tag?: string;
  name?: string;
  enabled?: boolean;
  priority?: number;
  source?: string;
  matchers?: { type: string; field?: string; value?: string }[];
  actions?: { type: string; value?: string[] }[];
}

interface Settings {
  enabled: boolean;
  status?: string;
  support_subaddress?: boolean;
}

interface Address {
  id?: string;
  tag?: string;
  email: string;
  verified?: string | null;
  created?: string;
}

const WANTED: [string, string][] = [['ready', 'Active'], ['unconfigured', 'Records missing'], ['misconfigured', 'Records wrong'], ['misconfigured/locked', 'Records wrong'], ['unlocked', 'Records unlocked']];
const describe = ({ actions }: Rule) => {
  const action = actions?.[0];
  if (!action || action.type === 'drop') return 'Dropped';
  return `${action.type === 'worker' ? 'Worker ' : ''}${action.value?.join(', ') ?? ''}`;
};
const usesAddress = (rule: Rule, email: string) => !!rule.actions?.some((a) => a.type === 'forward' && a.value?.includes(email));

/** A PUT replaces the rule, so everything that it accepts and the user did not change goes back. */
function ruleBody(rule: Rule, change: Partial<Rule>) {
  const { id: _id, tag: _tag, name, enabled, priority, source, matchers, actions } = { ...rule, ...change };
  return { name, enabled, priority, source, matchers, actions };
}

/** Rules from the configuration file of a Worker. The next deployment would undo any change that is made here. */
const byWorker = (rule: Rule) => rule.source === 'wrangler';

export function Email({ zone }: { zone: Zone }) {
  const status = useApi(['email', zone.id, 'status'], () => get<Settings>(`/zones/${zone.id}/email/routing`));
  return (
    <Async query={status} bare needs="Zone Settings Read">
      {(settings) => (
        <div className="stack">
          <Routing zone={zone} settings={settings} />
          {settings.enabled && <Rules zone={zone} />}
          {settings.enabled && <p className="small muted part-foot">Did a mail not arrive? <button type="button" className="link go" onClick={() => go('zones', zone.id, 'email', 'received')}>See what was received</button></p>}
        </div>
      )}
    </Async>
  );
}

/* ---------- On, off and settings ---------- */

function Routing({ zone, settings }: { zone: Zone; settings: Settings }) {
  const path = `/zones/${zone.id}/email/routing`;
  const refresh = [['email', zone.id], ['dns', zone.id]];
  const [dialog, setDialog] = useState<'enable' | 'records' | null>(null);
  const disable = useAction(() => call({ method: 'DELETE', path: `${path}/dns` }), { success: 'Email routing turned off', refresh, needs: 'Zone Settings' });
  const plus = useAction((on: boolean) => call({ method: 'PATCH', path, body: { support_subaddress: on } }), { success: (on) => (on ? 'Plus addresses turned on' : 'Plus addresses turned off'), refresh: [['email', zone.id, 'status']], needs: 'Zone Settings' });
  const broken = settings.enabled && settings.status && settings.status !== 'ready';
  return (
    <Card>
      <div className="setting">
        <div className="grow">
          <h3>Email routing {settings.enabled ? <Badge status={settings.status === 'ready' ? 'active' : (settings.status ?? 'active')} label={WANTED.find(([s]) => s === settings.status)?.[1]} /> : <Badge status="off" />}</h3>
          <p>Receives mail for addresses at {zone.name} and forwards it to an inbox that you already have, or to a Worker.</p>
        </div>
        <Switch label="Email routing" checked={settings.enabled} disabled={disable.isPending} onChange={async (on) => {
          if (on) return setDialog('enable');
          if (await ask({ title: `Turn off email routing for ${zone.name}?`, body: 'Cloudflare removes the MX records that it added. Mail to every address at this domain is refused until another mail server takes over.', action: 'Turn off email routing' })) disable.mutate();
        }} />
      </div>
      {broken && (
        <div className="setting">
          <div className="row grow" style={{ alignItems: 'flex-start' }}>
            <TriangleAlert size={16} color="var(--warn)" style={{ flex: 'none', marginTop: 3 }} />
            <div><h3>{settings.status === 'unlocked' ? 'The DNS records are not protected' : 'The DNS records need attention'}</h3><p>{settings.status === 'unlocked' ? 'Mail arrives, but the records can be changed by mistake.' : 'Mail may not arrive. Adding the missing records again usually fixes this.'}</p></div>
          </div>
          <Button onClick={() => setDialog('enable')}>Add records</Button>
        </div>
      )}
      {settings.enabled && (
        <>
          <div className="setting">
            <div className="grow"><h3>Plus addresses</h3><p>Mail to name+shop@{zone.name} follows the rule for name@{zone.name}.</p></div>
            <Switch label="Plus addresses" checked={(plus.isPending ? plus.variables : settings.support_subaddress) ?? false} disabled={plus.isPending} onChange={(on) => plus.mutate(on)} />
          </div>
          <div className="setting">
            <div className="grow"><h3>DNS records</h3><p>What this domain needs for mail to arrive at Cloudflare.</p></div>
            <Button onClick={() => setDialog('records')}>Show records</Button>
          </div>
        </>
      )}
      {dialog && <RecordsDialog zone={zone} enable={dialog === 'enable'} onClose={() => setDialog(null)} />}
    </Card>
  );
}

interface Needed {
  type?: string;
  name?: string;
  content?: string;
  priority?: number;
}

/** Shows exactly which records are needed, and adds them if email routing is being turned on. */
function RecordsDialog({ zone, enable, onClose }: { zone: Zone; enable: boolean; onClose: () => void }) {
  const path = `/zones/${zone.id}/email/routing/dns`;
  const needed = useApi(['email', zone.id, 'dns'], () => get<Needed[]>(path));
  const mail = useApi(['dns', zone.id, 'mx'], () => getAll<DnsRecord>(`/zones/${zone.id}/dns_records`, { type: 'MX', 'name.exact': ascii(zone.name) }, 100), { enabled: enable });
  const turnOn = useAction(() => call({ method: 'POST', path }), { success: 'Email routing turned on', refresh: [['email', zone.id], ['dns', zone.id]], onDone: onClose, needs: 'Zone Settings' });
  const others = mail.data?.filter((r) => r.type === 'MX' && r.name === ascii(zone.name) && !/\.mx\.cloudflare\.net\.?$/.test(r.content ?? '')) ?? [];
  return (
    <Dialog
      wide
      title={enable ? `Turn on email routing for ${zone.name}` : 'DNS records for email routing'}
      stay={turnOn.isPending} onClose={() => { if (!turnOn.isPending) onClose(); }}
      onSubmit={() => turnOn.mutate()}
      footer={enable
        ? others.length ? <><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => go('zones', zone.id, 'dns')}>Open DNS</Button></> : <><Button disabled={turnOn.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={turnOn.isPending} disabled={!needed.data || mail.isPending}>Add records and turn on</Button></>
        : <Button kind="primary" onClick={onClose}>Close</Button>}
    >
      {enable && others.length > 0 && (
        <div className="warn-box">
          <TriangleAlert size={16} />
          <div>
            <strong>Mail for this domain already goes to another server</strong>
            {others.map((r) => <div key={r.id} className="mono break">MX {r.priority} {r.content}</div>)}
            <p>Cloudflare does not turn on email routing beside other mail servers. If you no longer need that mailbox, delete these records in DNS first. You will stop receiving mail there.</p>
          </div>
        </div>
      )}
      <p className="muted">{enable ? 'Cloudflare adds these records to your DNS and locks them. From then on it receives all mail for the domain, and refuses mail to addresses without a rule.' : 'Cloudflare added these when email routing was turned on.'}</p>
      <div className="inset flush">
        <Async query={needed} rows={3} bare needs="Zone Settings Read">
          {(records) => (
            <table className="plain">
              <thead><tr><th>Type</th><th>Name</th><th>Value</th></tr></thead>
              <tbody>{records.map((r, i) => <tr key={i}><td><span className="tag">{r.type}</span></td><td className="mono break">{r.name}</td><td className="mono break">{r.priority !== undefined && r.type === 'MX' && <span className="faint">{r.priority} </span>}{r.content}</td></tr>)}</tbody>
            </table>
          )}
        </Async>
      </div>
    </Dialog>
  );
}

/* ---------- Rules and addresses ---------- */

function Rules({ zone }: { zone: Zone }) {
  const account = useAccount();
  const path = `/zones/${zone.id}/email/routing/rules`;
  const key = ['email', zone.id, 'rules'];
  const catchKey = ['email', zone.id, 'catch-all'];
  const addressKey = ['email-addresses', account.id];
  const rules = useApi(key, () => getAll<Rule>(path));
  const catchAll = useApi(catchKey, () => get<Rule>(`${path}/catch_all`));
  const addresses = useApi(addressKey, () => getAll<Address>(`/accounts/${account.id}/email/routing/addresses`));
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [adding, setAdding] = useState(false);

  const ruleId = (r: Rule) => enc(r.id ?? r.tag ?? '');
  const save = useAction(async ({ rule, change }: { rule: Rule; change: Partial<Rule> }) => {
    const one = `${path}/${rule.matchers?.[0]?.type === 'all' ? 'catch_all' : ruleId(rule)}`;
    const now = await get<Rule>(one);
    if (byWorker(now)) throw new Error('This rule now belongs to the configuration of a Worker. Change it there.');
    if (changedSince(rule, now, change, { keep: ['matchers'] })) throw new Error('This rule was changed elsewhere, so nothing was saved. The list shows it as it is now. Open it again to change it.');
    return call({ method: 'PUT', path: one, body: ruleBody(now, change) });
  }, { success: 'Rule updated', refresh: [key, catchKey], wait: true, onDone: () => setEditing(null), needs: 'Email Routing Rules Write' });
  const add = useAction((rule: Rule) => call({ method: 'POST', path, body: { ...rule, enabled: true } }), { success: 'Address added', refresh: [key], onDone: () => setEditing(null), needs: 'Email Routing Rules' });
  const remove = useAction((r: Rule) => call({ method: 'DELETE', path: `${path}/${ruleId(r)}` }), { success: 'Address deleted', refresh: [key], needs: 'Email Routing Rules' });
  const forget = useAction((a: Address) => call({ method: 'DELETE', path: `/accounts/${account.id}/email/routing/addresses/${enc(a.id ?? a.tag ?? '')}` }), { success: 'Inbox removed', refresh: [addressKey, key, catchKey], needs: 'Email Routing Addresses' });

  const list = rules.data?.filter((r) => r.matchers?.[0]?.type === 'literal') ?? [];
  const rest = catchAll.data, pins = usePins(account.id);
  useWantedRow('email-routing-rules', { rows: rules.data && list, loading: rules.isFetching, idOf: (r) => r.id ?? r.tag ?? '', noun: 'address' }, setEditing);
  return (
    <>
      <Card title={<><h2>Addresses</h2>{list.length > 0 && <span className="count">{list.length}</span>}</>} actions={<Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> Add address</Button>}>
        <Async query={rules} needs="Email Routing Rules Read">
          {() => (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Address</th><th>Goes to</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {list.map((r) => {
                    const address = r.matchers![0].value ?? '';
                    return (
                      <tr key={r.id ?? r.tag}>
                        <td><div className="mono break">{address}</div>{r.name && ![address.split('@')[0], address].includes(r.name.replace('Forward ', '')) && <div className="small muted break">{r.name}</div>}{byWorker(r) && <div className="small muted">Change this address in the configuration of its Worker</div>}</td>
                        <td className="break">{describe(r)}</td>
                        <td><Switch label={`Rule for ${address}`} checked={r.enabled !== false} disabled={save.isPending || byWorker(r)} onChange={(enabled) => save.mutate({ rule: r, change: { enabled } })} /></td>
                        <td className="end">
                          {!byWorker(r) && <RowPin pin={{ name: address, to: ['zones', zone.id, 'email', 'routing'], note: 'Email address', row: { list: 'email-routing-rules', id: r.id ?? r.tag ?? '' } }} pins={pins} />}
                          <IconButton label={`Edit ${address}`} disabled={byWorker(r)} onClick={() => setEditing(r)}><Pencil size={14} /></IconButton>
                          <IconButton label={`Delete ${address}`} danger onClick={async () => { if (await ask({ title: `Delete ${address}?`, body: rest?.enabled ? `Mail to this address then follows the rule for all other addresses: ${describe(rest).toLowerCase()}.` : 'Mail to this address is then refused.', action: 'Delete address' })) remove.mutate(r); }}><Trash2 size={14} /></IconButton>
                        </td>
                      </tr>
                    );
                  })}
                  {!list.length && <tr><td colSpan={4} className="muted">No addresses yet. Add one at {zone.name} and forward it to your inbox.</td></tr>}
                  {rest && (
                    <tr>
                      <td><strong className="label">All other addresses</strong><div className="small muted">{byWorker(rest) ? 'Change this rule in the configuration of its Worker' : 'Catch-all'}</div></td>
                      <td className="break">{rest.enabled ? describe(rest) : <span className="muted">Refused</span>}</td>
                      <td><Switch label="Rule for all other addresses" checked={rest.enabled === true} disabled={save.isPending || byWorker(rest)} onChange={(enabled) => save.mutate({ rule: rest, change: { enabled } })} /></td>
                      <td className="end"><IconButton label="Edit the rule for all other addresses" disabled={byWorker(rest)} onClick={() => setEditing(rest)}><Pencil size={14} /></IconButton><span className="icon-gap" /></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>

      <Card title={<><h2>Your inboxes</h2>{!!addresses.data?.length && <span className="count">{addresses.data.length}</span>}</>} actions={<Button onClick={() => setAdding(true)}><Plus size={15} /> Add inbox</Button>}>
        <Async query={addresses} rows={2} needs="Email Routing Addresses Read">
          {(all) => !all.length ? <Empty title="No inboxes yet">Mail can only be forwarded to an inbox after its owner has agreed. Add one, then open the link that Cloudflare sends to it.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Inbox</th><th>State</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {all.map((a) => (
                    <tr key={a.id ?? a.tag ?? a.email}>
                      <td className="break">{a.email}</td>
                      <td title={a.verified ? `Confirmed ${dateTime(a.verified)}` : 'Open the link in the message from Cloudflare'}>{a.verified ? <Badge status="active" label="Confirmed" /> : <Badge status="pending" label="Waiting for confirmation" />}</td>
                      <td className="muted" title={dateTime(a.created)}>{a.created ? ago(a.created) : dash}</td>
                      <td className="end"><IconButton label={`Remove ${a.email}`} danger onClick={async () => {
                        const used = [...list, ...(rest ? [rest] : [])].filter((r) => usesAddress(r, a.email));
                        if (await ask({ title: `Remove ${a.email}?`, body: <><p>Inboxes are shared by all domains of this account. Cloudflare turns off every rule that forwards to this one.</p>{used.length > 0 && <p style={{ marginTop: 10 }}>On this domain: {used.map((r) => r.matchers?.[0]?.value ?? 'all other addresses').join(', ')}.</p>}</>, action: 'Remove inbox' })) forget.mutate(a);
                      }}><Trash2 size={14} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {editing && (
        <RuleDialog
          zone={zone} rule={editing === 'new' ? null : editing} inboxes={addresses.data?.filter((a) => a.verified) ?? []} busy={save.isPending || add.isPending}
          onSave={(change) => (editing === 'new' ? add.mutate(change) : save.mutate({ rule: editing, change }))} onClose={() => setEditing(null)}
        />
      )}
      {adding && <InboxDialog onClose={() => setAdding(false)} />}
    </>
  );
}

type Kind = 'forward' | 'worker' | 'drop';

function RuleDialog({ zone, rule, inboxes, busy, onSave, onClose }: { zone: Zone; rule: Rule | null; inboxes: Address[]; busy: boolean; onSave: (change: Partial<Rule>) => void; onClose: () => void }) {
  const account = useAccount();
  const all = rule?.matchers?.[0]?.type === 'all';
  const was = rule?.actions?.[0];
  const address = rule?.matchers?.[0]?.value ?? '';
  const [from, setFrom] = useState(address.replace(`@${zone.name}`, ''));
  const [kind, setKind] = useState<Kind>((was?.type as Kind) ?? 'forward');
  const [picked, setPicked] = useState<Record<string, string>>(was?.value?.[0] ? { [was.type]: was.value[0] } : {});
  const workers = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`), { enabled: kind === 'worker' });
  const options = kind === 'worker' ? (workers.data ?? []).filter((w) => !w.handlers || w.handlers.includes('email') || w.id === picked.worker).map((w) => w.id) : inboxes.map((a) => a.email);
  const target = picked[kind] ?? options[0] ?? '';
  // An inbox can lose its confirmation, and an address can be on a subdomain.
  const shown = target && !options.includes(target) ? [target, ...options] : options;
  const local = from.trim();
  const full = local.includes('@') ? local : `${local}@${zone.name}`;
  const ready = (all || /^[^\s@]+(@[^\s@]+)?$/.test(local)) && (kind === 'drop' || !!target);
  const submit = () => onSave({
    ...(rule ? {} : { name: `Forward ${local}` }),
    ...(all || full === address ? {} : { matchers: [{ type: 'literal', field: 'to', value: full }] }),
    actions: [kind === 'drop' ? { type: 'drop' } : { type: kind, value: [target] }],
  });
  return (
    <Dialog
      title={all ? 'All other addresses' : rule ? `Edit ${address}` : 'Add address'}
      stay={busy}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={() => ready && submit()}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ready}>{rule ? 'Save rule' : 'Add address'}</Button></>}
    >
      {all ? <p className="muted">What happens to mail for an address at {zone.name} that has no rule of its own, while the switch in the list is on.</p> : (
        <Field label="Address" hint={local.includes('@') ? undefined : `@${zone.name}`}><input className="mono" value={from} placeholder="hello" spellCheck={false} onChange={(e) => setFrom(e.target.value)} /></Field>
      )}
      {/* A segmented button is a submit button, so it would save the rule. */}
      <div className="field" onClick={(e) => e.preventDefault()}><span>Mail to it</span><Segmented label="Mail to it" value={kind} onChange={setKind} options={[['forward', 'Is forwarded'], ['worker', 'Runs a Worker'], ['drop', 'Is dropped']]} /></div>
      {kind === 'drop' ? <p className="muted small">The sender is not told that nobody receives the message.</p> : (
        <Field label={kind === 'worker' ? 'Worker' : 'Inbox'} hint={kind === 'worker' ? (workers.error ? workers.error.message : 'Workers without a handler for email are not listed.') : 'Only confirmed inboxes are listed. Add others under “Your inboxes”.'}>
          <select value={target} disabled={!shown.length} onChange={(e) => setPicked({ ...picked, [kind]: e.target.value })}>
            {shown.length ? shown.map((o) => <option key={o}>{o}</option>) : <option value="">{kind === 'worker' ? (workers.isPending ? 'Loading' : 'No Worker handles email') : 'No confirmed inbox'}</option>}
          </select>
        </Field>
      )}
    </Dialog>
  );
}

function InboxDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const [email, setEmail] = useState('');
  const add = useAction(() => call({ method: 'POST', path: `/accounts/${account.id}/email/routing/addresses`, body: { email: email.trim() } }), { success: 'Inbox added. Open the link that Cloudflare sent to it.', refresh: [['email-addresses', account.id]], onDone: onClose, needs: 'Email Routing Addresses' });
  return (
    <Dialog title="Add inbox" stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }} onSubmit={() => add.mutate()} footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}>Add inbox</Button></>}>
      <Field label="Email address" hint="Cloudflare sends a message with a link to this address. Mail is forwarded only after the link has been opened.">
        <input type="email" value={email} placeholder="you@example.net" spellCheck={false} onChange={(e) => setEmail(e.target.value)} />
      </Field>
    </Dialog>
  );
}
