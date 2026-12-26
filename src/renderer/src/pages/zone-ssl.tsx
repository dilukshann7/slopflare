import { Cloud, Lock, LockOpen, Monitor, Server, TriangleAlert } from 'lucide-react';
import { Fragment, useState } from 'react';
import { ZONE } from '../data/resources';
import { call, get, useAction, useApi } from '../lib/api';
import { dateTime } from '../lib/format';
import { changedSince, type Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Field, Switch } from '../ui/kit';
import { CertificateAlerts } from './ct-alerts';
import { AdvancedTls } from './ssl-advanced';
import { Parts, type PartProps } from './zone-parts';
import { SettingRow, SettingsGate, useSaveSetting, useSetting, type Setting, type SettingDef } from './zone-settings';
import { TlsRefused, TlsVersions } from './zone-tls';
import './zone-figures.css';

export function Ssl(props: PartProps) {
  return <Parts {...props} list={ZONE.ssl} custom={[{ id: 'encryption', title: 'Encryption', show: () => <Encryption zone={props.zone} /> }, { id: 'advanced', title: 'Advanced', show: () => <AdvancedTls zone={props.zone} /> }]} />;
}

function Encryption({ zone }: { zone: Zone }) {
  const mode = useSetting(zone, 'ssl').data?.value;
  return (
    <SettingsGate zone={zone} probe="ssl">
      <div className="stack">
        <Mode zone={zone} />
        <div className="zone-columns">
          <Card title="Visitors’ connections">
            {VISITORS.map((def) => <SettingRow key={def.id} zone={zone} def={def}>{(s) => def.id === 'min_tls_version' && <TlsRefused zone={zone} minimum={String(s.value)} />}</SettingRow>)}
            <Hsts zone={zone} />
          </Card>
          <div className="stack">
            <Card title="Certificates">
              <Universal zone={zone} />
              <CertificateAlerts zone={zone} />
              <SettingRow zone={zone} def={ORIGIN_PULLS} blocked={mode === 'off' || mode === 'flexible' ? 'Has no effect in this encryption mode. It needs Full or Full (strict).' : undefined} />
            </Card>
            <TlsVersions zone={zone} />
          </div>
        </div>
      </div>
    </SettingsGate>
  );
}

/* ---------- Mode ---------- */

const MODES: { id: string; name: string; help: string; visitor: boolean; server: boolean; warn: string }[] = [
  { id: 'off', name: 'Off', help: 'Nothing is encrypted, and browsers mark your site as not secure.', visitor: false, server: false, warn: 'Visitors will connect without encryption, and browsers will mark the site as not secure.' },
  { id: 'flexible', name: 'Flexible', help: 'Only visitors’ connections to Cloudflare are encrypted.', visitor: true, server: false, warn: 'Traffic between Cloudflare and your server will not be encrypted. If your server redirects to HTTPS, visitors get stuck in a redirect loop.' },
  { id: 'full', name: 'Full', help: 'Both ways are encrypted, but your server’s certificate is not checked.', visitor: true, server: true, warn: 'Your server must accept HTTPS connections, with any certificate. If it does not, visitors see an error.' },
  { id: 'strict', name: 'Full (strict)', help: 'Both ways are encrypted, and your server must have a valid certificate.', visitor: true, server: true, warn: 'Your server needs a valid certificate from a public authority or from Cloudflare. If it has expired or is for another name, visitors see an error.' },
];
const SSL: SettingDef = { id: 'ssl', label: 'Encryption mode', help: '' };
const AUTOMATIC: SettingDef = { id: 'ssl_automatic_mode', label: 'Automatic upgrades', help: 'Cloudflare checks about once a month if your server supports a stronger mode, and never chooses a weaker one.', options: [['auto', 'On'], ['custom', 'Off']] };

function Mode({ zone }: { zone: Zone }) {
  const query = useSetting(zone, SSL.id);
  const automatic = useSetting(zone, AUTOMATIC.id);
  const save = useSaveSetting(zone, SSL);
  const pick = async (mode: (typeof MODES)[number]) => {
    const upgrades = automatic.data?.value === 'auto' && mode.id !== 'strict';
    const yes = await ask({ title: mode.id === 'off' ? 'Turn off encryption?' : `Use ${mode.name} mode?`, body: <>{mode.warn}{upgrades && ' Automatic upgrades are on, so Cloudflare may choose a stronger mode later.'}</>, action: 'Change mode', safe: mode.server });
    if (yes) save.mutate(mode.id);
  };
  return (
    <Card title="Encryption mode">
      <Async query={query}>
        {(setting) => {
          const value = String(save.isPending ? save.variables : setting.value);
          const current = MODES.find((m) => m.id === value);
          return (
            <>
              <div className="tls-modes" role="group" aria-label="Encryption mode">
                {MODES.map((m) => (
                  <button key={m.id} type="button" className="tls-mode" aria-pressed={m.id === value} disabled={setting.editable === false || save.isPending} onClick={() => m.id !== value && pick(m)}>
                    <Path visitor={m.visitor} server={m.server} />
                    <strong>{m.name}</strong>
                    <span>{m.help}</span>
                  </button>
                ))}
              </div>
              {!current && <p className="tls-note muted">The current mode is “{value}”, which only some plans offer. Choosing another one replaces it.</p>}
              {current && !current.server && (
                <div className="tls-note warn-box">
                  <TriangleAlert size={16} />
                  <span>{current.id === 'off' ? 'Your site is not encrypted. Anyone on the network can read and change what your visitors see.' : 'Traffic between Cloudflare and your server is not encrypted, although visitors see a lock.'} Install a certificate on your server and choose Full (strict). Cloudflare issues free ones under Origin certificates.</span>
                </div>
              )}
              <SettingRow zone={zone} def={AUTOMATIC}>{(s) => { const next = (s as Setting & { next_scheduled_scan?: string }).next_scheduled_scan; return next && <p className="why">Next check: {dateTime(next)}</p>; }}</SettingRow>
            </>
          );
        }}
      </Async>
    </Card>
  );
}

