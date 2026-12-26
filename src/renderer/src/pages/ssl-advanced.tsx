import { ArrowUpRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { bridge, call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { cipherText, CIPHER_SETS, setOf } from '../lib/ciphers';
import { ascii } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { AUTHORITIES } from './custom-hostname';
import { useSaveSetting, useSetting } from './zone-settings';
import './zone.css';

const NEEDS = 'SSL and Certificates', TLS = ['1.0', '1.1', '1.2', '1.3'];
interface Total { enabled?: boolean; certificate_authority?: string }
interface Host { hostname: string; value: unknown; status?: string }
type Setting = 'min_tls_version' | 'ciphers' | 'http2';
type Row = { hostname: string; pending: boolean } & Partial<Record<Setting, unknown>>;

/** What the paid add-on Advanced Certificate Manager gives, besides the certificates themselves. */
export function AdvancedTls({ zone }: { zone: Zone }) {
  const quota = useApi(['pack-quota', zone.id], () => get<{ advanced?: { allocated?: number; used?: number } }>(`/zones/${zone.id}/ssl/certificate_packs/quota`)), without = quota.data?.advanced?.allocated === 0;
  return (
    <div className="stack">
      {without && <div className="note-box"><div className="grow">This page needs Advanced Certificate Manager, a paid add-on for one domain. Without it, Cloudflare refuses changes here.</div><Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/ssl-tls/edge-certificates`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button></div>}
      <Card title="For the whole domain"><TotalTls zone={zone} /><Ciphers zone={zone} /></Card>
      <Hosts zone={zone} />
    </div>
  );
}

function TotalTls({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/acm/total_tls`, key = ['total-tls', zone.id], query = useApi(key, () => get<Total | null>(path).then((t) => t ?? {})), on = query.data?.enabled === true, [choosing, setChoosing] = useState(false);
  const save = useAction((body: Total) => call({ method: 'POST', path, body }), { success: (b) => (b.enabled ? 'Total TLS turned on. New certificates take a few minutes.' : 'Total TLS turned off'), refresh: [key, ['resource', `/zones/${zone.id}/ssl/certificate_packs`]], needs: NEEDS });
  return (
    <div className="setting">
      <div className="grow">
        <h3>A certificate for every hostname (Total TLS)</h3>
        <p>The free certificate only covers names like shop.{zone.name}. This makes one for every proxied name that it does not cover, such as eu.shop.{zone.name}.{on && query.data?.certificate_authority && ` Issued by ${AUTHORITIES[query.data.certificate_authority] ?? query.data.certificate_authority}.`}</p>
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this. It needs the permission SSL and Certificates.' : query.error.message}</p>}
      </div>
      <Switch label="Total TLS" checked={save.isPending ? !!save.variables.enabled : on} disabled={!query.data || save.isPending} onChange={async (next) => { if (next) setChoosing(true); else if (await ask({ title: 'Turn off Total TLS?', body: 'Hostnames get no new certificates. Those that they have are not renewed by it any more, so visitors of deep subdomains get an error once they expire.', action: 'Turn off Total TLS' })) save.mutate({ enabled: false }); }} />
      {choosing && <AuthorityDialog send={(certificate_authority) => call({ method: 'POST', path, body: { enabled: true, certificate_authority } })} refresh={[key, ['resource', `/zones/${zone.id}/ssl/certificate_packs`]]} onClose={() => setChoosing(false)} />}
    </div>
  );
}

function AuthorityDialog({ send, refresh, onClose }: { send: (authority: string) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }) {
  const [authority, setAuthority] = useState('google');
  return (
    <ChangeDialog title="Turn on Total TLS" action="Turn on Total TLS" success="Total TLS turned on. New certificates take a few minutes." needs={NEEDS} refresh={refresh} onClose={onClose} send={() => send(authority)}>
      <p className="muted">Cloudflare orders a certificate for each proxied hostname that has none, and renews it. The names of these hostnames become public in the logs of the authority, as with every certificate.</p>
      <Field label="Issued by"><select value={authority} onChange={(e) => setAuthority(e.target.value)}>{['google', 'lets_encrypt', 'ssl_com'].map((id) => <option key={id} value={id}>{AUTHORITIES[id]}</option>)}</select></Field>
    </ChangeDialog>
  );
}

function CipherSelect({ value, now, first, onChange }: { value: string; now: string[]; first: string; onChange: (id: string) => void }) {
  return <select aria-label="Allowed ciphers" style={{ width: '100%' }} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{first}</option>{now.length > 0 && !setOf(now) && <option value="own">The {now.length} chosen ones</option>}{CIPHER_SETS.map(([id, name, about]) => <option key={id} value={id}>{name}: {about}</option>)}</select>;
}
const idOf = (list: string[]) => (list.length ? (setOf(list)?.[0] ?? 'own') : '');
const listOf = (id: string, now: string[]) => (id === 'own' ? now : (CIPHER_SETS.find(([s]) => s === id)?.[3] ?? []));

function Ciphers({ zone }: { zone: Zone }) {
  const query = useSetting(zone, 'ciphers'), now = Array.isArray(query.data?.value) ? (query.data.value as string[]) : [], save = useSaveSetting(zone, { id: 'ciphers', label: 'Ciphers' }), shown = save.isPending ? (save.variables as string[]) : now;
  const change = async (id: string) => { if (id !== idOf(now) && (await ask({ title: id ? 'Allow only these ciphers?' : 'Allow all ciphers again?', body: `${id ? 'Browsers and programs that know none of them can no longer open the site over TLS 1.2 and older.' : 'Old and weaker ciphers are allowed again.'} Cloudflare puts all certificates of the domain in place again.`, action: 'Save ciphers', safe: !id }))) save.mutate(listOf(id, now)); };
  return (
    <div className="setting">
      <div className="grow"><h3>Ciphers</h3><p>What visitors with TLS 1.2 and older can use. The ciphers of TLS 1.3 are always allowed.</p>{query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.message}</p>}</div>
      <div style={{ flex: 'none', width: 240 }}>{query.data ? <CipherSelect value={idOf(shown)} now={now} first="All that Cloudflare knows" onChange={change} /> : null}</div>
    </div>
  );
}

/* ---------- Single hosts ---------- */

const base = (zone: Zone, setting: Setting) => `/zones/${zone.id}/hostnames/settings/${setting}`;
const SETTINGS: Setting[] = ['min_tls_version', 'http2', 'ciphers'];
const useHosts = (zone: Zone) => useApi(['host-tls', zone.id], async () => {
  const lists = await Promise.all(SETTINGS.map((s) => getAll<Host>(base(zone, s), {}, 100))), rows = new Map<string, Row>();
  lists.forEach((list, i) => list.forEach((h) => { const old = rows.get(h.hostname) ?? { hostname: h.hostname, pending: false }; rows.set(h.hostname, { ...old, [SETTINGS[i]]: h.value, pending: old.pending || /pending/.test(h.status ?? '') }); }));
  return [...rows.values()].sort((a, b) => a.hostname.localeCompare(b.hostname));
});

function Hosts({ zone }: { zone: Zone }) {
  const query = useHosts(zone), [open, setOpen] = useState<{ row?: Row }>(), refresh = [['host-tls', zone.id]];
  const remove = useAction((row: Row) => Promise.all(SETTINGS.filter((s) => row[s] !== undefined).map((s) => call({ method: 'DELETE', path: `${base(zone, s)}/${enc(row.hostname)}` }))), { success: 'The domain decides again', refresh, needs: NEEDS });
  const add = <Button kind="primary" onClick={() => setOpen({})}><Plus size={15} /> Add hostname</Button>;
  return (
    <Card title={<><h2>For single hostnames</h2>{!!query.data?.length && <span className="count">{query.data.length}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} needs={NEEDS}>
        {(rows) => !rows.length ? <Empty title="All hostnames are the same" action={add}>One hostname can have another oldest TLS version, other ciphers, or no HTTP/2, for example for old devices that call an API.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Hostname</th><th>Oldest TLS version</th><th>HTTP/2</th><th>Ciphers</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.hostname}><td><div className="cell">{r.hostname}</div>{r.pending && <Badge status="pending" label="On its way" />}</td><td>{r.min_tls_version ? `TLS ${r.min_tls_version}` : <span className="faint">As the domain</span>}</td><td>{r.http2 ? (r.http2 === 'on' ? 'On' : 'Off') : <span className="faint">As the domain</span>}</td><td>{r.ciphers ? cipherText(r.ciphers) : <span className="faint">As the domain</span>}</td>
                <td className="end"><IconButton label={`Edit ${r.hostname}`} onClick={() => setOpen({ row: r })}><Pencil size={15} /></IconButton><IconButton danger label={`Remove the settings of ${r.hostname}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Remove the settings of ${r.hostname}?`, body: 'The settings of the domain count for it again. If they are stricter, old devices may no longer connect.', action: 'Remove settings' })) remove.mutate(r); }}><Trash2 size={15} /></IconButton></td></tr>)}</tbody>
            </table>
          </div>
        )}
      </Async>
      {open && <HostDialog zone={zone} row={open.row} taken={(query.data ?? []).map((r) => r.hostname)} refresh={refresh} onClose={() => setOpen(undefined)} />}
    </Card>
  );
}

