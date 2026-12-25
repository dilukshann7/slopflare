import { Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useZones } from '../lib/account';
import { bridge, call, CfError, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { DOMAIN_STATUS, domainAddresses, recordConflict, type CustomDomain } from '../lib/gateway-rules';
import { ascii, hostnameOf, hostnameProblem, zoneFor } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, IconButton } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { NEEDS, type GatewayTabProps } from './gateway-data';
import { SaveDialog, useOf, useRowPin } from './gateway-parts';

const ACCESS = 'https://developers.cloudflare.com/ai-gateway/configuration/cloudflare-access/';
const ROW = 'gateway-domains';
interface DnsRow { id: string; type: string; name: string; content: string; proxied?: boolean; comment?: string | null }
/** Marks the record as made for this gateway, so that it can be found again when the domain goes. */
const commentOf = (gateway: string) => `AI Gateway ${gateway}`;
const recordsAt = async (zone: string, hostname: string) => (await getAll<DnsRow>(`/zones/${zone}/dns_records`, { 'name.exact': hostname }, 100)).filter((r) => r.name.toLowerCase() === hostname);
const createRecord = (zone: string, hostname: string, target: string, gateway: string) => call({ method: 'POST', path: `/zones/${zone}/dns_records`, body: { type: 'CNAME', name: hostname, content: target, proxied: true, ttl: 1, comment: commentOf(gateway) } });
/** Cloudflare sends times in milliseconds here. */
const status = (d: CustomDomain) => DOMAIN_STATUS[d.status] ?? [d.status, ''];