function Path({ visitor, server }: { visitor: boolean; server: boolean }) {
  return (
    <span className="tls-path" aria-hidden="true">
      {[Monitor, Cloud, Server].map((Icon, i) => {
        const safe = i === 1 ? visitor : server;
        return (
          <Fragment key={i}>
            {i > 0 && <i className={safe ? 'safe' : ''}>{safe ? <Lock size={11} /> : <LockOpen size={11} />}</i>}
            <Icon size={17} />
          </Fragment>
        );
      })}
    </span>
  );
}

/* ---------- Visitors ---------- */

const VISITORS: SettingDef[] = [
  { id: 'always_use_https', label: 'Always use HTTPS', help: 'Redirects every HTTP request to HTTPS.' },
  { id: 'automatic_https_rewrites', label: 'Automatic HTTPS rewrites', help: 'Changes links on your pages to HTTPS where the target supports it.' },
  { id: 'min_tls_version', label: 'Minimum TLS version', help: 'Older versions cannot connect. All current browsers support TLS 1.2.', options: [['1.0', 'TLS 1.0'], ['1.1', 'TLS 1.1'], ['1.2', 'TLS 1.2'], ['1.3', 'TLS 1.3']] },
  { id: 'tls_1_3', label: 'TLS 1.3', help: 'The newest and fastest version. Turning it off also turns off 0-RTT.', also: ['0rtt'] },
  { id: 'opportunistic_encryption', label: 'Opportunistic encryption', help: 'Tells browsers that HTTP pages are also available encrypted.' },
];

interface HstsValue {
  enabled?: boolean;
  max_age?: number;
  include_subdomains?: boolean;
  preload?: boolean;
  nosniff?: boolean;
}

const MONTH = 2_592_000;
const YEAR = 31_536_000;
const AGES: [number, string][] = [[0, 'Not at all, and forget it'], ...[1, 2, 3, 4, 5, 6].map((m): [number, string] => [m * MONTH, `${m} month${m > 1 ? 's' : ''}`]), [YEAR, '12 months']];
const age = (seconds = 0) => AGES.find(([s]) => s === seconds)?.[1] ?? `${Math.round(seconds / 86_400)} days`;

function Hsts({ zone }: { zone: Zone }) {
  const query = useSetting(zone, 'security_header');
  const [open, setOpen] = useState(false);
  const now = (query.data?.value as { strict_transport_security?: HstsValue } | undefined)?.strict_transport_security;
  const state = !query.data ? '' : !now?.enabled ? 'Off.' : now.max_age ? `On. Browsers remember it for ${age(now.max_age)}${now.include_subdomains ? ', for subdomains too' : ''}.` : 'Browsers are told to forget it.';
  return (
    <div className="setting">
      <div className="grow">
        <h3>HTTP Strict Transport Security (HSTS)</h3>
        <p>Browsers refuse to open your site without HTTPS, even if the visitor asks for it.</p>
        {state && <p className="why">{state}</p>}
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.message}</p>}
      </div>
      <Button disabled={!query.data || query.data.editable === false} onClick={() => setOpen(true)}>{now?.enabled ? 'Change HSTS' : 'Set up HSTS'}</Button>
      {open && <HstsDialog zone={zone} now={now ?? {}} onClose={() => setOpen(false)} />}
    </div>
  );
}

