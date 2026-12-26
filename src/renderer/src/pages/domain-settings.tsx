import { Copy, ExternalLink, Info, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ZONE } from '../data/resources';
import { bridge, call, CfError, copy, get, useAction, useApi } from '../lib/api';
import { expiry, hasSecurityFile, readApo, sameFile, SECURITY_LISTS, securityBody, toSecurityForm, type SecurityFile, type SecurityForm } from '../lib/domain';
import { dateTime } from '../lib/format';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { DateInput } from '../ui/date-input';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, Switch } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { useSetting } from './zone-settings';
import './domain.css';
import './rules.css';

const dashboard = (zone: Zone, page: string) => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/${page}`);

/* ---------- URL normalization ---------- */

interface Normalization {
  type: 'cloudflare' | 'rfc3986';
  scope: 'incoming' | 'both' | 'none';
}

export function UrlNormalization({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/url_normalization`;
  const key = ['url-normalization', zone.id];
  const query = useApi(key, () => get<Normalization>(path));
  // The request needs both values, so the one that stays comes from what is at Cloudflare now.
  const save = useAction(async (change: Partial<Normalization>) => {
    const { type, scope } = await get<Normalization>(path);
    return call({ method: 'PUT', path, body: { type, scope, ...change } });
  }, { success: 'URL normalization updated', refresh: [key], needs: 'Sanitize' });

  const incoming = async (on: boolean) => {
    if (on || (await ask({ title: 'Turn off URL normalization?', body: 'Somebody could then get past your rules by writing an address in another way, such as /%61dmin instead of /admin.', action: 'Turn off' }))) save.mutate({ scope: on ? 'incoming' : 'none' });
  };
  const toServer = async (on: boolean) => {
    if (!on || (await ask({ title: 'Send normalized addresses to your server?', body: 'Your server then gets another address than the one that the visitor used. Pages with unusual addresses can stop working.', action: 'Turn on' }))) save.mutate({ scope: on ? 'both' : 'incoming' });
  };
  const method = async (type: Normalization['type']) => {
    if (type === 'cloudflare' || (await ask({ title: 'Use the method of RFC 3986?', body: 'Your rules then see an address with \\ or // as it is. Until now, they see / instead.', action: 'Use RFC 3986' }))) save.mutate({ type });
  };
  return (
    <Card title="URL normalization">
      <Async query={query} rows={3} needs="Sanitize Read">
        {(now) => {
          const { type, scope } = { ...now, ...(save.isPending ? save.variables : {}) };
          return (
            <>
              <div className="setting">
                <div className="grow"><h3>Normalize addresses</h3><p>Your rules see one form of every address: /%68ello and /hello are the same. Visitors see no difference.</p></div>
                <Switch label="Normalize addresses" checked={scope !== 'none'} disabled={save.isPending} onChange={incoming} />
              </div>
              <div className="setting">
                <div className="grow"><h3>Method</h3><p>The one of Cloudflare also turns \ into / and joins several slashes.</p></div>
                <select aria-label="Method" value={type} disabled={save.isPending || scope === 'none'} onChange={(e) => method(e.target.value as Normalization['type'])}>
                  <option value="cloudflare">Cloudflare</option><option value="rfc3986">RFC 3986</option>
                </select>
              </div>
              <div className="setting">
                <div className="grow"><h3>Send them to your server too</h3><p>Off: your server gets the address as the visitor wrote it.</p>{scope === 'none' && <p className="why">Turn on “Normalize addresses” first.</p>}</div>
                <Switch label="Send normalized addresses to your server" checked={scope === 'both'} disabled={save.isPending || scope === 'none'} onChange={toServer} />
              </div>
            </>
          );
        }}
      </Async>
    </Card>
  );
}

/* ---------- security.txt ---------- */

async function loadSecurityTxt(zone: Zone): Promise<SecurityFile | null> {
  const file = await get<SecurityFile | null>(`/zones/${zone.id}/security-center/securitytxt`).catch((error) => {
    if (error instanceof CfError && error.status === 404) return null;
    throw error;
  });
  return hasSecurityFile(file) ? file : null;
}
export const useSecurityTxt = (zone: Zone) => useApi(['security-txt', zone.id], () => loadSecurityTxt(zone));

