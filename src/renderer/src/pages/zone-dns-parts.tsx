import { Bell, ExternalLink, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { checkPeer } from '../data/domain';
import { ZONE } from '../data/resources';
import { bridge, call, CfError, enc, explain, get, useAction, useApi } from '../lib/api';
import { peersProblem, SOA_NUMBERS, soaBody, toSoaForm, zoneName, type DnsSettings, type Incoming, type Outgoing, type Peer, type Soa, type SoaForm } from '../lib/domain';
import { ago, dash, dateTime, ttl } from '../lib/format';
import { createBody, type Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Card, CopyButton, Dialog, ErrorBox, Field, FormError, Segmented, Switch } from '../ui/kit';
import { FormDialog, ResourceCard, useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { Dns } from './zone-dns';
import { DnsAnalytics } from './zone-dns-analytics';
import type { PartProps } from './zone-parts';
import './domain.css';

const PARTS: [string, string][] = [['records', 'Records'], ['analytics', 'Analytics'], ['dns-settings', 'DNS settings'], ['transfers', 'Zone transfers']];

export function DnsTab({ zone, part, onPart }: PartProps) {
  const current = PARTS.some(([id]) => id === part) ? part! : 'records';
  return (
    <div className="stack">
      <Segmented label="Show" value={current} onChange={onPart} options={PARTS} />
      {current === 'records' ? <Dns zone={zone} /> : current === 'analytics' ? <DnsAnalytics zone={zone} /> : current === 'dns-settings' ? <Settings zone={zone} /> : <Transfers zone={zone} />}
    </div>
  );
}

const Line = ({ title, children, why, control }: { title: string; children: ReactNode; why?: ReactNode; control?: ReactNode }) => (
  <div className="setting"><div className="grow"><h3>{title}</h3><p>{children}</p>{why && <p className="why">{why}</p>}</div>{control}</div>
);
const toDashboard = (path: string) => bridge.openExternal(`https://dash.cloudflare.com/${path}`);

/* ---------- DNS settings ---------- */

const NAMESERVERS: Record<string, string> = { 'cloudflare.standard': 'Standard nameservers of Cloudflare', 'cloudflare.advanced': 'Advanced nameservers of Cloudflare', 'custom.account': 'Your own nameserver names, for the whole account', 'custom.tenant': 'Your own nameserver names, for all accounts of your company', 'custom.zone': 'Your own nameserver names, for this domain', custom: 'A set of your own nameserver names' };
const NS_TTLS = [300, 900, 3600, 7200, 14_400, 43_200, 86_400];

function Settings({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/dns_settings`;
  const key = ['dns-settings', zone.id];
  const query = useApi(key, () => get<DnsSettings>(path));
  const [editing, setEditing] = useState<Soa | null>(null);
  const save = useAction((change: DnsSettings) => call({ method: 'PATCH', path, body: change }), { success: 'DNS settings updated', refresh: [key], needs: 'DNS' });
  const secondary = zone.type === 'secondary';

  const flatten = async (on: boolean) => {
    if (!on || (await ask({ title: 'Flatten all CNAME records?', body: 'Services that find your domain by a CNAME record, for example to check that it is yours, no longer see that record.', action: 'Flatten all' }))) save.mutate({ flatten_all_cnames: on });
  };
  const override = async (on: boolean) => {
    if (on || (await ask({ title: 'Stop changing transferred records here?', body: `Transferred records may then no longer go through Cloudflare. Visitors would reach your servers directly, everyone could see their addresses, and caching and security rules would no longer apply. A CNAME at ${zone.name} itself may stop working.`, action: 'Turn off' }))) save.mutate({ secondary_overrides: on });
  };
  const several = async (on: boolean) => {
    if (await ask(on
      ? { title: 'Use another DNS provider as well?', body: `Cloudflare then also names the nameservers in the NS records of ${zone.name}. They have to know the same records, or some visitors do not find your site. If DNSSEC is on, both providers have to be set up for it first.`, action: 'Use another provider' }
      : { title: 'Use only the nameservers of Cloudflare?', body: `Cloudflare then ignores the NS records of ${zone.name}, so other providers are asked less and less.`, action: 'Use only Cloudflare' })) save.mutate({ multi_provider: on });
  };
  return (
    <Async query={query} needs="DNS Read">
      {(data) => {
        const now: DnsSettings = { ...data, ...(save.isPending ? save.variables : {}) };
        const { soa, ns_ttl } = now, busy = save.isPending;
        return (
          <div className="zone-columns">
            <div className="stack">
              <Card title="Answers">
                <Line title="Flatten all CNAME records" control={<Switch label="Flatten all CNAME records" checked={now.flatten_all_cnames === true} disabled={busy} onChange={flatten} />}>
                  Answers with the IP address behind a CNAME record, instead of the other name. For {zone.name} itself and proxied records, it is always so. Needs a paid plan.
                </Line>
                {secondary ? (
                  <Line title="Change transferred records here" control={<Switch label="Change transferred records here" checked={now.secondary_overrides === true} disabled={busy} onChange={override} />}>
                    Lets you send the traffic of transferred records through Cloudflare. This is an extra of the Enterprise plan.
                  </Line>
                ) : (
                  <Line title="Several DNS providers" control={<Switch label="Several DNS providers" checked={now.multi_provider === true} disabled={busy} onChange={several} />}>
                    Uses the NS records that you add for {zone.name}, so that another provider can answer for the domain too. Off: Cloudflare ignores them. Also known as multi-provider DNS.
                  </Line>
                )}
              </Card>
            </div>
            <div className="stack">
              <Card title="Nameservers">
                <div className="domain-facts">
                  <dl className="kv-list">
                    <div><dt>In use</dt><dd>{(zone.name_servers ?? []).map((ns) => <div key={ns} className="copy-row"><span className="mono break">{ns}</span><CopyButton text={ns} label={`Copy ${ns}`} /></div>)}{!zone.name_servers?.length && dash}</dd></div>
                    <div><dt>Type</dt><dd>{NAMESERVERS[now.nameservers?.type ?? ''] ?? now.nameservers?.type ?? dash}<br /><button type="button" className="link go small" onClick={() => toDashboard(`${zone.account.id}/${zone.name}/dns/settings`)}>Change it in the dashboard</button></dd></div>
                  </dl>
                </div>
                {ns_ttl !== undefined && (
                  <Line title="Nameserver TTL" control={(
                    <select aria-label="Nameserver TTL" value={ns_ttl} disabled={busy} onChange={(e) => save.mutate({ ns_ttl: Number(e.target.value) })}>
                      {[...new Set([...NS_TTLS, ns_ttl])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{ttl(s)}</option>)}
                    </select>
                  )}>How long others may use the nameservers before they ask again. A change needs the Enterprise plan.</Line>
                )}
              </Card>
              {soa && !secondary && (
                <Card title="SOA record" actions={<Button disabled={busy} onClick={() => setEditing(soa)}><Pencil size={14} /> Edit SOA record</Button>}>
                  <div className="domain-facts">
                    <p className="muted small">Tells other nameservers who answers for the domain and how often to look for changes. A change needs the Enterprise plan.</p>
                    <dl className="kv-list">
                      <div><dt>First nameserver</dt><dd className="mono">{soa.mname || 'Chosen by Cloudflare'}</dd></div>
                      <div><dt>Contact</dt><dd>{toSoaForm(soa).rname || dash}</dd></div>
                      {SOA_NUMBERS.map(({ name, label }) => <div key={name}><dt>{label}</dt><dd>{soa[name] === undefined ? dash : <span title={`${soa[name]} seconds`}>{ttl(soa[name])}</span>}</dd></div>)}
                    </dl>
                  </div>
                </Card>
              )}
            </div>
            {editing && <SoaDialog path={path} settingsKey={key} soa={editing} onClose={() => setEditing(null)} />}
          </div>
        );
      }}
    </Async>
  );
}

function SoaDialog({ path, settingsKey, soa, onClose }: { path: string; settingsKey: string[]; soa: Soa; onClose: () => void }) {
  const [form, setForm] = useState<SoaForm>(() => toSoaForm(soa));
  const save = useAction(async () => {
    const next = soaBody(form, soa);
    const now = (await get<DnsSettings>(path)).soa;
    if (now && JSON.stringify(toSoaForm(now)) !== JSON.stringify(toSoaForm(soa))) throw new Error('The SOA record was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    return call({ method: 'PATCH', path, body: { soa: next } });
  }, { success: 'SOA record saved', refresh: [settingsKey], onDone: onClose, needs: 'DNS', inline: true });
  const submit = () => {
    if (JSON.stringify(form) !== JSON.stringify(toSoaForm(soa))) return save.mutate();
    toast.ok('Nothing was changed');
    onClose();
  };
  const set = (name: keyof SoaForm, value: string) => setForm({ ...form, [name]: value });
  return (
    <Dialog wide title="Edit SOA record" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save SOA record</Button></>}>
      <div className="domain-fields">
        <Field label="First nameserver (optional)" hint="Empty: Cloudflare chooses one."><input className="mono" value={form.mname} placeholder="ns1.example.com" spellCheck={false} onChange={(e) => set('mname', e.target.value)} /></Field>
        <Field label="Contact" hint="Email address. Everyone can see it."><input value={form.rname} placeholder="dns@example.com" spellCheck={false} onChange={(e) => set('rname', e.target.value)} /></Field>
        {SOA_NUMBERS.map(({ name, label, hint }) => <Field key={name} label={`${label}, in seconds`} hint={hint}><input inputMode="numeric" value={form[name]} onChange={(e) => set(name, e.target.value)} /></Field>)}
      </div>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Zone transfers ---------- */

const [PEERS, ACLS, TSIGS] = ZONE.transfers;
const REFRESH = [300, 900, 3600, 21_600, 43_200, 86_400];
const orNull = <T,>(answer: Promise<T | null>) => answer.catch((error) => {
  // Cloudflare answers so while nothing is set up.
  if (error instanceof CfError && error.status === 404) return null;
  throw error;
});

function Transfers({ zone }: { zone: Zone }) {
  const peers = useResource(PEERS).query, keys = useResource(TSIGS).query;
  const [adding, setAdding] = useState(false);
  const list = (peers.data?.rows ?? []) as unknown as Peer[];
  if (peers.error && !peers.error.denied && !peers.error.rejected && !peers.data) {
    return (
      <Card title="Zone transfers">
        <Line title="Exchange records with another DNS provider" why={`Cloudflare answered: ${peers.error.message}`} control={<div className="row"><Button onClick={() => peers.refetch()}>Try again</Button><Button onClick={() => toDashboard(`${zone.account.id}/configurations`)}><ExternalLink size={14} /> Open the dashboard</Button></div>}>
          Zone transfers are part of the Enterprise plan, and Cloudflare turns them on for each account.
        </Line>
      </Card>
    );
  }
  const names = Object.fromEntries((keys.data?.rows ?? []).map((k) => [k.id, k.name]));
  const shown = { ...PEERS, columns: PEERS.columns.map((c) => (c.path === 'tsig_id' ? { ...c, labels: names } : c)) };
  return (
    <>
      {zone.type === 'secondary' ? <IncomingCard zone={zone} peers={list} /> : zone.type === 'partial' ? <Card title="This domain"><Line title="No zone transfers">Another DNS provider answers for {zone.name}, so there are no records to exchange.</Line></Card> : <OutgoingCard zone={zone} peers={list} />}
      <h2 className="part-title">For all domains of this account</h2>
      {peers.error && !peers.data ? <ErrorBox bare error={peers.error} needs="Account Settings Read" retry={() => peers.refetch()} /> : (
        <>
          <ResourceCard def={shown} toolbar={<Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add peer</Button>} />
          <ResourceCard def={TSIGS} />
          <ResourceCard def={ACLS} />
          <p className="muted small part-foot">Your other provider has to allow the addresses of Cloudflare too. <button type="button" className="link" onClick={() => bridge.openExternal('https://developers.cloudflare.com/dns/zone-setups/zone-transfers/access-control-lists/cloudflare-ip-addresses/')}>Show these addresses</button></p>
        </>
      )}
      {adding && <PeerDialog onClose={() => setAdding(false)} />}
    </>
  );
}

/** Cloudflare takes only the name of a new peer. Everything else follows in a second request. */
function PeerDialog({ onClose }: { onClose: () => void }) {
  const { resolve, reload } = useResource(PEERS);
  const send = async (body: unknown) => {
    const { name, ...rest } = body as Row, path = resolve(PEERS.path);
    try {
      if ((await reload()).rows.some((p) => p.name === name)) throw new Error(`There is a peer called ${name} already.`);
      const made = await call<Peer>({ method: 'POST', path, body: { name } });
      try {
        await call({ method: 'PUT', path: `${path}/${enc(made.result!.id)}`, body: { name, ...rest } });
      } catch (error) {
        void reload();
        throw new Error(`The peer was added, but only with its name. Close this window and edit the peer to enter the rest. ${explain(error, PEERS.needs)}`);
      }
    } catch (error) {
      throw new Error(explain(error, PEERS.needs));
    }
    toast.ok('Peer added');
    onClose();
    void reload();
  };
  return <FormDialog title="Add peer" action="Add peer" mode="create" fields={PEERS.fields!} json={false} body={(form) => checkPeer(createBody(PEERS.fields!, form))} send={send} onClose={onClose} />;
}

const namesOf = (ids: string[], peers: Peer[]) => ids.map((id) => peers.find((p) => p.id === id)?.name ?? id).join(', ');
const When = ({ time }: { time?: string | null }) => <span title={dateTime(time)}>{time ? ago(time) : 'Never'}</span>;

function OutgoingCard({ zone, peers }: { zone: Zone; peers: Peer[] }) {
  const path = `/zones/${zone.id}/secondary_dns/outgoing`;
  const key = ['transfer-out', zone.id];
  const query = useApi(key, async () => {
    const [status, config] = await Promise.all([orNull(get<string | null>(`${path}/status`)), orNull(get<Outgoing | null>(path))]);
    return { on: /^enabled$/i.test(status ?? ''), config };
  });
  const [editing, setEditing] = useState(false);
  const toggle = useAction((on: boolean) => call({ method: 'POST', path: `${path}/${on ? 'enable' : 'disable'}` }), { success: (on) => `Outgoing transfers are ${on ? 'on' : 'off'}`, refresh: [key], needs: 'DNS' });
  const notify = useAction(() => call({ method: 'POST', path: `${path}/force_notify` }), { success: 'Cloudflare is telling the peers', refresh: [key], needs: 'DNS' });
  const change = async (on: boolean) => {
    if (await ask(on
      ? { title: `Allow transfers of ${zone.name}?`, body: 'The linked peers, and servers in the allowed addresses of this account, can then copy all DNS records of this domain.', action: 'Allow transfers', safe: true }
      : { title: `Stop transfers of ${zone.name}?`, body: 'Nameservers of your other provider no longer get changes. After some time, they stop answering for the domain.', action: 'Stop transfers' })) toggle.mutate(on);
  };
  return (
    <Card title={`${zone.name} at other providers`} actions={query.data?.on && query.data.config && <Button busy={notify.isPending} onClick={() => notify.mutate()}><Bell size={14} /> Tell the peers now</Button>}>
      <Async query={query} rows={3} needs="DNS Read">
        {({ on, config }) => (
          <>
            <Line title="Outgoing transfers" control={<Switch label="Outgoing transfers" checked={toggle.isPending ? toggle.variables : on} disabled={toggle.isPending} onChange={change} />}>
              Nameservers of another provider can copy the records of this domain. Proxied records are copied with addresses of Cloudflare. CAA records are left out.
            </Line>
            <Line title="Peers" control={<Button onClick={() => setEditing(true)}>{config ? 'Change peers' : 'Choose peers'}</Button>}>{config?.peers.length ? namesOf(config.peers, peers) : 'None yet. Cloudflare tells peers when a record changes.'}</Line>
            {config && (
              <div className="domain-facts">
                <dl className="kv-list">
                  <div><dt>Last transfer</dt><dd><When time={config.last_transferred_time} /></dd></div>
                  <div><dt>Last check by a peer</dt><dd><When time={config.checked_time} /></dd></div>
                  <div><dt>Serial number</dt><dd className="mono">{config.soa_serial ?? dash}</dd></div>
                </dl>
              </div>
            )}
          </>
        )}
      </Async>
      {editing && query.data && <LinkDialog zone={zone} path={path} queryKey={key} config={query.data.config} peers={peers} direction="out" onClose={() => setEditing(false)} />}
    </Card>
  );
}

function IncomingCard({ zone, peers }: { zone: Zone; peers: Peer[] }) {
  const path = `/zones/${zone.id}/secondary_dns/incoming`;
  const key = ['transfer-in', zone.id];
  const query = useApi(key, () => orNull(get<Incoming | null>(path)));
  const [editing, setEditing] = useState(false);
  const transfer = useAction(() => call({ method: 'POST', path: `/zones/${zone.id}/secondary_dns/force_axfr` }), { success: 'Cloudflare is requesting the records', refresh: [key, ['dns', zone.id]], needs: 'DNS' });
  return (
    <Card title={`${zone.name} from another provider`} actions={query.data && <Button kind="primary" busy={transfer.isPending} onClick={() => transfer.mutate()}><RefreshCw size={14} /> Transfer now</Button>}>
      <Async query={query} rows={3} needs="DNS Read">
        {(config) => (
          <>
            <Line title="Peers" control={<Button onClick={() => setEditing(true)}>{config ? 'Edit' : 'Set up'}</Button>}>{config?.peers.length ? `Cloudflare copies all records from ${namesOf(config.peers, peers)}.` : 'None yet. Cloudflare copies the records of this domain from them.'}</Line>
            {config && (
              <div className="domain-facts">
                <dl className="kv-list">
                  <div><dt>Looks for changes</dt><dd>{config.auto_refresh_seconds ? `Every ${ttl(config.auto_refresh_seconds)}` : dash}</dd></div>
                  <div><dt>Last check</dt><dd><When time={config.checked_time} /></dd></div>
                  <div><dt>Last change</dt><dd><When time={config.modified_time} /></dd></div>
                  <div><dt>Serial number</dt><dd className="mono">{config.soa_serial ?? dash}</dd></div>
                </dl>
              </div>
            )}
          </>
        )}
      </Async>
      {editing && query.data !== undefined && <LinkDialog zone={zone} path={path} queryKey={key} config={query.data} peers={peers} direction="in" onClose={() => setEditing(false)} />}
    </Card>
  );
}

function LinkDialog({ zone, path, queryKey, config, peers, direction, onClose }: { zone: Zone; path: string; queryKey: string[]; config: Incoming | Outgoing | null; peers: Peer[]; direction: 'in' | 'out'; onClose: () => void }) {
  const [old] = useState(config);
  const [chosen, setChosen] = useState<string[]>(old?.peers ?? []);
  const before = old && 'auto_refresh_seconds' in old ? old.auto_refresh_seconds ?? 86_400 : 86_400;
  const [refresh, setRefresh] = useState(before);
  const incoming = direction === 'in';
  const same = (a: Incoming | Outgoing, b: Incoming | Outgoing) => [...a.peers].sort().join() === [...b.peers].sort().join() && (a as Incoming).auto_refresh_seconds === (b as Incoming).auto_refresh_seconds;
  const current = async () => {
    const now = await orNull(get<Incoming | Outgoing | null>(path));
    if (!!now !== !!old || (now && old && !same(now, old))) throw new Error('The peers of this domain were changed elsewhere after you opened them. Close this window and open it again, so that the other change is not lost.');
  };
  const options = { refresh: [queryKey], onDone: onClose, needs: 'DNS', inline: true };
  const save = useAction(async () => {
    const problem = peersProblem(chosen, peers, direction);
    if (problem) throw new Error(problem);
    await current();
    return call({ method: old ? 'PUT' : 'POST', path, body: { name: old?.name ?? zoneName(zone.name), peers: chosen, ...(incoming ? { auto_refresh_seconds: refresh } : {}) } });
  }, { ...options, success: 'Peers saved' });
  const remove = useAction(async () => {
    await current();
    return call({ method: 'DELETE', path });
  }, { ...options, success: 'Peers removed' });
  const busy = save.isPending || remove.isPending;
  const submit = () => {
    if (!old || refresh !== before || [...chosen].sort().join() !== [...old.peers].sort().join()) return save.mutate();
    toast.ok('Nothing was changed');
    onClose();
  };
  const all = [...peers, ...chosen.filter((id) => !peers.some((p) => p.id === id)).map((id): Peer => ({ id, name: id }))];
  return (
    <Dialog
      title={incoming ? 'Copy the records from' : 'Peers of this domain'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={
        <>
          {old && !incoming && <Button kind="danger" className="left" busy={remove.isPending} disabled={busy} onClick={async () => {
            if (await ask({ title: 'Remove all peers from this domain?', body: 'Cloudflare no longer tells them about changes. The peers stay in the list of the account.', action: 'Remove peers' })) remove.mutate();
          }}>Remove all</Button>}
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={save.isPending} disabled={busy || !all.length}>Save peers</Button>
        </>
      }
    >
      <div className="field" role="group" aria-label="Peers">
        <span>Peers</span>
        <div className="checks">
          {!all.length && <span className="hint">There is no peer yet. Add one to the list of the account first.</span>}
          {all.map((p) => <div key={p.id} className="check-row"><label><input type="checkbox" checked={chosen.includes(p.id)} onChange={() => setChosen(chosen.includes(p.id) ? chosen.filter((x) => x !== p.id) : [...chosen, p.id])} /> {p.name} {p.ip && <span className="mono muted">{p.ip}</span>}</label></div>)}
        </div>
      </div>
      {incoming && (
        <Field label="Look for changes" hint="Cloudflare also looks when the other provider tells it about a change.">
          <select value={refresh} onChange={(e) => setRefresh(Number(e.target.value))}>{[...new Set([...REFRESH, refresh])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>Every {ttl(s)}</option>)}</select>
        </Field>
      )}
      <FormError error={save.error ?? remove.error} attempt={save.submittedAt + remove.submittedAt} />
    </Dialog>
  );
}
