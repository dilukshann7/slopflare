import { ChartNoAxesColumn, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import { leave } from '../lib/leave';
import { course, pct, pointNames, rangeOf, share } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { addressesOf, answers, ENDPOINTS, endpointsOf, isShared, networksOf, officeProblem, placeBody, type Endpoint, type Place } from '../lib/zt-gateway';
import { loadPlace, wasBlocked } from '../lib/zt-figures';
import { isAddress } from '../lib/zt-policy';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Field, Page, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Notes, SwitchLine } from './access-parts';
import { RANGES } from './access-figures';
import { ChangeDialog } from './compute-forms';
import type { ItemProps } from './registry';
import { Gone, Line, NEEDS, PLACES } from './zt-gateway-parts';

/** The location as it was seen, to be sure that nobody else changed it meanwhile. */
const plain = (l: Place) => JSON.stringify(placeBody(l, {}));
/** PUT replaces a location, so it is read again right before. `seen` is what the change was made from: the one on the page may be newer by now. */
function useSavePlace(success: string, options: { inline?: boolean } = {}) {
  const account = useAccount(), { key, reload } = useResource(PLACES);
  return useAction(async ({ change, seen }: { change: Row; seen: Place }) => {
    // From the list, as the page has it: the answer for a single one can have another shape.
    const now = (await reload()).rows.find((r) => r.id === seen.id) as Place | undefined;
    if (!now) throw new Error('This location no longer exists. It may have been deleted elsewhere.');
    if (plain(now) !== plain(seen)) throw new Error(`This location was changed elsewhere after you opened it, so nothing was saved. ${options.inline ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    await call({ method: 'PUT', path: `/accounts/${account.id}/gateway/locations/${enc(seen.id)}`, body: placeBody(now, change) });
  }, { success, refresh: [key], needs: NEEDS, ...options });
}

/** One DNS location: what to enter in a router, and who may use it. */
export function LocationPage({ id }: ItemProps) {
  const account = useAccount(), { key, query } = useResource(PLACES), l = query.data?.rows.find((r) => r.id === id) as Place | undefined, back = { label: 'DNS locations', onClick: () => go('gateway', 'locations') }, [editing, setEditing] = useState(false);
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/gateway/locations/${enc(id)}` }), { success: 'Location deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['gateway', 'locations', id], 'gateway', 'locations') });
  if (!l) return <Page title={query.data ? 'DNS location' : '\u00a0'} back={back}><Async query={query} bare needs={NEEDS}>{() => <Gone what="location" to={['gateway', 'locations']} />}</Async></Page>;
  const nets = networksOf(l.networks);
  return (
    <Page title={l.name} back={back} sub={l.client_default ? 'The default for devices with the Cloudflare client' : nets.length ? `Known by ${nets.slice(0, 2).join(' and ')}${nets.length > 2 ? ` and ${nets.length - 2} more` : ''}` : 'Known by its own addresses'} actions={<><Button busy={remove.isPending} disabled={l.client_default} title={l.client_default ? 'Make another location the default first' : undefined} onClick={async () => { if (await ask({ title: `Delete ${l.name}?`, body: 'Routers and browsers that use its addresses can no longer look up any domain, so no website opens there until they get other DNS servers.', action: 'Delete location', typeToConfirm: l.name.length <= 40 ? l.name : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete</Button><Button kind="primary" onClick={() => setEditing(true)}><Pencil size={14} /> Edit location</Button></>}>
      <Addresses place={l} />
      <Traffic place={l} />
      <More place={l} />
      {editing && <EditPlace place={l} onClose={() => setEditing(false)} />}
    </Page>
  );
}

function Addresses({ place: l }: { place: Place }) {
  const all = addressesOf(l), save = useSavePlace('Changes saved'), [narrow, setNarrow] = useState<Endpoint | null>(null), nets = networksOf(l.networks);
  const turn = async (e: Endpoint, label: string, on: boolean) => {
    const next = endpointsOf(l), last = !on && ENDPOINTS.filter(([k]) => k !== e).every(([k]) => !answers(l, k));
    if (!on && !(await ask({ title: `Turn off ${label} for ${l.name}?`, typeToConfirm: last ? 'off' : undefined, body: `Routers, browsers and devices that use ${all[e].length > 1 ? 'these addresses' : 'this address'} get no more answers, so no website opens there.${last ? ' This is the last way that is on, so the whole location stops working.' : ''}`, action: 'Turn off' }))) return;
    (next[e] as Row) = { ...next[e], enabled: on };
    save.mutate({ change: { endpoints: next }, seen: l });
  };
  return (
    <Card title="Enter this in your router, browser or phone">
      {ENDPOINTS.map(([e, label, about]) => {
        const on = answers(l, e), only = e === 'ipv4' ? [] : networksOf(l.endpoints?.[e]?.networks);
        return (
          <div key={e} className="zg-address" data-off={!on || undefined}>
            <div><h3>{label}</h3></div>
            <div>
              <div className="zg-values">{all[e].length ? all[e].map((a) => <span key={a}><span className="mono">{a}</span><CopyButton text={a} label={`Copy ${label}: ${a}`} /></span>) : <span className="muted">Cloudflare did not say an address.</span>}</div>
              <p>{about}{e === 'ipv4' && nets.length ? ` For this location, that is ${nets.join(', ')}.` : ''}{e === 'doh' && l.endpoints?.doh?.require_token ? ' Only people who are signed in get an answer.' : ''}{only.length ? ` Only ${only.join(', ')} may use it.` : ''} {e !== 'ipv4' && on && <button type="button" className="link small" onClick={() => setNarrow(e)}>Who may use it</button>}</p>
              {e === 'ipv4' && on && !nets.length && isShared(l) && <Notes list={[{ level: 'warn', text: 'These addresses do not work for this location yet. All customers share them, so Gateway has to know the public address of your office. Enter it under “Edit location”.' }]} />}
            </div>
            <Switch label={`${label} is on`} checked={on} disabled={save.isPending} onChange={(next) => turn(e, label, next)} />
          </div>
        );
      })}
      {narrow && narrow !== 'ipv4' && <NarrowDialog place={l} endpoint={narrow} onClose={() => setNarrow(null)} />}
    </Card>
  );
}

const rowsOf = (text: string) => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
function NarrowDialog({ place, endpoint: e, onClose }: { place: Place; endpoint: 'doh' | 'dot' | 'ipv6'; onClose: () => void }) {
  const [l] = useState(place), save = useSavePlace('', { inline: true }), { key } = useResource(PLACES), start = networksOf(l.endpoints?.[e]?.networks).join('\n'), [text, setText] = useState(start), [token, setToken] = useState(!!l.endpoints?.doh?.require_token), label = ENDPOINTS.find(([k]) => k === e)![1];
  const send = () => { const next = endpointsOf(l); (next[e] as Row) = { ...next[e], networks: rowsOf(text).map((network) => ({ network })), ...(e === 'doh' ? { require_token: token } : {}) }; return save.mutateAsync({ change: { endpoints: next }, seen: l }); };
  return (
    <ChangeDialog title={`Who may use ${label}`} action="Save" success="Changes saved" refresh={[key]} needs={NEEDS} onClose={onClose} same={() => rowsOf(text).join('\n') === start && token === !!l.endpoints?.doh?.require_token} send={send}
      problem={() => { const odd = rowsOf(text).find((n) => !isAddress(n) || (e === 'ipv6' && !n.includes(':'))); return odd ? `${odd} is not ${e === 'ipv6' ? 'an IPv6' : 'an IP'} address or range.` : null; }}
      sure={() => (rowsOf(text).length || token ? ask({ title: 'Let only these use it?', body: 'Everybody else gets no answer any more, so no website opens for them.', action: 'Save' }) : Promise.resolve(true))}>
      <Field label="Only these IP addresses (optional)" hint="One per line. Empty means that everybody who knows the address can use it."><textarea rows={3} value={text} placeholder={e === 'ipv6' ? '2001:db8::/48' : '203.0.113.0/24'} spellCheck={false} onChange={(x) => setText(x.target.value)} /></Field>
      {e === 'doh' && <SwitchLine title="Only people who are signed in" about="Each request needs the token of a person. Most browsers and routers cannot send one." checked={token} onChange={setToken} />}
    </ChangeDialog>
  );
}

function Traffic({ place: l }: { place: Place }) {
  const account = useAccount(), [chosen, setRange] = useRange('gateway', '7d'), at = RANGES.includes(chosen) ? chosen : '7d', query = useApi(['gateway-place', account.id, l.id, at], () => loadPlace(account.id, rangeOf(at), l.id), { keep: true });
  return (
    <Figures query={query} what="how many lookups came from here">
      {({ range, slots }) => {
        const sum = (list: typeof slots) => list.reduce((n, g) => n + g.count, 0), bad = slots.filter((g) => wasBlocked(g.dimensions)), good = slots.filter((g) => !wasBlocked(g.dimensions)), line = (list: typeof slots) => course(range, list, (g) => g.dimensions.slot, (g) => g.count, 'sum');
        return <Trends><Trend wide title="DNS lookups from here" icon={ChartNoAxesColumn} value={num(sum(slots))} note={sum(slots) ? `${num(sum(bad))} blocked, ${pct(share(sum(bad), sum(slots)))}` : 'Nothing arrived in this period'} bars points={pointNames(range)} lines={[{ name: 'Allowed', values: line(good) }, { name: 'Blocked', values: line(bad), color: 'var(--bad)' }]} actions={<RangePicker value={at} onChange={setRange} options={RANGES} />} /></Trends>;
      }}
    </Figures>
  );
}

function More({ place: l }: { place: Place }) {
  const save = useSavePlace('Changes saved'), limit = l.max_ttl?.mode === 'override' ? `Answers count for at most ${num((l.max_ttl.ttl_secs ?? 0) / 60)} minutes here.` : l.max_ttl?.mode === 'disabled' ? 'Answers count as long as each domain says, whatever the settings of Gateway say.' : 'As the settings of Gateway say.';
  return (
    <Card title="More">
      <Line title={<>Default location {l.client_default && <Badge status="active" label="Yes" />}</>} control={!l.client_default && <Button busy={save.isPending} onClick={async () => { if (await ask({ title: `Make ${l.name} the default?`, body: 'Lookups of devices with the Cloudflare client then count for this location. Policies that name a location can change what they do.', action: 'Make default', safe: true })) save.mutate({ change: { client_default: true }, seen: l }); }}>Make default</Button>}>Lookups of devices with the Cloudflare client belong to the default location.</Line>
      <Line title="Pass on a part of the address" control={<Switch label="Pass on a part of the address" checked={!!l.ecs_support} disabled={save.isPending} onChange={(on) => save.mutate({ change: { ecs_support: on }, seen: l })} />}>Websites then choose a server near your people. The DNS servers of the websites see the first three parts of the IP address.</Line>
      <Line title="IPv6 addresses for servers with IPv4 only (DNS64)" control={<Switch label="IPv6 addresses for servers with IPv4 only" checked={!!l.dns64_enabled} disabled={save.isPending} onChange={async (on) => { if (!on || (await ask({ title: 'Turn on DNS64?', body: 'This is only for networks that have no IPv4 and translate with NAT64. In all others, many websites stop opening.', action: 'Turn on' }))) save.mutate({ change: { dns64_enabled: on }, seen: l }); }} />}>Only for networks without IPv4 that have a NAT64 gateway.</Line>
      <Line title="How long answers count">{limit}</Line>
    </Card>
  );
}

function EditPlace({ place, onClose }: { place: Place; onClose: () => void }) {
  const [l] = useState(place), save = useSavePlace('', { inline: true }), { key } = useResource(PLACES), start = networksOf(l.networks).join('\n'), [name, setName] = useState(l.name), [text, setText] = useState(start), [ttl, setTtl] = useState(l.max_ttl?.mode === 'override' ? String(l.max_ttl.ttl_secs) : (l.max_ttl?.mode ?? 'inherit')), [first] = useState(ttl);
  const TTLS: [string, string][] = [['inherit', 'As the settings of Gateway say'], ['disabled', 'As long as each domain says'], ...[['60', '1 minute'], ['300', '5 minutes'], ['900', '15 minutes'], ['3600', '1 hour'], ['14400', '4 hours'], ['36000', '10 hours']] as [string, string][]], gone = networksOf(l.networks).filter((n) => !rowsOf(text).includes(n));
  return (
    <ChangeDialog title={`Edit ${l.name}`} action="Save" success="Location saved" refresh={[key]} needs={NEEDS} onClose={onClose} same={() => name.trim() === l.name && rowsOf(text).join('\n') === start && ttl === first}
      problem={() => (!name.trim() ? 'Enter a name.' : rowsOf(text).map(officeProblem).find(Boolean) ?? null)}
      sure={() => (gone.length ? ask({ title: `Take out ${gone.length === 1 ? gone[0] : `${gone.length} addresses`}?`, body: 'Lookups from there no longer belong to this location, so its policies do not count for them any more.', action: 'Save' }) : Promise.resolve(true))}
      send={() => save.mutateAsync({ seen: l, change: { name: name.trim(), networks: rowsOf(text).map((network) => ({ network })), ...(ttl === first ? {} : { max_ttl: /^\d/.test(ttl) ? { mode: 'override', ttl_secs: Number(ttl) } : { mode: ttl } }) } })}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Public addresses of this place (optional)" hint="One IPv4 address or range per line. Gateway knows by them that a lookup over IPv4 is yours. If your address changes from time to time, use one of the other ways."><textarea rows={3} value={text} placeholder="203.0.113.7" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="How long answers count at most"><select value={ttl} onChange={(e) => setTtl(e.target.value)}>{(TTLS.some(([id]) => id === first) ? TTLS : [...TTLS, [first, `${num(Number(first) / 60)} minutes`] as [string, string]]).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
    </ChangeDialog>
  );
}
