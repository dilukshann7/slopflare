import { ExternalLink, Info, Pencil, Settings2, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ZONE } from '../data/resources';
import { useAccount, useAccounts } from '../lib/account';
import { bridge, call, CfError, copy, get, useAction, useApi } from '../lib/api';
import { dash, dateTime } from '../lib/format';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, Page, Switch, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { Zaraz } from './zaraz';
import { Analytics } from './zone-analytics';
import { ApiShield } from './api-shield';
import { DnsTab } from './zone-dns-parts';
import { EmailTab } from './email-domain';
import { BlockedContent, useRegionNames } from './hostname-parts';
import { LogsTab } from './logpush';
import { Parts } from './zone-parts';
import { Rules } from './zone-rules';
import { Security } from './zone-security';
import { Caching, DEVELOPMENT, SettingRow, useSetting } from './zone-settings';
import { SpeedTab } from './zone-speed';
import { Ssl } from './zone-ssl';
import './zone.css';

const TABS: [string, string][] = [
  ['analytics', 'Traffic'],
  ['dns', 'DNS'],
  ['ssl', 'SSL/TLS'],
  ['security', 'Security'],
  ['api-shield', 'API Shield'],
  ['rules', 'Rules'],
  ['caching', 'Caching'],
  ['speed', 'Speed and network'],
  ['email', 'Email'],
  ['balancing', 'Load balancing'],
  ['hostnames', 'Custom hostnames'],
  ['zaraz', 'Zaraz'],
  ['logs', 'Logs'],
];

/** What GET /zones/{id} returns beyond the list's fields that the app uses everywhere. */
interface ZoneDetails extends Zone {
  activated_on?: string | null;
  verification_key?: string;
}

