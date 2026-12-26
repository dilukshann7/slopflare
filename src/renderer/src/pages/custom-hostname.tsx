import { ClipboardCopy, ExternalLink, Pencil, RotateCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ZONE } from '../data/resources';
import { bridge, call, CfError, copy, enc, get, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { aboutStatus, customerText, delegationOf, hostnameState, ownershipOf, proofsOf, settable, sslBody, stepOf, type CustomHostname } from '../lib/proof';
import { changedSince, type Row } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, Page, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { usePolling } from './compute-parts';
import { CIPHER_SETS, setOf } from '../lib/ciphers';
import { Proofs } from './ssl-proof';
import type { ZoneItemProps } from './zone-items';

const HOSTNAMES = ZONE.hostnames[0];
const NEEDS = 'SSL and Certificates';
const isEnterprise = (zone: Zone) => /enterprise/i.test(zone.plan.name);
/** Cloudflare answers 404 until one has been set. */
const useFallback = (zone: Zone) => useApi(['fallback-origin', zone.id], async (): Promise<{ origin?: string; status?: string }> => {
  try { return (await get<{ origin?: string } | null>(`/zones/${zone.id}/custom_hostnames/fallback_origin`)) ?? {}; } catch (error) { if (error instanceof CfError && error.status === 404) return {}; throw error; }
});

export function HostnamePage({ zone, id }: ZoneItemProps) {
  const path = `/zones/${zone.id}/custom_hostnames/${enc(id)}`, key = ['custom-hostname', zone.id, id], query = useApi(key, () => get<CustomHostname>(path)), h = query.data, list = () => go('zones', zone.id, 'hostnames', HOSTNAMES.id);
  const open = !!h && (hostnameState(h.status)[0] === 'pending' || ['proof', 'soon'].includes(stepOf(h.ssl?.status)));
  usePolling(`custom-hostname/${id}`, open, 30_000, query.refetch);
  const state = h && hostnameState(h.status);
  return (
    <Page
      title={h?.hostname ?? (query.error ? id : undefined)} back={{ label: `Custom hostnames of ${zone.name}`, onClick: list }}
      sub={h && state && <span className="row"><Badge status={state[0]} label={state[1]} /><span className="truncate">{h.ssl ? (stepOf(h.ssl.status) === 'ready' ? 'Certificate active' : `Certificate: ${String(h.ssl.status ?? 'none').replace(/_/g, ' ')}`) : 'No certificate'}</span></span>}
      actions={h && <Button onClick={() => bridge.openExternal(`https://${h.hostname}`)}><ExternalLink size={14} /> Visit site</Button>}
    >
      {query.error instanceof CfError && query.error.status === 404 ? <Card><Empty title="This hostname no longer exists" action={<Button onClick={list}>Show all hostnames</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : (
        <Async query={query} bare needs={NEEDS}>
          {(data) => <div className="stack"><Setup zone={zone} hostname={data} path={path} refresh={[key]} /><Settings zone={zone} hostname={data} path={path} refresh={[key, ['resource', `/zones/${zone.id}/custom_hostnames`]]} /></div>}
        </Async>
      )}
    </Page>
  );
}

interface Props { zone: Zone; hostname: CustomHostname; path: string; refresh: unknown[][] }

/** What the customer still has to do, in the order that causes no interruption. */
function Setup({ zone, hostname: h, path, refresh }: Props) {
  const fallback = useFallback(zone).data, target = fallback?.origin, active = hostnameState(h.status)[0] === 'active', step = stepOf(h.ssl?.status), ownership = active ? [] : ownershipOf(h), certificate = step === 'ready' ? [] : proofsOf(h.ssl?.validation_records), forever = step === 'ready' ? [] : delegationOf(h.ssl?.dcv_delegation_records);
  const errors = (h.ssl?.validation_errors ?? []).map((e) => e.message).filter(Boolean) as string[], waits = !!h.ssl && step !== 'ready' && step !== 'gone';
  const again = useAction(async () => {
    // Cloudflare looks again when it gets the settings once more, so they have to be the ones it has now.
    const now = await get<CustomHostname>(path);
    if (now.ssl) await call({ method: 'PATCH', path, body: { ssl: sslBody(now.ssl, {}, isEnterprise(zone)) } });
  }, { success: 'Cloudflare is checking again', refresh, needs: NEEDS });
  if (active && !waits) return null;
  const text = customerText(h, target, [...ownership.slice(0, 1), ...certificate]);
  return (
    <Card title="What is still missing" actions={<><Button onClick={() => copy(text, 'Text for your customer copied')}><ClipboardCopy size={14} /> Copy all for the customer</Button>{h.ssl?.method && <Button kind="primary" busy={again.isPending} onClick={() => again.mutate()}>{!again.isPending && <RotateCw size={14} />} Check again</Button>}</>}>
      <ol className="proof-steps">
        <li data-done={active || undefined}>
          <h3>Prove that the hostname belongs to the customer</h3>
          {active ? <p>Done.</p> : ownership.length ? <><p>One of these is enough. It works before the hostname moves to you, so visitors notice nothing. Without it, the last step proves it too.</p><Proofs proofs={ownership} refresh={refresh} /></> : <p>Cloudflare asks for no record. The hostname is active as soon as it leads to you.</p>}
          {!active && h.verification_errors?.map((e) => <p key={e} className="proof-error">{e.replace(/^./, (c) => c.toUpperCase())}</p>)}
        </li>
        {h.ssl && (
          <li data-done={step === 'ready' || undefined}>
            <h3>Prove it to the authority of the certificate</h3>
            <p>{step === 'ready' ? 'Done.' : aboutStatus(h.ssl.status) || `State: ${String(h.ssl.status).replace(/_/g, ' ')}.`}</p>
            {errors.map((e) => <p key={e} className="proof-error">{e}</p>)}
            {certificate.length > 0 && <Proofs proofs={certificate} refresh={refresh} />}
            {step === 'proof' && h.ssl.method === 'http' && <p>Cloudflare serves this file by itself as soon as the hostname leads to you. It is only needed on the old server if the certificate has to be ready before that.</p>}
            {step === 'proof' && forever.length > 0 && <details className="mv-more"><summary>Do this only once, for all renewals too</summary><p className="small muted" style={{ marginBottom: 9 }}>With this record, Cloudflare proves it by itself from then on. An old TXT record with the same name has to be deleted first.</p><Proofs proofs={forever} refresh={refresh} /></details>}
          </li>
        )}
        <li data-done={active || undefined}>
          <h3>Point the hostname to you</h3>
          {active ? <p>Done.</p> : target ? <Proofs proofs={[{ kind: 'CNAME', name: h.hostname, value: target }]} refresh={refresh} /> : <p>Set a fallback origin in the list of custom hostnames first. The customer’s CNAME record leads to it.</p>}
        </li>
      </ol>
    </Card>
  );
}

/* ---------- Settings ---------- */

type Part = 'origin' | 'method' | 'tls' | 'ciphers';
const METHODS: [string, string][] = [['http', 'With a file, which Cloudflare serves by itself'], ['txt', 'With a DNS record'], ['email', 'With a mail to the owner of the domain']];
const TLS = ['1.0', '1.1', '1.2', '1.3'];

function Settings({ zone, hostname: h, path, refresh }: Props) {
  const [open, setOpen] = useState<{ part: Part; was: CustomHostname }>(), fallback = useFallback(zone).data?.origin, ssl = h.ssl, own = !!ssl && !ssl.method, set = ssl?.settings ?? {}, enterprise = isEnterprise(zone);
  // The page loads again while something is pending, but a form belongs to the hostname as it was when it opened.
  const was = open?.was ?? h, save = async (change: Row) => {
    if (changedSince(settable(was, enterprise), settable(await get<CustomHostname>(path), enterprise), change, {})) throw new Error('This hostname was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.');
    await call({ method: 'PATCH', path, body: change });
  }, saveSsl = (change: Row) => save({ ssl: sslBody(was.ssl!, change, enterprise) });
  const toggle = useAction(({ setting, on }: { setting: 'http2' | 'tls_1_3'; on: boolean }) => saveSsl({ settings: { ...set, [setting]: on ? 'on' : 'off' } }), { success: 'Hostname saved', refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Hostname deleted', refresh: [['resource', `/zones/${zone.id}/custom_hostnames`], ['hostname-quota', zone.id]], needs: NEEDS, onDone: () => leave(['zones', zone.id, 'hostnames', HOSTNAMES.id, h.id], 'zones', zone.id, 'hostnames', HOSTNAMES.id) });
  const row = (title: string, text: string, part: Part, label: string) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{text}</p></div><Button onClick={() => setOpen({ part, was: h })}><Pencil size={14} /> {label}</Button></div>, form = { hostname: was, refresh, onClose: () => setOpen(undefined) };
  return (
    <>
      {ssl && (
        <Card title="Certificate">
          <div className="domain-facts">
            <dl className="kv-list">
              <dt>Covers</dt><dd>{ssl.hosts?.join(', ') || `${h.hostname}${ssl.wildcard ? `, *.${h.hostname}` : ''}`}</dd>
              <dt>Issued by</dt><dd>{ssl.issuer || AUTHORITIES[ssl.certificate_authority ?? ''] || ssl.certificate_authority || dash}</dd>
              <dt>Expires</dt><dd>{ssl.expires_on ? <>{dateTime(ssl.expires_on)} {Date.parse(ssl.expires_on) < Date.now() ? <Badge status="expired" /> : <span className="muted">({ago(ssl.expires_on)}{!own && ', Cloudflare renews it before'})</span>}</> : dash}</dd>
            </dl>
          </div>
          {own ? <p className="zf-lead">You uploaded this certificate yourself, so it has to be renewed in the dashboard or with the API.</p> : (
            <>
              {row('How it is proven', METHODS.find(([id]) => id === ssl.method)?.[1] ?? ssl.method!, 'method', 'Change way')}
              {row('Oldest TLS version', set.min_tls_version ? `TLS ${set.min_tls_version}. Older browsers and programs cannot connect.` : `As the domain ${zone.name} says.`, 'tls', 'Change version')}
              {row('Ciphers', set.ciphers?.length ? (setOf(set.ciphers)?.[1] ?? `${set.ciphers.length} chosen ones`) : 'As the domain says.', 'ciphers', 'Change ciphers')}
              {(['http2', 'tls_1_3'] as const).map((s) => <div key={s} className="setting"><div className="grow"><h3>{s === 'http2' ? 'HTTP/2' : 'TLS 1.3'}</h3><p>{s === 'http2' ? 'Loads many files over one connection.' : 'The newest and fastest version.'}{!set[s] && ` Not set here, so the domain ${zone.name} decides.`}</p></div><Switch label={s === 'http2' ? 'HTTP/2' : 'TLS 1.3'} checked={set[s] !== 'off'} disabled={toggle.isPending} onChange={(on) => toggle.mutate({ setting: s, on })} /></div>)}
            </>
          )}
        </Card>
      )}
      <Card>
        {row('Server', h.custom_origin_server ? `${h.custom_origin_server}${h.custom_origin_sni ? `, asked for as ${h.custom_origin_sni}` : ''}` : `The fallback origin${fallback ? `, ${fallback}` : ', which is not set yet'}.`, 'origin', 'Change server')}
        {!!Object.keys(h.custom_metadata ?? {}).length && <div className="setting"><div className="grow"><h3>Data for rules and Workers</h3><p className="mono break">{Object.entries(h.custom_metadata!).map(([k, v]) => `${k}: ${v}`).join(', ')}</p></div></div>}
        <div className="setting"><div className="grow"><h3>ID</h3><p className="mono break">{h.id}</p></div><CopyButton text={h.id} label="Copy ID" /></div>
        <div className="setting"><div className="grow"><h3>Delete this hostname</h3><p>Visitors of {h.hostname} get an error until the customer points it elsewhere.</p></div><Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${h.hostname}?`, body: 'The customer’s domain stops working at once, and its certificate is deleted. The customer has to prove everything again if it comes back.', action: 'Delete hostname', typeToConfirm: h.hostname.length <= 60 ? h.hostname : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete hostname</Button></div>
      </Card>
      {open?.part === 'origin' && <OriginDialog {...form} zone={zone} save={save} />}
      {open?.part === 'method' && <MethodDialog {...form} save={saveSsl} />}
      {open?.part === 'tls' && <TlsDialog {...form} zone={zone} save={saveSsl} />}
      {open?.part === 'ciphers' && <CiphersDialog {...form} save={saveSsl} />}
    </>
  );
}
export const AUTHORITIES: Record<string, string> = { google: 'Google Trust Services', lets_encrypt: 'Let’s Encrypt', ssl_com: 'SSL.com', digicert: 'DigiCert' };

interface FormProps { hostname: CustomHostname; save: (change: Row) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }

function OriginDialog({ zone, hostname: h, save, refresh, onClose }: FormProps & { zone: Zone }) {
  const [server, setServer] = useState(h.custom_origin_server ?? ''), [sni, setSni] = useState(h.custom_origin_sni ?? ''), host = server.trim().toLowerCase();
  return (
    <ChangeDialog title="Server" action="Save server" success="Server saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (!host || /^[\w-]+(\.[\w-]+)+$/.test(host) ? null : `Enter a hostname that has a DNS record in ${zone.name}.`)} same={() => host === (h.custom_origin_server ?? '') && sni.trim() === (h.custom_origin_sni ?? '')}
      sure={() => ask({ title: `Send visitors of ${h.hostname} to ${host || 'the fallback origin'}?`, body: 'This counts within seconds. If the server does not know this hostname, or has no certificate for it, visitors see an error.', action: 'Save server', safe: true })}
      send={() => save({ ...(host !== (h.custom_origin_server ?? '') && { custom_origin_server: host }), ...(sni.trim() !== (h.custom_origin_sni ?? '') && { custom_origin_sni: sni.trim() }) })}>
      <Field label="Hostname (optional)" hint={`It needs a DNS record in ${zone.name}. Empty uses the fallback origin.`}><input className="mono" value={server} spellCheck={false} placeholder={`eu.${zone.name}`} onChange={(e) => setServer(e.target.value)} /></Field>
      <Field label="Name in the TLS request (optional)" hint="For servers that choose their certificate by this name. Needs the Enterprise plan."><input className="mono" value={sni} spellCheck={false} onChange={(e) => setSni(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function MethodDialog({ hostname: h, save, refresh, onClose }: FormProps) {
  const [method, setMethod] = useState(h.ssl!.method!);
  return (
    <ChangeDialog title="How the certificate is proven" action="Save way" success="Saved. New records appear in a moment." needs={NEEDS} refresh={refresh} onClose={onClose} same={() => method === h.ssl!.method} sure={() => ask({ title: 'Prove it in another way?', body: 'Records or files that the customer added for the old way are not used any more. The present certificate keeps working until it ends.', action: 'Save way', safe: true })} send={() => save({ method })}>
      <Field label="Way" hint={h.ssl!.wildcard ? 'A certificate for all subdomains can only be proven with a DNS record.' : undefined}><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
    </ChangeDialog>
  );
}

function TlsDialog({ zone, hostname: h, save, refresh, onClose }: FormProps & { zone: Zone }) {
  const now = h.ssl!.settings?.min_tls_version ?? '', [version, setVersion] = useState(now);
  return (
    <ChangeDialog title="Oldest TLS version" action="Save version" success="Version saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => version === now} sure={async () => !version || TLS.indexOf(version) <= Math.max(TLS.indexOf(now), 2) || ask({ title: `Refuse everything below TLS ${version}?`, body: `Browsers and programs that only know older versions can no longer open ${h.hostname}.`, action: 'Save version' })}
      send={() => { const { min_tls_version: _, ...rest } = h.ssl!.settings ?? {}; return save({ settings: { ...rest, ...(version && { min_tls_version: version }) } }); }}>
      <Field label="Visitors need at least" hint="All current browsers know TLS 1.2 and 1.3."><select value={version} onChange={(e) => setVersion(e.target.value)}><option value="">As the domain {zone.name} says</option>{TLS.map((v) => <option key={v} value={v}>TLS {v}</option>)}</select></Field>
    </ChangeDialog>
  );
}

function CiphersDialog({ hostname: h, save, refresh, onClose }: FormProps) {
  const now = h.ssl!.settings?.ciphers ?? [], [id, setId] = useState(now.length ? (setOf(now)?.[0] ?? 'own') : '');
  return (
    <ChangeDialog title="Ciphers" action="Save ciphers" success="Ciphers saved" needs={NEEDS} refresh={refresh} onClose={onClose} same={() => id === (now.length ? (setOf(now)?.[0] ?? 'own') : '')} send={() => { const { ciphers: _, ...rest } = h.ssl!.settings ?? {}; return save({ settings: { ...rest, ...(id && { ciphers: CIPHER_SETS.find(([s]) => s === id)?.[3] ?? now }) } }); }}>
      <Field label="Allowed ciphers" hint="For TLS 1.2 and older. The ciphers of TLS 1.3 are always allowed."><select value={id} onChange={(e) => setId(e.target.value)}><option value="">As the domain says</option>{id === 'own' || (now.length > 0 && !setOf(now)) ? <option value="own">The {now.length} chosen ones</option> : null}{CIPHER_SETS.map(([s, name, about]) => <option key={s} value={s}>{name}: {about}</option>)}</select></Field>
    </ChangeDialog>
  );
}

/* ---------- The list ---------- */

/** How many hostnames are used. Those above the included number cost money. */
export function HostnameQuota({ zone }: { zone: Zone }) {
  const { data } = useApi(['hostname-quota', zone.id], () => get<{ allocated: number; used: number; hard_cap: number; exceeded: boolean }>(`/zones/${zone.id}/custom_hostnames/quota`));
  if (!data?.allocated) return null;
  const part = Math.min(1, data.used / data.allocated);
  return <section className="card st-quota"><span>Custom hostnames</span><span className="mv-track" aria-hidden><i className={part >= 1 ? 'full' : part >= 0.8 ? 'near' : undefined} style={{ width: `${part * 100}%` }} /></span><span className="muted">{num(data.used)} of {num(data.allocated)} included{data.hard_cap > data.allocated ? `, at most ${num(data.hard_cap)}` : ''}</span></section>;
}