export function SecurityTxt({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/security-center/securitytxt`;
  const key = ['security-txt', zone.id];
  const load = () => loadSecurityTxt(zone);
  const query = useSecurityTxt(zone);
  const [editing, setEditing] = useState(false);
  const publish = useAction(async (enabled: boolean) => {
    const now = await load();
    if (!now) throw new Error('There is no saved file any more. It may have been deleted elsewhere.');
    return call({ method: 'PUT', path, body: { ...sameFile(now), enabled } });
  }, { success: (on) => (on ? 'security.txt is public' : 'security.txt is off'), refresh: [key], needs: 'Zone Settings' });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'security.txt deleted', refresh: [key], needs: 'Zone Settings' });
  const busy = publish.isPending || remove.isPending;
  const url = `https://${zone.name}/.well-known/security.txt`;

  const askPublish = async (on: boolean) => {
    const yes = await ask(on
      ? { title: 'Make this file public?', body: `Everyone can then read it, with your contacts, at ${url}. A file that your server has at this address is no longer shown.`, action: 'Make public', safe: true }
      : { title: 'Turn off security.txt?', body: 'Cloudflare no longer answers at this address, so requests go to your server. The file stays saved here.', action: 'Turn off' });
    if (yes) publish.mutate(on);
  };
  return (
    <Async query={query} needs="Zone Settings Read">
      {(file) => {
        const state = file && expiry(file.expires), on = file?.enabled === true;
        return (
          <Card
            title={<><h2>security.txt</h2>{file && <Badge status={!on ? 'off' : state === 'expired' ? 'expired' : 'on'} label={!on ? 'Not public' : state === 'expired' ? 'Expired' : 'Public'} />}</>}
            actions={file && <><Button kind="danger" disabled={busy} onClick={async () => {
              if (await ask({ title: 'Delete security.txt?', body: 'Everything that you entered for it is deleted at Cloudflare. Requests for the file go to your server.', action: 'Delete file' })) remove.mutate();
            }}><Trash2 size={14} /> Delete</Button><Button disabled={busy} onClick={() => setEditing(true)}><Pencil size={14} /> Edit</Button></>}
          >
            {!file ? (
              <Empty title="No security.txt yet" action={<Button kind="primary" onClick={() => setEditing(true)}>Set up security.txt</Button>}>
                A small public file that says how to report a security problem of {zone.name} to you. You can look at it before it is public.
              </Empty>
            ) : (
              <>
                <div className="setting">
                  <div className="grow">
                    <h3>Public</h3>
                    <p className="break">At {on ? <button type="button" className="link" onClick={() => bridge.openExternal(url)}>{url}</button> : url}</p>
                    {state !== 'later' && <p className="why">{state === 'expired' ? 'It has expired, so nobody trusts it any more. Edit it and choose a new day.' : 'It expires soon. Check that it is still right, then choose a new day.'}</p>}
                  </div>
                  <Switch label="Public" checked={publish.isPending ? publish.variables : on} disabled={busy || (!on && state === 'expired')} onChange={askPublish} />
                </div>
                <div className="domain-facts">
                  <dl className="kv-list">
                    {SECURITY_LISTS.map(({ name, label }) => !!file[name]?.length && <div key={name}><dt>{label}</dt><dd>{file[name].map((v) => <div key={v}>{v.replace(/^(mailto|tel):/, '')}</div>)}</dd></div>)}
                    {file.preferred_languages && <div><dt>Languages</dt><dd>{file.preferred_languages}</dd></div>}
                    <div><dt>Expires</dt><dd>{dateTime(file.expires)}</dd></div>
                  </dl>
                </div>
              </>
            )}
            {editing && <SecurityDialog path={path} zone={zone} file={file} load={load} onClose={() => setEditing(false)} />}
          </Card>
        );
      }}
    </Async>
  );
}

const DAY = 86_400_000;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

function SecurityDialog({ path, zone, file, load, onClose }: { path: string; zone: Zone; file: SecurityFile | null; load: () => Promise<SecurityFile | null>; onClose: () => void }) {
  // The page refreshes in the background, but the form belongs to the file that it was opened with.
  const [old] = useState(file);
  const [start] = useState<SecurityForm>(() => (old ? toSecurityForm(old) : { ...toSecurityForm(), expires: day(Date.now() + 360 * DAY) }));
  const [form, setForm] = useState(start);
  const save = useAction(async () => {
    const body = securityBody(form, old);
    const now = await load();
    if (JSON.stringify(now && sameFile(now)) !== JSON.stringify(old && sameFile(old))) throw new Error('The file was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    return call({ method: 'PUT', path, body });
  }, { success: old ? 'security.txt saved' : 'security.txt saved. It is not public yet.', refresh: [['security-txt', zone.id]], onDone: onClose, needs: 'Zone Settings', inline: true });
  const submit = () => {
    if (!old || JSON.stringify(form) !== JSON.stringify(start)) return save.mutate();
    toast.ok('Nothing was changed');
    onClose();
  };
  const set = (name: keyof SecurityForm, value: string) => setForm({ ...form, [name]: value });
  const area = ({ name, label, hint, placeholder }: (typeof SECURITY_LISTS)[number]) => (
    <Field key={name} label={name === 'contact' ? label : `${label} (optional)`} hint={hint}><textarea rows={2} value={form[name]} placeholder={placeholder.replace('example.com', zone.name)} spellCheck={false} onChange={(e) => set(name, e.target.value)} /></Field>
  );
  return (
    <Dialog wide title={old ? 'Edit security.txt' : 'Set up security.txt'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save file</Button></>}>
      <p className="muted">{old?.enabled ? 'The file is public, so changes are visible to everyone at once.' : 'The file is saved, but it is not public until you turn it on.'}</p>
      {area(SECURITY_LISTS[0])}
      <div className="domain-fields">
        <Field label="Expires" hint="Less than a year ahead, so that people can trust it."><DateInput type="date" value={form.expires} min={day(Date.now() + DAY)} onChange={(e) => set('expires', e.target.value)} /></Field>
        <Field label="Languages (optional)" hint="Short codes of the languages that you read, such as en, de."><input value={form.preferred_languages} placeholder="en" spellCheck={false} onChange={(e) => set('preferred_languages', e.target.value)} /></Field>
        {SECURITY_LISTS.slice(1).map(area)}
      </div>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Leaked passwords ---------- */

const LEAKED = 'cf.waf.credential_check.password_leaked';

export const useLeakedPasswords = (zone: Zone) => useApi(['leaked-passwords', zone.id], () => get<{ enabled?: boolean } | null>(`/zones/${zone.id}/leaked-credential-checks`));

export function LeakedPasswords({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/leaked-credential-checks`;
  const key = ['leaked-passwords', zone.id];
  const query = useLeakedPasswords(zone);
  const save = useAction((enabled: boolean) => call({ method: 'POST', path, body: { enabled } }), { success: (on) => `Checks for leaked passwords are ${on ? 'on' : 'off'}`, refresh: [key], needs: 'Zone WAF' });
  const change = async (on: boolean) => {
    if (on || (await ask({ title: 'Turn off the checks for leaked passwords?', body: 'Rules that use the result of this check no longer find anything, so they stop protecting your sign-in pages.', action: 'Turn off' }))) save.mutate(on);
  };
  const on = save.isPending ? save.variables : query.data?.enabled === true;
  return (
    <div className="stack">
      <Card title="Leaked passwords">
        <Async query={query} rows={2} needs="Zone WAF Read">
          {() => (
            <>
              <div className="setting">
                <div className="grow"><h3>Check sign-ins for leaked passwords</h3><p>Cloudflare looks whether a password is known from a leak of another site. It does not store passwords.</p></div>
                <Switch label="Check sign-ins for leaked passwords" checked={on} disabled={save.isPending} onChange={change} />
              </div>
              {on && (
                <div className="note-box domain-note">
                  <Info size={15} />
                  <div className="grow">
                    The check only marks a request. It stops nobody until a rule uses the result, such as a custom rule that challenges visitors with this expression: <span className="mono break">{LEAKED}</span>
                    <div className="row wrap"><Button onClick={() => copy(LEAKED, 'Expression copied')}><Copy size={13} /> Copy expression</Button><Button onClick={() => go('zones', zone.id, 'security', 'waf')}>Open custom rules</Button></div>
                  </div>
                </div>
              )}
            </>
          )}
        </Async>
      </Card>
      {query.data?.enabled === true && <SignInForms zone={zone} />}
    </div>
  );
}

function SignInForms({ zone }: { zone: Zone }) {
  const [def] = ZONE.logins;
  const { error, data } = useResource(def, zone).query;
  // A plan without this is no reason for a warning.
  if (error && !error.denied && !data) {
    return (
      <Card title={def.title}>
        <div className="setting"><div className="grow"><p>{def.about}</p><p className="why">Cloudflare answered: {error.message}</p></div><Button onClick={() => dashboard(zone, 'security/settings')}><ExternalLink size={14} /> Open the dashboard</Button></div>
      </Card>
    );
  }
  return <ResourceCard def={def} zone={zone} />;
}

/* ---------- Automatic Platform Optimization ---------- */

const APO = 'automatic_platform_optimization';

export function WordPress({ zone }: { zone: Zone }) {
  const query = useSetting(zone, APO);
  const apo = readApo(query.data?.value), on = apo?.enabled === true;
  const save = useAction(async ({ value }: { value: unknown; done: string }) => {
    try {
      await call({ method: 'PATCH', path: `/zones/${zone.id}/settings/${APO}`, body: { value } });
    } catch (error) {
      // The first setup has to say what runs on the site, which only the plugin and the dashboard find out.
      if (error instanceof CfError && error.errors.some((e) => e.code === 1023)) throw new Error('Cloudflare does not know your WordPress site yet. Turn this on in the Cloudflare plugin of WordPress first, or in the dashboard.');
      throw error;
    }
  }, { success: (v) => v.done, refresh: [['setting', zone.id, APO]], needs: 'Zone Settings' });
  const locked = query.data?.editable === false, disabled = !query.data || locked || save.isPending;
  const missing = apo && (apo.wordpress === false ? 'WordPress' : apo.wp_plugin === false ? 'the Cloudflare plugin of WordPress' : null);

  const change = async (next: boolean) => {
    if (next) return save.mutate({ value: { enabled: true }, done: 'Your WordPress pages are now served by Cloudflare' });
    if (await ask({ title: 'Turn off the optimization for WordPress?', body: 'Your server has to answer every visit to a page again. This makes the site slower, and your server busier.', action: 'Turn off' })) save.mutate({ value: 'off', done: 'The optimization for WordPress is off' });
  };
  const byDevice = async (next: boolean) => {
    if (await ask({ title: next ? 'Keep one copy for each kind of device?' : 'Keep one copy for all devices?', body: 'Cloudflare deletes its copies of your pages. Your server is busier until there are new ones.', action: next ? 'Turn on' : 'Turn off', safe: next })) save.mutate({ value: { cache_by_device_type: next }, done: next ? 'Every kind of device gets its own copy' : 'All devices get the same copy' });
  };
  return (
    <Card title="WordPress">
      <div className={`setting ${locked ? 'locked' : ''}`}>
        <div className="grow">
          <h3>Automatic Platform Optimization</h3>
          <p>Cloudflare answers for whole pages of a WordPress site, so that your server has less to do. It needs the Cloudflare plugin in WordPress.</p>
          {locked && <p className="why">Included in the Pro plan and higher. For the Free plan, you can buy it in the dashboard.</p>}
          {query.error && <p style={{ color: 'var(--bad-ink)' }}>{query.error.denied ? 'Your API token cannot read this setting.' : query.error.message}</p>}
          {missing && <p className="why">Cloudflare did not find {missing} on this site.</p>}
          {on && !!apo?.hostnames?.length && <p className="why">Used for {apo.hostnames.join(', ')}</p>}
          {locked && <button type="button" className="link go small" onClick={() => dashboard(zone, 'speed/optimization')}>Open the dashboard</button>}
          {missing && !locked && <button type="button" className="link go small" disabled={save.isPending} onClick={() => save.mutate({ value: { recheck: true }, done: 'Cloudflare looks at the site again' })}>Look again</button>}
        </div>
        <Switch label="Automatic Platform Optimization" checked={on} disabled={disabled} onChange={change} />
      </div>
      {on && (
        <div className="setting">
          <div className="grow"><h3>Own copy for each kind of device</h3><p>For sites that send other pages to phones and tablets than to computers.</p></div>
          <Switch label="Own copy for each kind of device" checked={apo?.cache_by_device_type === true} disabled={disabled} onChange={byDevice} />
        </div>
      )}
    </Card>
  );
}