export function ZonePage({ zoneId, tab: place, sub }: { zoneId: string; tab?: string; sub?: string }) {
  const tab = place ?? 'analytics';
  const zone = useApi(['zone', zoneId], () => get<ZoneDetails>(`/zones/${zoneId}`));
  const [settings, setSettings] = useState(false);
  const open = (part: string) => go('zones', zoneId, tab, part);
  const name = zone.data?.name;
  const back = { label: 'Domains', onClick: () => go('zones') };

  // "Back" can lead to a domain of the account that was chosen before. Its page must not load lists of another account.
  const account = useAccount();
  const { accounts, choose } = useAccounts();
  const owner = zone.data?.account;
  const elsewhere = !!owner && owner.id !== account.id;
  const known = elsewhere && accounts.some((a) => a.id === owner.id);
  useEffect(() => {
    if (!known) return;
    choose(owner!.id);
    toast.ok(`Changed to the account ${owner!.name}`);
  }, [known]);
  if (elsewhere) return <Page title={name} back={back}>{!known && <Card><Empty title="This domain belongs to another account">{name} is in the account {owner.name}, which your API token does not list.</Empty></Card>}</Page>;
  return (
    <Page
      title={name ?? '\u00a0'}
      back={back}
      sub={zone.data && <State zone={zone.data} />}
      part={place && [TABS.find(([id]) => id === tab)?.[1], /^[a-z-]+$/.test(sub ?? '') && sub!.replaceAll('-', ' ')].filter(Boolean).join(', ')}
      actions={zone.data && (
        <>
          <Button onClick={() => bridge.openExternal(`https://${name}`)}><ExternalLink size={14} /> Visit site</Button>
          <Button onClick={() => setSettings(true)}><Settings2 size={14} /> Domain settings</Button>
        </>
      )}
    >
      <Async query={zone} bare needs="Zone Read">
        {(data) => (
          <div className="stack">
            {data.status !== 'active' && <Activation zone={data} />}
            <Tabs tabs={TABS} value={tab} onChange={(t) => go('zones', zoneId, t)} />
            {tab === 'dns' ? <DnsTab zone={data} part={sub} onPart={open} />
              : tab === 'ssl' ? <Ssl zone={data} part={sub} onPart={open} />
              : tab === 'security' ? <Security zone={data} part={sub} onPart={open} />
              : tab === 'api-shield' ? <ApiShield zone={data} part={sub} onPart={open} />
              : tab === 'rules' ? <Rules zone={data} part={sub} onPart={open} />
              : tab === 'caching' ? <Caching zone={data} />
              : tab === 'speed' ? <SpeedTab zone={data} part={sub} onPart={open} />
              : tab === 'email' ? <EmailTab zone={data} part={sub} onPart={open} />
              : tab === 'balancing' ? <Parts zone={data} list={ZONE.balancing} part={sub} onPart={open} />
              : tab === 'hostnames' ? <Hostnames zone={data} part={sub} onPart={open} />
              : tab === 'zaraz' ? <Zaraz zone={data} part={sub} onPart={open} />
              : tab === 'logs' ? <LogsTab zone={data} part={sub} onPart={open} />
              : <Analytics zone={data} />}
            {settings && <DomainSettings zone={data} onClose={() => setSettings(false)} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

const dashboard = (zone: Zone) => `https://dash.cloudflare.com/${zone.account.id}/${zone.name}`;
const STATES: Record<string, string> = { active: 'Active', pending: 'Waiting for nameservers', initializing: 'Setup not finished', moved: 'Moved away' };

/** Status, plan, and the switches that change what every visitor gets while they are on. */
function State({ zone }: { zone: Zone }) {
  const attack = useSetting(zone, 'security_level').data?.value === 'under_attack';
  const development = useSetting(zone, 'development_mode').data?.value === 'on';
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <Badge status={zone.status === 'active' && zone.paused ? 'paused' : zone.status} label={zone.paused && zone.status === 'active' ? 'Paused' : STATES[zone.status]} />
      {attack && <Badge status="critical" label="Under attack mode" />}
      {development && <Badge status="pending" label="Development mode" />}
      <span>{zone.plan.name.replace(/ Website$/, ' plan')}</span>
    </div>
  );
}

function Activation({ zone }: { zone: ZoneDetails }) {
  const check = useAction(() => call({ method: 'PUT', path: `/zones/${zone.id}/activation_check` }), {
    success: 'Cloudflare will check the domain shortly',
    refresh: [['zone', zone.id]], needs: 'Zone' });
  if (zone.status === 'initializing') {
    return (
      <div className="note-box activation">
        <Info size={16} />
        <div className="grow"><strong>The setup of this domain is not finished</strong><p>Choose a plan for it in the Cloudflare dashboard. Until then, Cloudflare does not answer for the domain.</p></div>
        <Button onClick={() => bridge.openExternal(dashboard(zone))}><ExternalLink size={14} /> Open dashboard</Button>
      </div>
    );
  }
  const partial = zone.type === 'partial';
  const wanted = partial ? [`cloudflare-verify.${zone.name}`, zone.verification_key ?? ''].filter(Boolean) : (zone.name_servers ?? []);
  return (
    <div className="note-box activation">
      <Info size={16} />
      <div className="grow stack tight">
        <div>
          <strong>{zone.status === 'moved' ? 'This domain uses other nameservers' : 'This domain is not active yet'}</strong>
          <p>{partial ? 'At your DNS provider, add a TXT record with this name and value.' : zone.status === 'moved' ? 'To keep it on Cloudflare, enter these nameservers at your registrar. Cloudflare deletes domains that stay away for seven days.' : 'First check that DNS lists all your records. Then replace the nameservers at your registrar with these. The change can take up to a day.'}</p>
        </div>
        <div className="row wrap">
          {wanted.map((ns) => <span key={ns} className="copy-pill"><span className="mono break">{ns}</span><CopyButton text={ns} label={`Copy ${ns}`} /></span>)}
        </div>
      </div>
      <Button busy={check.isPending} onClick={() => check.mutate()}>Check now</Button>
    </div>
  );
}

/* ---------- Domain settings ---------- */

/** Cloudflare's own default. Only an old setup can have another level. */
const DEFAULT_LEVEL = 'medium';
const levelKey = (zone: Zone) => `security-level:${zone.id}`;

function AttackMode({ zone }: { zone: Zone }) {
  const query = useSetting(zone, 'security_level');
  const level = query.data?.value;
  const save = useAction((value: string) => call({ method: 'PATCH', path: `/zones/${zone.id}/settings/security_level`, body: { value } }), {
    success: (value) => (value === 'under_attack' ? 'Under attack mode turned on' : 'Under attack mode turned off'),
    refresh: [['setting', zone.id, 'security_level']], needs: 'Zone Settings' });
  const on = (save.isPending ? save.variables : level) === 'under_attack';
  const change = async (next: boolean) => {
    if (!next) return save.mutate(localStorage.getItem(levelKey(zone)) ?? DEFAULT_LEVEL);
    if (!(await ask({ title: `Turn on under attack mode for ${zone.name}?`, body: 'Every visitor sees a check before your site opens. Apps and services that use your site without a browser, such as an API, stop working.', action: 'Turn on under attack mode' }))) return;
    // Cloudflare does not remember the earlier level.
    if (typeof level === 'string') localStorage.setItem(levelKey(zone), level);
    save.mutate('under_attack');
  };
  return (
    <div className="setting">
      <div className="grow">
        <h3>Under attack mode</h3>
        <p>Checks every visitor before your site opens. Only for the time of an attack.</p>
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this setting.' : query.error.message}</p>}
      </div>
      <Switch label="Under attack mode" checked={on} disabled={!query.data || query.data.editable === false || save.isPending} onChange={change} />
    </div>
  );
}

function DomainSettings({ zone, onClose }: { zone: ZoneDetails; onClose: () => void }) {
  const client = useQueryClient();
  const path = `/zones/${zone.id}`;
  const pause = useAction((paused: boolean) => call({ method: 'PATCH', path, body: { paused } }), { success: (paused) => (paused ? 'Cloudflare is paused for this domain' : 'Cloudflare is on again for this domain'), refresh: [['zone', zone.id], ['zones']], needs: 'Zone' });
  const remove = useAction(() => call({ method: 'DELETE', path }), {
    success: `${zone.name} deleted`,
    refresh: [['zones']],
    onDone: () => {
      leave(['zones', zone.id], 'zones');
      client.removeQueries({ queryKey: ['zone', zone.id] });
    }, needs: 'Zone' });
  const askPause = async (on: boolean) => {
    const yes = on || (await ask({ title: `Pause Cloudflare for ${zone.name}?`, body: 'Visitors connect directly to your server, and can see its address. Caching, security, rules and Cloudflare’s certificates stop working. DNS keeps working.', action: 'Pause Cloudflare' }));
    if (yes) pause.mutate(!on);
  };
  const askRemove = async () => {
    const yes = await ask({
      title: `Delete ${zone.name} from Cloudflare?`,
      body: (
        <>
          <p>All its DNS records and settings are deleted. While its nameservers still point to Cloudflare, the website and mail of the domain stop working.</p>
          <p style={{ marginTop: 10 }}>Paid plans and extras of this domain are cancelled without a refund. The registration of the domain does not change. Export the DNS records first if you may need them again.</p>
        </>
      ),
      action: 'Delete domain',
      typeToConfirm: zone.name,
    });
    if (yes) remove.mutate();
  };
  const facts: [string, string][] = [['Zone ID', zone.id], ['Account ID', zone.account.id], ...(zone.name_servers ?? []).map((ns, i): [string, string] => [`Nameserver ${i + 1}`, ns])];
  return (
    <Dialog wide title="Domain settings" onClose={onClose} footer={<><Button kind="danger" className="left" busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Delete domain</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div className="domain-settings">
        <div className="inset switches">
          <AttackMode zone={zone} />
          <SettingRow zone={zone} def={DEVELOPMENT} />
          <div className="setting">
            <div className="grow"><h3>Cloudflare on this domain</h3><p>Turn this off to send visitors directly to your server while you look for a problem.</p></div>
            <Switch label="Cloudflare on this domain" checked={!(pause.isPending ? pause.variables : zone.paused)} disabled={pause.isPending} onChange={askPause} />
          </div>
        </div>
        <div className="stack tight">
          {facts.map(([label, value]) => (
            <div key={label} className="copy-row"><div className="grow"><span>{label}</span><div className="mono break">{value}</div></div><CopyButton text={value} label={`Copy ${label.toLowerCase()}`} /></div>
          ))}
        </div>
      </div>
      <dl className="facts">
        <div><dt>Plan</dt><dd>{zone.plan.name}</dd></div>
        <div><dt>Setup</dt><dd>{zone.type === 'partial' ? 'CNAME' : zone.type === 'secondary' ? 'Secondary DNS' : zone.type === 'internal' ? 'Internal' : 'Full'}</dd></div>
        <div><dt>Added</dt><dd>{dateTime(zone.created_on)}</dd></div>
        <div><dt>Active since</dt><dd>{zone.activated_on ? dateTime(zone.activated_on) : dash}</dd></div>
        <div style={{ alignSelf: 'end' }}><button type="button" className="link go" onClick={() => bridge.openExternal(dashboard(zone))}>Change the plan in the dashboard</button></div>
      </dl>
    </Dialog>
  );
}

/* ---------- Custom hostnames ---------- */

function Hostnames(props: { zone: Zone; part?: string; onPart: (part: string) => void }) {
  const [main] = ZONE.hostnames;
  const list = useRegionNames(ZONE.hostnames, props.part === 'regions');
  return (
    <>
      <Parts {...props} list={list} />
      {(props.part ?? main.id) === main.id && <FallbackOrigin zone={props.zone} />}
      {props.part === 'web3' && <BlockedContent zone={props.zone} />}
    </>
  );
}

interface Fallback {
  origin?: string;
  status?: string;
  errors?: string[];
}

function FallbackOrigin({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/custom_hostnames/fallback_origin`;
  const key = ['fallback-origin', zone.id];
  // Cloudflare answers 404 until one has been set.
  const query = useApi(key, () => get<Fallback | null>(path).then((f) => f ?? {}).catch((error) => {
    if (error instanceof CfError && error.status === 404) return {} as Fallback;
    throw error;
  }));
  const [editing, setEditing] = useState(false);
  const [origin, setOrigin] = useState('');
  const save = useAction(() => call({ method: 'PUT', path, body: { origin: origin.trim() } }), { success: 'Fallback origin saved', refresh: [key], onDone: () => setEditing(false), needs: 'SSL and Certificates' });
  const edit = () => {
    setOrigin(query.data?.origin ?? '');
    setEditing(true);
  };
  const waiting = query.data?.status?.startsWith('pending') || query.data?.status === 'initializing';
  return (
    <Card title={<><h2>Fallback origin</h2>{query.data?.status && <Badge status={waiting ? 'pending' : query.data.status === 'active' ? 'active' : 'error'} label={waiting ? 'Being set up' : query.data.status === 'active' ? 'Active' : 'Failed'} />}</>} actions={query.data && <Button onClick={edit}><Pencil size={14} /> {query.data.origin ? 'Change' : 'Set fallback origin'}</Button>} pad>
      <Async query={query} rows={1} bare needs="SSL and Certificates Read">
        {(f) => (
          <>
            {f.origin ? <button type="button" className="link mono" title="Copy" onClick={() => copy(f.origin!)}>{f.origin}</button> : <p className="muted">Not set yet. Custom hostnames need one before they work.</p>}
            {f.errors?.map((e) => <p key={e} className="small break" style={{ color: 'var(--bad-ink)', marginTop: 6 }}>{e}</p>)}
            <p className="muted small" style={{ marginTop: 6 }}>The server that answers for every custom hostname without a server of its own.</p>
          </>
        )}
      </Async>
      {editing && (
        <Dialog title="Fallback origin" stay={save.isPending} onClose={() => { if (!save.isPending) setEditing(false); }} onSubmit={() => save.mutate()} footer={<><Button disabled={save.isPending} onClick={() => setEditing(false)}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!origin.trim().includes('.') || origin.trim() === query.data?.origin}>Save fallback origin</Button></>}>
          <Field label="Hostname" hint={`It must be a proxied A, AAAA or CNAME record in the DNS of ${zone.name}.${query.data?.origin ? ' Traffic of your custom hostnames moves to it as soon as it is active.' : ''}`}>
            <input className="mono" value={origin} maxLength={255} placeholder={`fallback.${zone.name}`} spellCheck={false} onChange={(e) => setOrigin(e.target.value)} />
          </Field>
        </Dialog>
      )}
    </Card>
  );
}
