import { Download, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { CERTIFICATE_STATES, certificateName, configBody, daysLeft, type Certificate, type Config } from '../lib/zt-gateway';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { ChangeDialog } from './compute-forms';
import { usePolling } from './compute-parts';
import { CERTIFICATES, configKey, NEEDS, useConfig } from './zt-gateway-parts';

const STEPS = 'Make one, put it on your devices, and only then use it for the inspection.';

/** The certificates with which Gateway looks into encrypted traffic, from making one to using it. */
export function CertificateList() {
  const account = useAccount(), base = `/accounts/${account.id}/gateway/certificates`, { key, query } = useResource(CERTIFICATES), rows = (query.data?.rows ?? []) as Certificate[], config = useConfig(), /** Undefined while it is not known. */ inspects = config.data && !!config.data.tls_decrypt?.enabled, [making, setMaking] = useState(false);
  const refresh = [key, configKey(account.id)], waiting = rows.some((c) => c.binding_status?.startsWith('pending'));
  usePolling('gateway-certificates', waiting, 5000, query.refetch);
  const turn = useAction(({ c, on }: { c: Certificate; on: boolean }) => call({ method: 'POST', path: `${base}/${enc(c.id)}/${on ? 'activate' : 'deactivate'}` }), { success: ({ on }) => (on ? 'Cloudflare gets the certificate ready' : 'Cloudflare withdraws the certificate'), refresh, needs: NEEDS });
  const use = useAction(async ({ c, off }: { c: Certificate; /** The question said that nothing changes yet. */ off: boolean }) => {
    const path = `/accounts/${account.id}/gateway/configuration`, now = (await get<{ settings?: Config } | null>(path))?.settings ?? {};
    if (off && now.tls_decrypt?.enabled) throw new Error('Somebody turned the inspection on meanwhile, so nothing was changed. This certificate would count for all devices at once.');
    await call({ method: 'PATCH', path, body: configBody(now, { certificate: { id: c.id } }) });
  }, { success: 'Gateway uses this certificate now', refresh, needs: NEEDS });
  const remove = useAction((c: Certificate) => call({ method: 'DELETE', path: `${base}/${enc(c.id)}` }), { success: 'Certificate deleted', refresh, needs: NEEDS });
  const save = useAction(async (c: Certificate) => {
    const { certificate } = await get<Certificate>(`${base}/${enc(c.id)}`);
    if (!certificate) throw new Error('Cloudflare did not answer with the certificate. Load it in Cloudflare instead.');
    const res = await bridge.saveText(certificate, 'gateway-certificate.pem');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) throw new Error(res.error ?? 'The file could not be saved.');
  });
  const busy = turn.isPending || use.isPending || remove.isPending, add = <Button kind="primary" onClick={() => setMaking(true)}><Plus size={15} /> New certificate</Button>;
  const askUse = () => ask({ title: 'Use this certificate for the inspection?', action: 'Use it', typeToConfirm: inspects === false ? undefined : 'use', safe: inspects === false, body: inspects !== false ? <div className="stack tight"><p><b>{inspects ? 'Gateway inspects HTTPS now, so this counts at once.' : 'It could not be read whether Gateway inspects HTTPS now. If it does, this counts at once.'}</b> Every device that does not have the new certificate shows a warning on almost every website, and many apps stop working.</p><p>Save the certificate and put it on all of your devices first.</p></div> : 'Gateway does not inspect HTTPS now, so nothing changes for your devices yet. Put the certificate on them before you turn the inspection on.' });
  return (
    <>
      <Card title={<><h2>Certificates</h2>{rows.length > 0 && <span className="count">{num(rows.length)}</span>}</>} actions={rows.length > 0 && add}>
        <Async query={query} needs={NEEDS}>
          {() => !rows.length ? <Empty title="No certificate yet" action={add}>Gateway needs a certificate on your devices to look into encrypted traffic. {STEPS}</Empty> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Certificate</th><th>State</th><th>Ends</th><th /></tr></thead>
                <tbody>{rows.map((c) => {
                  const [status, label] = CERTIFICATE_STATES[c.binding_status ?? ''] ?? ['pending', c.binding_status ?? 'Not known'], left = daysLeft(c), over = left < 0, name = certificateName(c), ready = c.binding_status === 'available';
                  return (
                    <tr key={c.id}>
                      <td><div className="cell">{name}</div><div className="small faint mono cell" title={c.fingerprint}>{c.fingerprint || c.id}</div></td>
                      <td><Badge status={c.in_use ? 'active' : status} label={c.in_use ? 'In use' : label} /></td>
                      <td title={dateTime(c.expires_on)}>{over ? <Badge status="expired" /> : Number.isFinite(left) ? <>{new Date(c.expires_on!).toLocaleDateString(undefined, { dateStyle: 'medium' })}{left < 60 && <div className="small muted">In {num(left)} days</div>}</> : 'Not known'}</td>
                      <td><div className="row" style={{ justifyContent: 'flex-end' }}>
                        {c.binding_status === 'inactive' && !over && <Button disabled={busy} onClick={() => turn.mutate({ c, on: true })}>Get it ready</Button>}
                        {ready && !c.in_use && !over && <Button disabled={busy || config.isLoading} onClick={async () => { if (await askUse()) use.mutate({ c, off: inspects === false }); }}>Use for the inspection</Button>}
                        {ready && !c.in_use && <Button disabled={busy} onClick={async () => { if (await ask({ title: `Withdraw ${name}?`, body: 'It can no longer be chosen for the inspection. You can get it ready again later.', action: 'Withdraw', safe: true })) turn.mutate({ c, on: false }); }}>Withdraw</Button>}
                        <IconButton label={`Save the certificate ${name} to a file`} disabled={save.isPending} onClick={() => save.mutate(c)}><Download size={15} /></IconButton>
                        {c.binding_status === 'inactive' && <IconButton danger label={`Delete the certificate ${name}`} disabled={busy} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: 'It is not in use. If it is still on devices, take it off there as well.', action: 'Delete certificate' })) remove.mutate(c); }}><Trash2 size={15} /></IconButton>}
                      </div></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              <p className="zg-pad small muted">{STEPS} The Cloudflare client can put it on devices by itself, see Devices, Settings.</p>
            </>
          )}
        </Async>
      </Card>
      {making && <NewCertificate refresh={refresh} onClose={() => setMaking(false)} />}
    </>
  );
}

const TERMS: [string, string][] = [['365', '1 year'], ['1095', '3 years'], ['1825', '5 years, which Cloudflare recommends'], ['3650', '10 years'], ['own', 'Another number of days']];
function NewCertificate({ refresh, onClose }: { refresh: unknown[][]; onClose: () => void }) {
  const account = useAccount(), [term, setTerm] = useState('1825'), [days, setDays] = useState('1825'), value = Number(term === 'own' ? days : term);
  return (
    <ChangeDialog title="New certificate" action="Make certificate" success="Certificate made" refresh={refresh} needs={NEEDS} onClose={onClose} problem={() => (Number.isInteger(value) && value >= 1 && value <= 10_950 ? null : 'Enter a number of days from 1 to 10950.')} send={() => call({ method: 'POST', path: `/accounts/${account.id}/gateway/certificates`, body: { validity_period_days: value } })}>
      <p className="muted">Nothing changes for your devices yet. An account can make three certificates per day, and have five of them.</p>
      <Field label="Valid for"><select value={term} onChange={(e) => setTerm(e.target.value)}>{TERMS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      {term === 'own' && <Field label="Days"><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>}
    </ChangeDialog>
  );
}