function HostDialog({ zone, row, taken, refresh, onClose }: { zone: Zone; row?: Row; taken: string[]; refresh: unknown[][]; onClose: () => void }) {
  const now = Array.isArray(row?.ciphers) ? (row.ciphers as string[]) : [], start = { host: row?.hostname ?? '', min: (row?.min_tls_version as string) ?? '', http2: (row?.http2 as string) ?? '', ciphers: idOf(now) }, [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c })), host = ascii(f.host), own = ascii(zone.name);
  const problem = () => (!(host === own || host.endsWith(`.${own}`)) || !/^[\w.-]+$/.test(host) ? `Enter a hostname of this domain, such as api.${own}.` : !row && taken.includes(host) ? `${host} is in the list already. Edit it there.` : !f.min && !f.http2 && !f.ciphers ? 'Choose at least one setting, or remove the hostname from the list.' : null);
  const send = async () => {
    const wanted: [Setting, unknown, unknown][] = [['min_tls_version', f.min || undefined, row?.min_tls_version], ['http2', f.http2 || undefined, row?.http2], ['ciphers', f.ciphers ? listOf(f.ciphers, now) : undefined, row?.ciphers]];
    // One after the other: Cloudflare refuses a second change of the same hostname while the first is being saved.
    for (const [s, next, old] of wanted) if (JSON.stringify(next) !== JSON.stringify(old)) await call(next === undefined ? { method: 'DELETE', path: `${base(zone, s)}/${enc(host)}` } : { method: 'PUT', path: `${base(zone, s)}/${enc(host)}`, body: { value: next } });
  };
  return (
    <ChangeDialog title={row ? `Edit ${row.hostname}` : 'Add hostname'} action="Save hostname" success="Hostname saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} same={() => !!row && JSON.stringify(f) === JSON.stringify(start)} send={send}
      sure={async () => (TLS.indexOf(f.min) <= Math.max(2, TLS.indexOf(start.min)) && f.ciphers === start.ciphers) || ask({ title: `Change who can connect to ${host}?`, body: 'Browsers and programs that do not know what you chose can no longer open this hostname.', action: 'Save hostname' })}>
      {!row && <Field label="Hostname" hint="A certificate has to name it. With one for *., the settings count for all names that it covers."><input className="mono" value={f.host} spellCheck={false} placeholder={`api.${zone.name}`} onChange={(e) => set({ host: e.target.value })} /></Field>}
      <Field label="Oldest TLS version"><select value={f.min} onChange={(e) => set({ min: e.target.value })}><option value="">As the domain</option>{TLS.map((v) => <option key={v} value={v}>TLS {v}</option>)}</select></Field>
      <Field label="HTTP/2"><select value={f.http2} onChange={(e) => set({ http2: e.target.value })}><option value="">As the domain</option><option value="on">On</option><option value="off">Off</option></select></Field>
      <div className="field"><span>Ciphers</span><CipherSelect value={f.ciphers} now={now} first="As the domain" onChange={(ciphers) => set({ ciphers })} /></div>
    </ChangeDialog>
  );
}
