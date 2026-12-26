import { Check, Hourglass, Plus, RotateCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ZONE } from '../data/resources';
import { useZones } from '../lib/account';
import { call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import { aboutStatus, delegationOf, placeOf, proofsOf, recordFor, stepOf, type Proof } from '../lib/proof';
import type { Row } from '../lib/resource';
import { ascii, zoneFor } from '../lib/tunnel';
import type { DnsRecord, Zone } from '../lib/types';
import { ask, Badge, Button, Card, CopyButton } from '../ui/kit';
import { useResource } from '../ui/resource';
import './domain.css';
import './moving.css';
import './proof.css';
import './stores.css';

const PACKS = ZONE.ssl[0], NEEDS = 'SSL and Certificates';

/** Only the DNS of a domain that uses Cloudflare's nameservers counts. With a CNAME setup, the other provider has to have the record. */
const answers = (zone?: Zone) => !!zone && zone.status === 'active' && zone.type !== 'partial' && zone.type !== 'internal';
const keyOf = (zone: string, names: string[]) => ['dns', zone, 'proof', names];
const useRecords = (zone: Zone | undefined, names: string[]) => useApi(keyOf(zone?.id ?? '', names), async () => (await Promise.all(names.map((name) => getAll<DnsRecord>(`/zones/${zone!.id}/dns_records`, { 'name.exact': name }, 100)))).flat(), { enabled: !!zone && names.length > 0 });

/** Records and files that are still wanted, to copy, and to add at once if the domain is in this account. */
export function Proofs({ proofs, refresh }: { proofs: Proof[]; /** What is loaded again after a record was added. */ refresh: unknown[][] }) {
  const zones = useZones().data, home = proofs.map((p) => (p.kind === 'TXT' || p.kind === 'CNAME' ? zoneFor(p.name, zones ?? []) : undefined)), first = home.find(Boolean), here = answers(first) ? first : undefined;
  const names = here ? [...new Set(proofs.flatMap((p, i) => (home[i]?.id === here.id ? [ascii(p.name)] : [])))].sort() : [], records = useRecords(here, names);
  const add = useAction((list: Proof[]) => Promise.all(list.map((p) => call({ method: 'POST', path: `/zones/${here!.id}/dns_records`, body: recordFor(p) }))), { success: (list) => (list.length > 1 ? `${list.length} records added. Cloudflare looks for them within a few minutes.` : 'Record added. Cloudflare looks for it within a few minutes.'), refresh: [['dns', here?.id], ...refresh], needs: 'DNS' });
  const state = (p: Proof, i: number) => (here && home[i]?.id === here.id && records.data ? placeOf(p, records.data) : undefined), missing = proofs.filter((p, i) => state(p, i) === 'missing');
  const askAdd = async (list: Proof[]) => { if (await ask({ title: list.length > 1 ? `Add ${list.length} records to ${here!.name}?` : `Add this record to ${here!.name}?`, body: <>{list.map((p) => <p key={`${p.name} ${p.value}`} className="mono small break">{p.kind} {p.name} {p.value}</p>)}<p style={{ marginTop: 10 }}>They only prove that the name is yours. Visitors notice nothing.</p></>, action: list.length > 1 ? 'Add records' : 'Add record', safe: true })) add.mutate(list); };
  return (
    <div className="proofs">
      {proofs.map((p, i) => {
        const now = state(p, i);
        return (
          <div key={`${p.kind} ${p.name} ${p.value}`} className="proof">
            <span className="tag plain">{p.kind === 'file' ? 'File' : p.kind === 'email' ? 'Mail' : p.kind}</span>
            <dl>
              <div><dt>{p.kind === 'file' ? 'Address' : p.kind === 'email' ? 'Sent to' : 'Name'}</dt><dd className="mono">{p.kind === 'email' ? p.value : p.name}</dd><CopyButton text={p.kind === 'email' ? p.value : p.name} label={p.kind === 'file' ? 'Copy address' : p.kind === 'email' ? 'Copy addresses' : 'Copy name'} /></div>
              {p.kind !== 'email' && <div><dt>{p.kind === 'file' ? 'Content' : 'Value'}</dt><dd className="mono">{p.value}</dd><CopyButton text={p.value} label={p.kind === 'file' ? 'Copy content' : 'Copy value'} /></div>}
            </dl>
            {now === 'there' ? <span className="proof-there"><Check size={14} /> In your DNS</span> : now === 'missing' ? <Button aria-label={`Add the record ${p.name} to DNS`} disabled={add.isPending} onClick={() => askAdd([p])}><Plus size={14} /> Add to DNS</Button> : now === 'other' ? <span className="small proof-other">DNS has another record with this name, which is in the way</span> : null}
          </div>
        );
      })}
      {missing.length > 1 && <div className="row"><Button kind="primary" busy={add.isPending} onClick={() => askAdd(missing)}>{!add.isPending && <Plus size={14} />} Add all {missing.length} records</Button></div>}
      {first && !here && <p className="small muted">{first.type === 'partial' ? `The DNS of ${first.name} is with another provider. Add the records there.` : `${first.name} does not use Cloudflare’s nameservers yet. Until it does, add the records at the present DNS provider.`}</p>}
      {here && records.error && !records.data && <p className="small muted">The app could not look into the DNS of {here.name}. {records.error.message}</p>}
    </div>
  );
}

/* ---------- Edge certificates ---------- */

const KINDS: Record<string, string> = { universal: 'Universal', advanced: 'Advanced', total_tls: 'Total TLS', managed_hostname: 'Managed' };

/** Above the list: certificates that are not ready, with what they wait for. */
export function WaitingCertificates({ zone }: { zone: Zone }) {
  const { query, key } = useResource(PACKS, zone), waiting = (query.data?.rows ?? []).filter((p) => ['proof', 'soon', 'stopped'].includes(stepOf(p.status)) && !['mh_custom', 'sni_custom', 'legacy_custom', 'keyless'].includes(p.type));
  return (
    <>
      {waiting.length > 0 && (
        <Card title={<><h2>Waiting certificates</h2><span className="count">{waiting.length}</span></>}>
          {waiting.map((p) => <WaitingPack key={p.id} zone={zone} pack={p} refresh={[key]} />)}
        </Card>
      )}
      <Quota zone={zone} />
    </>
  );
}

function WaitingPack({ zone, pack, refresh }: { zone: Zone; pack: Row; refresh: unknown[][] }) {
  const step = stepOf(pack.status), proofs = proofsOf(pack.validation_records), forever = delegationOf(pack.dcv_delegation_records), errors = ((pack.validation_errors as { message?: string }[] | undefined) ?? []).map((e) => e.message).filter(Boolean), [easier, setEasier] = useState(false);
  // An order that ran out of time starts anew. One that still waits is only looked at again.
  const over = pack.status === 'validation_timed_out' && pack.type === 'advanced', retry = useAction(() => call({ method: 'PATCH', path: `/zones/${zone.id}/ssl/${over ? 'certificate_packs' : 'verification'}/${enc(pack.id)}`, body: {} }), { success: 'Cloudflare is looking again. This can take some minutes.', refresh, needs: NEEDS });
  const auto = zone.type !== 'partial' && proofs.some((p) => p.kind === 'TXT') && step === 'proof';
  return (
    <div className="proof-item">
      <div className="proof-head">
        {step === 'stopped' ? <TriangleAlert size={16} className="proof-bad" /> : <Hourglass size={16} />}
        <div className="grow"><h3 className="break">{(pack.hosts as string[]).join(', ')} <Badge status={step === 'stopped' ? 'critical' : 'pending'} label={KINDS[pack.type] ?? 'Certificate'} /></h3><p>{aboutStatus(pack.status) || `State: ${String(pack.status).replace(/_/g, ' ')}.`}</p>{errors.map((e) => <p key={e} className="proof-error">{e}</p>)}</div>
        {(step === 'proof' || over) && <Button busy={retry.isPending} onClick={() => retry.mutate()}>{!retry.isPending && <RotateCw size={14} />} Try again</Button>}
      </div>
      {(step === 'proof' || step === 'stopped') && proofs.length > 0 && (
        <>
          <p className="small muted">{auto ? 'Cloudflare adds these records by itself if it can. If the certificate does not come, add them here.' : `The authority looks for ${proofs.length === 1 ? 'this' : 'all of these'}:`}</p>
          <Proofs proofs={proofs} refresh={refresh} />
        </>
      )}
      {step === 'proof' && !proofs.length && <p className="small muted">Cloudflare does not name a record yet. Look again in a minute.</p>}
      {step === 'proof' && forever.length > 0 && (easier
        ? <><p className="small muted">With {forever.length === 1 ? 'this record' : 'these records'}, Cloudflare proves it by itself from now on, also when the certificate is renewed. An old TXT record with the same name has to be deleted first.</p><Proofs proofs={forever} refresh={refresh} /></>
        : <p><button type="button" className="link go small" onClick={() => setEasier(true)}>Do this only once, for all renewals too</button></p>)}
    </div>
  );
}

/** How many certificates may still be ordered. Only shown where the paid add-on is there. */
function Quota({ zone }: { zone: Zone }) {
  const { data } = useApi(['pack-quota', zone.id], () => get<{ advanced?: { allocated?: number; used?: number } }>(`/zones/${zone.id}/ssl/certificate_packs/quota`)), { allocated = 0, used = 0 } = data?.advanced ?? {};
  if (!allocated) return null;
  const part = Math.min(1, used / allocated);
  return <section className="card st-quota"><span>Advanced certificates</span><span className="mv-track" aria-hidden><i className={part >= 1 ? 'full' : part >= 0.8 ? 'near' : undefined} style={{ width: `${part * 100}%` }} /></span><span className="muted">{num(used)} of {num(allocated)} used</span></section>;
}
