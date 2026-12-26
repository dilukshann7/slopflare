import { Plus, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import { hostProblem } from '../lib/mtls';
import { dropPath, type Row } from '../lib/resource';
import { ascii } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Field, IconButton, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { useSetting } from './zone-settings';
import './moving.css';

const NEEDS = 'SSL and Certificates';
interface Certificate { id: string; issuer?: string; status?: string; expires_on?: string; uploaded_on?: string }
interface Pair { cert_id: string; hostname: string; enabled?: boolean | null; status?: string }
type Level = 'zone' | 'host';

const PAIR_STATES: Record<string, [status: string, label: string]> = { active: ['active', 'Active'], pending_deployment: ['pending', 'On its way'], deployment_timed_out: ['failed', 'Took too long'] };

/** Private keys and certificates are not needed here, so they do not stay in memory. */
const safe = (rows: Row[]) => rows.map((r) => { for (const path of ['private_key', 'certificate']) dropPath(r, path); return r as unknown as Certificate; }).filter((c) => !['deleted', 'pending_deletion'].includes(c.status ?? ''));
/** Without a state, Cloudflare leaves out hostnames that were added or switched a moment ago. */
const PAIRS = { status: 'active,pending_deployment,deployment_timed_out' };
const usePulls = (zone: Zone) => useApi(['origin-pulls', zone.id], async () => {
  const base = `/zones/${zone.id}/origin_tls_client_auth`, [settings, own, single, pairs] = await Promise.all([get<{ enabled?: boolean } | null>(`${base}/settings`), getAll<Row>(base, {}, 100), getAll<Row>(`${base}/hostnames/certificates`, {}, 100), getAll<Pair>(`${base}/hostnames`, PAIRS, 100)]);
  return { enabled: settings?.enabled === true, zone: safe(own), host: safe(single), pairs: pairs.filter((p) => p.enabled !== null) };
});

/** Below the origin certificates: how your server recognizes that a request comes from Cloudflare, and from this domain. */
export function OriginPulls({ zone }: { zone: Zone }) {
  const query = usePulls(zone), base = `/zones/${zone.id}/origin_tls_client_auth`, refresh = [['origin-pulls', zone.id]], [open, setOpen] = useState<{ kind: 'upload'; level: Level } | { kind: 'host' }>(), mode = useSetting(zone, 'ssl').data?.value, weak = mode === 'off' || mode === 'flexible';
  const toggle = useAction((enabled: boolean) => call({ method: 'PUT', path: `${base}/settings`, body: { enabled } }), { success: (on) => (on ? 'Cloudflare shows your certificate to the server' : 'Cloudflare no longer shows your certificate'), refresh, needs: NEEDS });
  const remove = useAction(({ level, id }: { level: Level; id: string }) => call({ method: 'DELETE', path: `${base}${level === 'host' ? '/hostnames/certificates' : ''}/${enc(id)}` }), { success: 'Certificate deleted', refresh, needs: NEEDS });
  const pair = useAction(({ hostname, cert_id, enabled }: Pair) => call({ method: 'PUT', path: `${base}/hostnames`, body: { config: [{ hostname, cert_id, enabled }] } }), { success: ({ hostname, enabled }) => (enabled === null ? `${hostname} is out of the list` : `${hostname} is ${enabled ? 'on' : 'off'}`), refresh, needs: NEEDS });
  const refuse = 'If your server insists on this certificate, it refuses every visitor from then on. Change the server first.';
  const table = (level: Level, list: Certificate[], pairs: Pair[]) => list.length > 0 && (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Certificate</th><th>State</th><th>Expires</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>{list.map((c) => { const used = pairs.filter((p) => p.cert_id === c.id).map((p) => p.hostname), over = !!c.expires_on && Date.parse(c.expires_on) < Date.now(); return <tr key={c.id}><td><div className="cell">{c.issuer || 'Your certificate'}</div><div className="small faint mono cell">{c.id}</div></td><td><Badge status={c.status ?? 'unknown'} /></td><td title={dateTime(c.expires_on)}>{over ? <Badge status="expired" /> : ago(c.expires_on)}</td><td className="end"><IconButton danger label={`Delete the certificate of ${c.issuer || c.id}`} disabled={remove.isPending || used.length > 0} title={used.length ? `Used for ${used.join(', ')}` : 'Delete'} onClick={async () => { if (await ask({ title: 'Delete this certificate?', body: refuse, action: 'Delete certificate' })) remove.mutate({ level, id: c.id }); }}><Trash2 size={15} /></IconButton></td></tr>; })}</tbody>
      </table>
    </div>
  );
  return (
    <Card title="Your own certificate for the way to your server">
      <p className="zf-lead">With it, your server knows that a request comes through this domain, and not only from Cloudflare, whose shared certificate every customer can use. This is called authenticated origin pulls.{weak && ' It has no effect in the present encryption mode. It needs Full or Full (strict).'}</p>
      <Async query={query} rows={2} needs={NEEDS}>
        {(data) => (
          <>
            <div className="setting">
              <div className="grow"><h3>For the whole domain</h3><p>{data.zone.length ? 'Cloudflare shows the newest of these certificates with every request to your server.' : 'Upload a certificate and its private key first.'}</p></div>
              <Button onClick={() => setOpen({ kind: 'upload', level: 'zone' })}><Upload size={14} /> Upload certificate</Button>
              <Switch label="Show it to the server" checked={toggle.isPending ? toggle.variables : data.enabled} disabled={toggle.isPending || (!data.enabled && !data.zone.length)} onChange={async (on) => { if (await ask(on ? { title: 'Show your certificate to the server?', body: 'Your server has to trust the authority of this certificate. If it already insists on the certificate of Cloudflare, it refuses every visitor from then on. Let it accept both first.', action: 'Show certificate' } : { title: 'Stop showing your certificate?', body: refuse, action: 'Stop showing it' })) toggle.mutate(on); }} />
            </div>
            {table('zone', data.zone, [])}
            <div className="setting">
              <div className="grow"><h3>For single hostnames</h3><p>{data.host.length ? 'Goes before the certificate of the whole domain.' : 'For hosts on a server of their own. Up to 10 certificates.'}</p></div>
              {data.host.length > 0 && <Button onClick={() => setOpen({ kind: 'host' })}><Plus size={14} /> Add hostname</Button>}
              <Button onClick={() => setOpen({ kind: 'upload', level: 'host' })}><Upload size={14} /> Upload certificate</Button>
            </div>
            {table('host', data.host, data.pairs)}
            {data.pairs.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Hostname</th><th>Certificate</th><th>State</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>{data.pairs.map((p) => <tr key={p.hostname}><td>{p.hostname}</td><td>{data.host.find((c) => c.id === p.cert_id)?.issuer || <span className="mono">{p.cert_id.slice(0, 8)}</span>}</td><td><Badge status={PAIR_STATES[p.status ?? '']?.[0] ?? p.status ?? 'unknown'} label={PAIR_STATES[p.status ?? '']?.[1]} /></td><td><Switch label={`On: ${p.hostname}`} checked={p.enabled === true} disabled={pair.isPending} onChange={async (on) => { if (on || (await ask({ title: `Stop showing the certificate to ${p.hostname}?`, body: `${refuse} The certificate of the whole domain is not shown for this hostname either.`, action: 'Stop showing it' }))) pair.mutate({ ...p, enabled: on }); }} /></td><td className="end"><IconButton danger label={`Remove ${p.hostname}`} disabled={pair.isPending} onClick={async () => { if (await ask({ title: `Remove ${p.hostname}?`, body: `Its requests get the certificate of the whole domain, if that is on. ${refuse}`, action: 'Remove hostname' })) pair.mutate({ ...p, enabled: null }); }}><Trash2 size={15} /></IconButton></td></tr>)}</tbody>
                </table>
              </div>
            )}
            {open?.kind === 'upload' && <UploadDialog path={`${base}${open.level === 'host' ? '/hostnames/certificates' : ''}`} level={open.level} refresh={refresh} onClose={() => setOpen(undefined)} />}
            {open?.kind === 'host' && <HostDialog zone={zone} base={base} certificates={data.host} taken={data.pairs.map((p) => p.hostname)} refresh={refresh} onClose={() => setOpen(undefined)} />}
          </>
        )}
      </Async>
    </Card>
  );
}