/** Addresses of the account's own for this gateway. */
export function GatewayDomains({ gateway: g }: GatewayTabProps) {
  const { path, key, query } = useOf<CustomDomain>(g.id, 'custom-domains'), zones = useZones().data ?? [], client = useQueryClient();
  const [open, setOpen] = useState<CustomDomain | 'new' | null>(null);
  const pinOf = useRowPin(g.id, 'domains', ROW, 'Address of a gateway');
  useWantedRow(ROW, { rows: query.data, loading: query.isFetching, idOf: (d) => d.hostname, noun: 'domain' }, setOpen);
  const remove = useAction(async ({ domain, zone, record }: { domain: CustomDomain; zone?: Zone; record?: DnsRow }) => {
    await call({ method: 'DELETE', path: `${path}/${enc(domain.hostname)}` });
    if (!record || !zone) return;
    try { await call({ method: 'DELETE', path: `/zones/${zone.id}/dns_records/${record.id}` }); } catch (e) { throw new Error(`${domain.hostname} is removed from the gateway, but its DNS record is still there. ${explain(e, 'DNS')}`); }
    void client.invalidateQueries({ queryKey: ['dns', zone.id] });
  }, { success: ({ domain }) => `${domain.hostname} removed`, refresh: [key], needs: NEEDS });
  const [looking, setLooking] = useState(false);
  const askRemove = async (domain: CustomDomain) => {
    setLooking(true);
    const zone = zoneFor(domain.hostname, zones);
    const [target, records] = await Promise.all([get<CustomDomain>(`${path}/${enc(domain.hostname)}`).then((d) => d.cname_target).catch(() => undefined), zone ? recordsAt(zone.id, domain.hostname).catch(() => null) : null]);
    setLooking(false);
    const cnames = (records ?? []).filter((r) => r.type === 'CNAME'), record = cnames.find((r) => (target && r.content === target) || r.comment === commentOf(g.id));
    const rest = record ? `Its DNS record, a CNAME to ${record.content}, is deleted too.` : cnames.length ? `Its DNS record, a CNAME to ${cnames[0].content}, stays. Delete it under DNS if nothing else uses it.` : records ? '' : 'Slopflare could not look at its DNS record. Delete it under DNS if nothing else uses it.';
    if (await ask({ title: `Remove ${domain.hostname}?`, body: `Apps that use this address fail at once. The gateway stays and works at its other addresses. ${rest}`, action: 'Remove domain', typeToConfirm: domain.hostname })) remove.mutate({ domain, zone, record });
  };
  const add = <Button kind="primary" onClick={() => setOpen('new')}><Plus size={14} /> Add domain</Button>;
  return (
    <div className="stack">
      <Card title={<><h2>Domains</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
        <Async query={query} needs={NEEDS}>
          {(rows) => !rows.length ? <Empty title="No address of your own yet" action={add}>Apps can use a name such as ai.example.com in place of the long address of Cloudflare. Account and gateway are not needed in it any more.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Domain</th><th>State</th><th>Added</th><th /></tr></thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.hostname}>
                      <td><div className="cell main"><button type="button" className="link" onClick={() => setOpen(d)}>{d.hostname}</button></div></td>
                      <td><Badge status={d.status} label={status(d)[0]} />{status(d)[1] && <div className="small muted">{status(d)[1]}</div>}</td>
                      <td title={dateTime(d.created_at)}>{ago(d.created_at)}</td>
                      <td className="end"><RowPin {...pinOf(d.hostname, d.hostname)} /><CopyButton text={`https://${d.hostname}/v1`} label={`Copy the address for all models at ${d.hostname}`} /><IconButton danger label={`Remove ${d.hostname}`} disabled={looking || remove.isPending} onClick={() => askRemove(d)}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {!!query.data?.length && <p className="small muted">With Cloudflare Access in front of such a domain, people sign in before they can use the gateway, and policies know who they are. <button type="button" className="link go" onClick={() => bridge.openExternal(ACCESS)}>Show how</button></p>}
      {open === 'new' && <AddDialog gateway={g.id} secured={!!g.authentication} path={path} listKey={key} taken={(query.data ?? []).map((d) => d.hostname)} zones={zones} onDone={setOpen} onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <Details gateway={g.id} secured={!!g.authentication} path={path} listKey={key} domain={open} zones={zones} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AddDialog({ gateway, secured, path, listKey, taken, zones, onDone, onClose }: { gateway: string; secured: boolean; path: string; listKey: string[]; taken: string[]; zones: Zone[]; onDone: (domain: CustomDomain) => void; onClose: () => void }) {
  const client = useQueryClient();
  const [form, setForm] = useState({ sub: 'ai', zone: '', tls: '1.2' });
  const zone = zones.find((z) => z.id === form.zone), hostname = zone ? hostnameOf(form.sub, zone.name) : '';
  const submit = async () => {
    if (!zone) throw new Error('Choose a domain.');
    const problem = hostnameProblem(hostname);
    if (problem) throw new Error(problem);
    if (hostname.includes('*')) throw new Error('A name with * is not possible here.');
    if (taken.includes(hostname)) throw new Error(`${hostname} already belongs to this gateway.`);
    // Without the permission for DNS, the domain can still be added. Its record is then shown to be made by hand.
    let mayDns = true;
    const records = await recordsAt(zone.id, hostname).catch((e) => { if (e instanceof CfError && e.denied) { mayDns = false; return []; } throw e; });
    const conflict = recordConflict(records, hostname);
    if (conflict) throw new Error(conflict);
    if (hostname === ascii(zone.name) && !(await ask({ title: `Use ${hostname} itself?`, body: 'This is the main name of your domain. A website cannot be there at the same time. A name such as ai.example.com is usually better.', action: 'Use it' }))) return false;
    if (!secured && !(await ask({ title: 'Add an address that everybody can use?', body: `This gateway asks for no Cloudflare token. Everybody who finds ${hostname} can send requests, and you pay for those with a stored key. Turn on “Require a Cloudflare token” in the settings, or put Cloudflare Access in front of the domain.`, action: 'Add it anyway' }))) return false;
    const { result } = await call<CustomDomain>({ method: 'POST', path, body: { domain: hostname, zone_id: zone.id, minTLS: form.tls } });
    void client.invalidateQueries({ queryKey: listKey });
    try {
      if (!mayDns) throw new Error('Your API token cannot change DNS.');
      await createRecord(zone.id, hostname, result!.cname_target!, gateway);
      void client.invalidateQueries({ queryKey: ['dns', zone.id] });
      toast.ok(`${hostname} added. It works in a few minutes`);
    } catch (e) {
      toast.error(`${hostname} is added, but it still needs its DNS record. ${explain(e, 'DNS')}`);
    }
    onDone(result!);
    return false;
  };
  return (
    <SaveDialog title="Add domain" action="Add domain" onSave={submit} onClose={onClose}>
      <div className="cols">
        <Field label="Name"><input value={form.sub} spellCheck={false} placeholder="ai" onChange={(e) => setForm({ ...form, sub: e.target.value })} /></Field>
        <Field label="Domain"><select value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })}><option value="">Choose one</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
      </div>
      <Field label="Oldest TLS version" hint="Only very old apps need less than 1.2."><select value={form.tls} onChange={(e) => setForm({ ...form, tls: e.target.value })}>{['1.0', '1.1', '1.2', '1.3'].map((v) => <option key={v} value={v}>TLS {v}</option>)}</select></Field>
      <p className="small muted">{hostname ? <>Slopflare adds <span className="mono">{hostname}</span> to the gateway and creates a proxied CNAME record for it.</> : 'Slopflare also creates the DNS record.'} An existing record is never replaced.</p>
    </SaveDialog>
  );
}

function Details({ gateway, secured, path, listKey, domain, zones, onClose }: { gateway: string; secured: boolean; path: string; listKey: string[]; domain: CustomDomain; zones: Zone[]; onClose: () => void }) {
  const zone = zoneFor(domain.hostname, zones), client = useQueryClient();
  const query = useApi(['ai-gateway-domain', path, domain.hostname], async () => {
    const now = await get<CustomDomain>(`${path}/${enc(domain.hostname)}`);
    // Only looked up while something is missing.
    return { ...now, records: now.status === 'active' || !zone ? null : await recordsAt(zone.id, domain.hostname).catch(() => null) };
  });
  const now: CustomDomain = query.data ?? domain, target = now.cname_target ?? domain.cname_target, waits = now.status === 'pending_dcv' || now.status === 'initializing', noRecord = waits && !!target && !!query.data?.records && !query.data.records.some((r) => r.type === 'CNAME' && r.content === target);
  const create = useAction(() => createRecord(zone!.id, domain.hostname, target!, gateway), { success: 'DNS record created', refresh: [['ai-gateway-domain', path, domain.hostname], ...(zone ? [['dns', zone.id]] : [])], needs: 'DNS' });
  const close = () => { if (now.status !== domain.status) void client.invalidateQueries({ queryKey: listKey }); onClose(); };
  return (
    <Dialog title={domain.hostname} onClose={close} footer={<Button kind="primary" onClick={close}>Close</Button>}>
      <div className="row wrap"><Badge status={now.status} label={status(now)[0]} />{status(now)[1] && <span className="muted">{status(now)[1]}</span>}</div>
      {query.error && <p className="small muted" role="alert">The state could not be read again. {explain(query.error, NEEDS)}</p>}
      {waits && target && (
        <div className="field"><span>DNS record</span><div className="row inset"><span className="mono break grow">CNAME {domain.hostname} to {target}</span><CopyButton text={target} label="Copy the target of the DNS record" /></div>
          {noRecord && <span className="row wrap"><span className="hint">This record is missing.</span>{zone && <Button busy={create.isPending} onClick={() => create.mutate()}>Create it</Button>}</span>}
        </div>
      )}
      {domainAddresses(domain.hostname).map(([label, address]) => <div className="field" key={address}><span>{label}</span><div className="row inset"><span className="mono break grow">{address}</span><CopyButton text={address} label={`Copy the address: ${label}`} /></div></div>)}
      <p className="small muted">Put the first one as the base address into the library of OpenAI or Anthropic. {secured ? 'The Cloudflare token goes where the key would be.' : 'This gateway asks for no Cloudflare token.'}</p>
    </Dialog>
  );
}