function HstsDialog({ zone, now: given, onClose }: { zone: Zone; now: HstsValue; onClose: () => void }) {
  // As it was when the window opened, because it is loaded again meanwhile.
  const [now] = useState(given);
  const [form, setForm] = useState<HstsValue>(() => (now.enabled ? now : { ...now, enabled: true, max_age: now.max_age || 6 * MONTH }));
  const set = (patch: HstsValue) => setForm((f) => ({ ...f, ...patch }));
  const seconds = form.max_age ?? 0;
  const save = useAction(async () => {
    const path = `/zones/${zone.id}/settings/security_header`, value = { strict_transport_security: form };
    const { value: latest } = await get<{ value?: Row }>(path);
    if (changedSince({ strict_transport_security: now }, { strict_transport_security: {}, ...latest }, value, {})) throw new Error('HSTS was changed elsewhere after you opened this window. Close it and open it again, so that the other change is not lost.');
    return call({ method: 'PATCH', path, body: { value } });
  }, { success: form.enabled ? 'HSTS saved' : 'HSTS turned off', refresh: [['setting', zone.id, 'security_header']], onDone: onClose, needs: 'Zone Settings' });
  const submit = async () => {
    const stricter = form.enabled && seconds > 0 && (!now.enabled || seconds > (now.max_age ?? 0) || (form.include_subdomains && !now.include_subdomains) || (form.preload && !now.preload));
    if (stricter) {
      const yes = await ask({
        title: `Turn on HSTS for ${zone.name}?`,
        body: (
          <>
            <p>Browsers that open your site will insist on HTTPS for {age(seconds)}. If HTTPS stops working in that time, those visitors cannot open {form.include_subdomains ? 'your site or any of its subdomains' : 'your site'}, and you cannot undo this for them.</p>
            <p style={{ marginTop: 10 }}>Until it has expired, do not pause Cloudflare, switch records to DNS only or move to other nameservers unless HTTPS works there too.</p>
            {form.preload && <p style={{ marginTop: 10 }}>With preload, the rule can be built into browsers. Getting it out again takes months.</p>}
          </>
        ),
        action: 'I understand, turn on HSTS',
      });
      if (!yes) return;
    }
    save.mutate();
  };
  return (
    <Dialog title="HTTP Strict Transport Security" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save HSTS</Button></>}>
      <Toggle label="Send the HSTS header" hint="Only turn this on if HTTPS works everywhere on your site and will keep working." checked={!!form.enabled} onChange={(enabled) => set({ enabled })} />
      {form.enabled ? (
        <>
          <Field label="Browsers remember it for" hint={seconds === 0 ? 'Use this for a while before you turn HSTS off or stop using HTTPS.' : undefined}>
            <select value={seconds} onChange={(e) => set({ max_age: Number(e.target.value) })}>
              {!AGES.some(([s]) => s === seconds) && <option value={seconds}>{age(seconds)}</option>}
              {AGES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
          </Field>
          <Toggle label="Include subdomains" hint="Every subdomain must work over HTTPS." checked={!!form.include_subdomains} onChange={(include_subdomains) => set({ include_subdomains })} />
          <Toggle label="Allow preloading" hint="Lets you submit the domain to the list that is built into browsers. The list asks for 12 months and subdomains." checked={!!form.preload} onChange={(preload) => set({ preload })} />
        </>
      ) : now.enabled && !!now.max_age && <p className="muted">Browsers that already know the rule keep following it for up to {age(now.max_age)}. To make them forget it, leave HSTS on and choose “{AGES[0][1]}” first.</p>}
      <Toggle label="No-sniff header" hint="Stops browsers from guessing the type of a file." checked={!!form.nosniff} onChange={(nosniff) => set({ nosniff })} />
    </Dialog>
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="row between">
      <div><strong className="label">{label}</strong>{hint && <p className="muted small">{hint}</p>}</div>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

/* ---------- Certificates ---------- */

const ORIGIN_PULLS: SettingDef = {
  id: 'tls_client_auth', label: 'Authenticated origin pulls', help: 'Cloudflare identifies itself to your server with a certificate. Set up your server to accept only connections that have it.',
  warn: (next) => next === 'off' ? { title: 'Turn off authenticated origin pulls?', body: 'If your server insists on Cloudflare’s certificate, it refuses every visitor from then on. Change the server first.', action: 'Turn off' } : undefined,
};

function Universal({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/ssl/universal/settings`;
  const key = ['universal-ssl', zone.id];
  const query = useApi(key, () => get<{ enabled: boolean }>(path));
  const redirect = useSetting(zone, 'always_use_https').data?.value === 'on';
  const save = useAction((enabled: boolean) => call({ method: 'PATCH', path, body: { enabled } }), { success: (on) => (on ? 'Universal SSL turned on' : 'Universal SSL turned off'), refresh: [key], needs: 'SSL and Certificates' });
  return (
    <div className="setting">
      <div className="grow">
        <h3>Universal SSL</h3>
        <p>Cloudflare issues and renews a free certificate for this domain and its first level of subdomains.</p>
        {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this. It needs the permission SSL and Certificates.' : query.error.message}</p>}
      </div>
      <Switch label="Universal SSL" checked={(save.isPending ? save.variables : query.data?.enabled) ?? false} disabled={!query.data || save.isPending} onChange={async (on) => {
        const yes = on || (await ask({ title: `Turn off Universal SSL for ${zone.name}?`, body: `Cloudflare removes the free certificate. Without another certificate, nobody can open the site over HTTPS${redirect ? ', and “Always use HTTPS” is on, so it cannot be opened at all' : ''}. A new certificate takes a while to be issued again.`, action: 'Turn off Universal SSL' }));
        if (yes) save.mutate(on);
      }} />
    </div>
  );
}