function UploadDialog({ path, level, refresh, onClose }: { path: string; level: Level; refresh: unknown[][]; onClose: () => void }) {
  const [certificate, setCertificate] = useState(''), [key, setKey] = useState('');
  const problem = () => (!/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(certificate) ? 'Paste the certificate, from “-----BEGIN CERTIFICATE-----” to the end.' : !/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+-----END/.test(key) ? 'Paste the private key that belongs to it.' : /ENCRYPTED/.test(key) ? 'This key is protected by a password. Cloudflare needs it without one.' : null);
  return (
    <ChangeDialog title="Upload certificate" action="Upload certificate" success="Certificate uploaded" needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} send={() => call({ method: 'POST', path, body: { certificate: certificate.trim(), private_key: key.trim() } })}>
      <p className="muted">Use a certificate that was made for this alone, not the one of an authority. {level === 'zone' ? 'If it is switched on, the new one is shown within minutes, in place of the old one. Your server has to trust both until then.' : 'Then add the hostnames that it is for.'}</p>
      <Field label="Certificate"><textarea rows={5} value={certificate} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" onChange={(e) => setCertificate(e.target.value)} /></Field>
      <Field label="Private key" hint="It goes to Cloudflare and is not kept here."><textarea rows={5} value={key} spellCheck={false} autoComplete="off" placeholder="-----BEGIN PRIVATE KEY-----" onChange={(e) => setKey(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function HostDialog({ zone, base, certificates, taken, refresh, onClose }: { zone: Zone; base: string; certificates: Certificate[]; taken: string[]; refresh: unknown[][]; onClose: () => void }) {
  const [text, setText] = useState(''), [id, setId] = useState(certificates[0].id), host = ascii(text.includes('.') || !text.trim() ? text : `${text.trim()}.${zone.name}`);
  return (
    <ChangeDialog title="Add hostname" action="Add hostname" success="Hostname added" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => hostProblem(host, zone.name, taken)} sure={() => ask({ title: `Show this certificate to the server of ${host}?`, body: 'The server has to trust the authority of this certificate. If it insists on another one, it refuses every visitor from then on.', action: 'Add hostname' })} send={() => call({ method: 'PUT', path: `${base}/hostnames`, body: { config: [{ hostname: host, cert_id: id, enabled: true }] } })}>
      <Field label="Hostname"><input className="mono" value={text} spellCheck={false} placeholder={`api.${zone.name}`} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Certificate"><select value={id} onChange={(e) => setId(e.target.value)}>{certificates.map((c) => <option key={c.id} value={c.id}>{c.issuer || 'Your certificate'}, {c.id.slice(0, 8)}</option>)}</select></Field>
    </ChangeDialog>
  );
}
