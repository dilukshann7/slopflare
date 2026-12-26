import { Pencil, PlugZap, Power } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, useAction } from '../lib/api';
import { span } from '../lib/device-profile';
import { dateTime } from '../lib/format';
import type { Row } from '../lib/resource';
import { ask, Async, Button, Card, Field, Switch } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { deviceSettingsKey, Line, NEEDS, STOP, stoppedKey, useDeviceSettings, useStopped } from './zt-gateway-parts';

/** What counts for the clients on all devices, whatever profile they have. */
export function DeviceSettings() {
  const query = useDeviceSettings(), stopped = !!useStopped().data?.disconnect;
  // Nothing else matters while everything is off.
  return <div className="stack">{stopped && <Emergency />}<Async query={query} rows={6} needs={NEEDS}>{(s) => <Settings settings={s} />}</Async>{!stopped && <Emergency />}</div>;
}

function useSave(seen: Row, dialog = false) {
  const account = useAccount(), path = `/accounts/${account.id}/devices/settings`;
  return async (change: Row) => {
    const now = (await get<Row | null>(path)) ?? {};
    if (Object.keys(change).some((k) => (now[k] ?? null) !== (seen[k] ?? null))) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${dialog ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    await call({ method: 'PATCH', path, body: change });
    const after = (await get<Row | null>(path)) ?? {};
    if (Object.entries(change).some(([k, v]) => !(!v && !after[k]) && after[k] !== v)) throw new Error('Cloudflare did not save this as you chose. Look at it in Cloudflare.');
  };
}

function Settings({ settings: s }: { settings: Row }) {
  const account = useAccount(), send = useSave(s), save = useAction((change: Row) => send(change), { success: 'Changes saved', refresh: [deviceSettingsKey(account.id)], needs: NEEDS }), [codes, setCodes] = useState(false), tcp = !!s.gateway_proxy_enabled, udp = !!s.gateway_udp_proxy_enabled;
  return (
    <div className="stack">
      <Card title="What Gateway sees of your devices">
        <Line title="Web and other traffic (TCP)" control={<Switch label="Web and other traffic (TCP)" checked={tcp} disabled={save.isPending} onChange={async (on) => { if (await ask(on ? { title: 'Send the traffic of all devices through Gateway?', body: 'Your web and network policies count for every device at once. Look through them first: a policy that blocks too much stops people at once.', action: 'Turn on' } : { title: 'Stop looking at the traffic of devices?', body: `No web or network policy, no virus scan and no log counts for your devices any more${udp ? ', and the same is true for UDP' : ''}. DNS policies stay.`, action: 'Turn off', typeToConfirm: 'turn off' })) save.mutate({ gateway_proxy_enabled: on, ...(!on && udp ? { gateway_udp_proxy_enabled: false } : {}) }); }} />}>{tcp ? 'Web and network policies count for your devices.' : 'Off. Only DNS policies count for your devices.'}</Line>
        <Line title="HTTP/3, calls and other UDP traffic" control={<Switch label="HTTP/3, calls and other UDP traffic" checked={udp} disabled={save.isPending || (!tcp && !udp)} onChange={async (on) => { if (await ask(on ? { title: 'Send UDP through Gateway as well?', body: 'Network policies then also count for calls, HTTP/3 and DNS servers inside your network.', action: 'Turn on', safe: true } : { title: 'Stop looking at UDP?', body: 'Policies no longer count for UDP. Private DNS servers behind a tunnel can no longer be asked. Browsers use HTTP/3 past your web policies.', action: 'Turn off' })) save.mutate({ gateway_udp_proxy_enabled: on }); }} />}>{udp ? 'Policies count for UDP too.' : tcp ? 'Off. Browsers can use HTTP/3 past your web policies.' : 'Needs the switch above.'}</Line>
      </Card>
      <Card title="On every device">
        <Line title="Put the certificate of Gateway on devices" control={<Switch label="Put the certificate of Gateway on devices" checked={!!s.root_certificate_installation_enabled} disabled={save.isPending} onChange={async (on) => { if (on || (await ask({ title: 'Stop putting the certificate on devices?', body: 'New devices do not get it any more. If Gateway inspects HTTPS, they show a warning on almost every website.', action: 'Turn off' }))) save.mutate({ root_certificate_installation_enabled: on }); }} />}>The client installs it by itself. Without it, devices show a warning on almost every website as soon as Gateway inspects HTTPS.</Line>
        <Line title="An address of its own for each device" control={<Switch label="An address of its own for each device" checked={!!s.use_zt_virtual_ip} disabled={save.isPending} onChange={async (on) => { if (await ask({ title: on ? 'Give each device its own address?' : 'Use the same address on all devices?', body: `${on ? 'Mesh and connections between devices need this.' : 'Mesh and connections between devices stop working.'} The clients connect again, so people lose their connection for a moment.`, action: on ? 'Turn on' : 'Turn off', safe: on })) save.mutate({ use_zt_virtual_ip: on }); }} />}>For WireGuard. Devices with MASQUE always have one.</Line>
        <Line title="Codes to turn the client off" control={<Button aria-label="Change: codes to turn the client off" onClick={() => setCodes(true)}><Pencil size={14} /> Change</Button>}>{s.disable_for_time ? `Allowed. A code turns a locked client off for up to ${span(s.disable_for_time)}. You find it on the page of a device.` : 'Not allowed. A locked client can then not be turned off, also not where it cannot connect.'}</Line>
      </Card>
      {s.external_emergency_signal_enabled && <p className="small muted">Devices also ask <span className="mono">{s.external_emergency_signal_url}</span> every {s.external_emergency_signal_interval || 'few minutes'} whether they shall disconnect. This is changed in Cloudflare.</p>}
      {codes && <CodesDialog settings={s} onClose={() => setCodes(false)} />}
    </div>
  );
}

const TIMES = [3600, 10_800, 21_600, 43_200, 86_400];
function CodesDialog({ settings, onClose }: { settings: Row; onClose: () => void }) {
  const account = useAccount(), [s] = useState(settings), send = useSave(s, true), start = String(s.disable_for_time ?? 0), [value, setValue] = useState(start), options: [string, string][] = [['0', 'No codes'], ...TIMES.map((t): [string, string] => [String(t), span(t)])];
  return <ChangeDialog title="Codes to turn the client off" action="Save" success="Changes saved" refresh={[deviceSettingsKey(account.id)]} needs={NEEDS} onClose={onClose} same={() => value === start} send={() => send({ disable_for_time: Number(value) })}><Field label="A code counts for" hint="Counted from the hour in which you look it up. Only needed if a profile locks the client."><select value={value} onChange={(e) => setValue(e.target.value)}>{(options.some(([v]) => v === start) ? options : [...options, [start, span(Number(start))] as [string, string]]).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></Field></ChangeDialog>;
}

/** Turns every client off at once, for example if a policy has cut off the whole company. */
function Emergency() {
  const query = useStopped(), stopped = !!query.data?.disconnect, [open, setOpen] = useState(false);
  if (query.isLoading || query.error) return null;
  return (
    <section className="card">
      <div className="setting">
        <div className="grow"><h3>{stopped ? 'All devices are disconnected' : 'Emergency switch'}</h3><p>{stopped ? `Since ${dateTime(query.data?.timestamp)}. The client is off on every computer. No policy counts there, and private networks are out of reach.` : 'Disconnects the client on every computer at once, for example if a policy has cut off the whole company.'}</p></div>
        <Button kind={stopped ? 'primary' : 'danger'} onClick={() => setOpen(true)}>{stopped ? <><PlugZap size={14} /> Connect all again</> : <><Power size={14} /> Disconnect all</>}</Button>
      </div>
      {open && <EmergencyDialog stop={!stopped} onClose={() => setOpen(false)} />}
    </section>
  );
}

function EmergencyDialog({ stop, onClose }: { stop: boolean; onClose: () => void }) {
  const account = useAccount(), [reason, setReason] = useState('');
  return (
    <ChangeDialog title={stop ? 'Disconnect all devices' : 'Connect all devices again'} action={stop ? 'Disconnect all' : 'Connect all'} success={stop ? 'All clients disconnect now' : 'All clients connect again'} refresh={[stoppedKey(account.id)]} needs={STOP} onClose={onClose} problem={() => (reason.trim() ? null : 'Write why. It stands in the audit log.')}
      sure={() => ask(stop ? { title: 'Disconnect every device of your company?', body: <div className="stack tight"><p>All computers with Windows, macOS and Linux lose their connection to Cloudflare, and so do your Mesh nodes.</p><p>Until you connect them again, no policy, virus scan or log counts there, and nobody reaches private networks behind your tunnels.</p></div>, action: 'Disconnect all', typeToConfirm: 'disconnect all' } : { title: 'Connect all devices again?', body: 'Every client connects by itself, and all policies count again.', action: 'Connect all', safe: true })}
      send={() => call({ method: 'POST', path: `/accounts/${account.id}/devices/resilience/disconnect`, body: { disconnect: stop, justification: reason.trim() } })}>
      <p className="muted">{stop ? 'For an emergency only. Phones are not disconnected.' : 'Do this as soon as the reason for the switch is gone.'}</p>
      <Field label="Reason"><input value={reason} placeholder={stop ? 'A policy blocks the login of all people' : 'The policy is corrected'} onChange={(e) => setReason(e.target.value)} /></Field>
    </ChangeDialog>
  );
}
