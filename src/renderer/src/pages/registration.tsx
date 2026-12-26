import { ArrowRightLeft, ArrowUpRight, Check, CircleAlert, Globe, LoaderCircle, Mail, Pencil } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { country, dateTime } from '../lib/format';
import { aboutChange, ADVICE, contactChange, contactDraft, contactProblem, contactsBody, daysLeft, failure, isWorking, needsApproval, RENEWAL, ROLES, STATES, together, type Contact, type Contacts, type Registration, type Role, type Workflow } from '../lib/registration';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, Empty, Field, Page } from '../ui/kit';
import { useResource } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { EditDialog, Setting, Toggle } from './media-parts';
import type { ItemProps } from './registry';
import './registration.css';

const LIST = SECTIONS.registrar.find((r) => r.id === 'registrar')!, PLACE = ['registrar', LIST.id], NEEDS = 'Registrar Domains';
const openDashboard = (page: string) => bridge.openExternal(`https://dash.cloudflare.com/?to=/:account/registrar/${page}`);
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'long' }) : '\u2013');

/** An answer without an error can still say that the change has failed. */
async function change(path: string, body: unknown) {
  const problem = failure((await call<Workflow | null>({ method: 'PATCH', path, body })).result);
  if (problem) throw new Error(problem);
}

export function RegistrationPage({ id }: ItemProps) {
  const { query } = useResource(LIST), domain = query.data?.rows.find((r) => r.domain_name === id) as Registration | undefined, zone = useZones().data?.find((z) => z.name === id);
  return (
    <Page title={id} back={{ label: 'Registered domains', onClick: () => go(...PLACE) }} sub={domain && <Badge status={domain.status} label={STATES[domain.status]} />} actions={<>{zone && <Button onClick={() => go('zones', zone.id)}><Globe size={14} /> Open domain</Button>}<Button onClick={() => openDashboard('domains')}><ArrowUpRight size={14} /> Manage in Cloudflare</Button></>}>
      <Async query={query} needs={NEEDS}>
        {() => (domain ? <div className="stack"><Facts domain={domain} /><People domain={domain} /></div> : <Card><Empty title="This domain is not registered here">It may have expired, or moved to another registrar, since the list was loaded.</Empty></Card>)}
      </Async>
    </Page>
  );
}

/* ---------- The registration ---------- */

function Facts({ domain: d }: { domain: Registration }) {
  const { key, resolve } = useResource(LIST), left = daysLeft(d);
  const renew = useAction((auto_renew: boolean) => change(`${resolve(LIST.path)}/${enc(d.domain_name)}`, { auto_renew }), { success: (on) => `Automatic renewal is being turned ${on ? 'on' : 'off'}`, refresh: [key], needs: NEEDS });
  const turn = async () => { const on = !d.auto_renew; if (await ask({ title: `Turn ${on ? 'on' : 'off'} automatic renewal?`, body: RENEWAL[on ? 'on' : 'off'], action: `Turn ${on ? 'on' : 'off'}`, safe: on })) renew.mutate(on); };
  return (
    <>
      {ADVICE[d.status] && <div className={`note-box ${['expired', 'suspended', 'redemption_period', 'pending_delete'].includes(d.status) ? 'rg-bad' : ''}`}><CircleAlert size={16} /><div>{ADVICE[d.status]}</div></div>}
      <Card title="Registration">
        <div className="rg-lead"><b>{left === null ? '\u2013' : left < 0 ? 'Expired' : `${left} days`}</b><span>{left === null ? '' : left < 0 ? `on ${day(d.expires_at)}` : `until it expires on ${day(d.expires_at)}`}{left !== null && left >= 0 && left < 30 && !d.auto_renew && <strong> and it is not renewed by itself</strong>}</span></div>
        <Setting title="Automatic renewal" action={<Button busy={renew.isPending} onClick={turn}>Turn {d.auto_renew ? 'off' : 'on'}</Button>}>{d.auto_renew ? 'On. Cloudflare renews the domain up to 30 days before it expires, and charges the default payment method.' : 'Off. The domain is lost after it expires, unless somebody renews it.'}</Setting>
        <Setting title="Transfer lock" action={<Badge status={d.locked ? 'on' : 'off'} label={d.locked ? 'Locked' : 'Open'} />}>{d.locked ? 'Nobody can move the domain to another registrar. Unlock it in Cloudflare before you move it yourself.' : 'The domain can be moved to another registrar by everybody who has its code.'}</Setting>
        <Setting title="Contact data in public" action={<Badge status={d.privacy_mode === 'redaction' ? 'on' : 'off'} label={d.privacy_mode === 'redaction' ? 'Hidden' : 'Shown'} />}>{d.privacy_mode === 'redaction' ? 'The public list of domains does not show who owns it.' : 'Everybody can look up the contact data below.'}</Setting>
        <Setting title="Registered">{day(d.created_at)}</Setting>
      </Card>
    </>
  );
}

/* ---------- The people behind it ---------- */

const lines = ({ email, phone, postal_info: p }: Contact) => {
  const a = p?.address;
  return { name: p?.name || '\u2013', organization: p?.organization ?? '', address: [a?.street, [a?.postal_code, a?.city].filter(Boolean).join(' '), a?.state, a?.country_code && country(a.country_code)].filter(Boolean) as string[], email: email ?? '\u2013', phone: phone ?? '\u2013' };
};

function useContacts({ domain_name }: Registration) {
  const account = useAccount(), path = `/accounts/${account.id}/registrar/registrations/${enc(domain_name)}/contacts`;
  const contacts = useApi(['registration-contacts', account.id, domain_name], async () => (await get<{ contacts?: Contacts } | null>(path))?.contacts ?? {});
  const [working, setWorking] = useState(false);
  // Asked again as long as Cloudflare is still working on it. Without any change so far, it answers that there is nothing.
  const state = useApi<Workflow | null>(['registration-change', account.id, domain_name], () => get<Workflow>(`${path}/update-status`).catch((e) => { if (e instanceof CfError && e.status === 404) return null; throw e; }), { poll: working ? 5000 : undefined });
  if (working !== isWorking(state.data)) setWorking(!working);
  return { path, contacts, state, refresh: [['registration-contacts', account.id, domain_name], ['registration-change', account.id, domain_name]] };
}

function People({ domain }: { domain: Registration }) {
  const { path, contacts, state, refresh } = useContacts(domain), [editing, setEditing] = useState<{ roles: Role[]; contact: Contact } | null>(null), about = aboutChange(state.data);
  const cancel = useAction(() => call({ method: 'POST', path: `${path}/update-cancel` }), { success: 'The change was cancelled', refresh, needs: NEEDS });
  return (
    <Card title="Contact data">
      {about && (
        <div className={`note-box rg-change ${about.kind === 'failed' ? 'rg-bad' : ''}`} role="status">
          {about.kind === 'wait' ? <LoaderCircle size={16} className="spin" /> : about.kind === 'approve' ? <Mail size={16} /> : <CircleAlert size={16} />}
          <div className="grow">{about.text}{about.kind === 'approve' && state.data?.context?.cor_expires_at && ` It ends by itself on ${dateTime(state.data.context.cor_expires_at)}.`}</div>
          {about.kind === 'approve' && <Button busy={cancel.isPending} onClick={async () => { if (await ask({ title: 'Cancel the change?', body: 'The contact data stays as it is now. The links in the mails no longer work.', action: 'Cancel change', safe: true })) cancel.mutate(); }}>Cancel change</Button>}
        </div>
      )}
      <Async query={contacts} rows={4} needs={NEEDS}>
        {(all) => {
          const groups = together(all);
          return !groups.length ? <Empty title="Cloudflare has no contact data for this domain">Look at the domain in the Cloudflare dashboard.</Empty> : (
            <>
              <div className="rg-people">
                {groups.map((g) => {
                  const c = lines(g.contact), title = groups.length === 1 && g.roles.length > 1 ? 'For everything' : g.roles.map((r) => ROLES.find(([id]) => id === r)![1]).join(', ');
                  return (
                    <section key={g.roles[0]}>
                      <header><h3>{title}</h3><Button disabled={about?.kind === 'approve' || about?.kind === 'wait'} aria-label={`Edit ${title}`} onClick={() => setEditing(g)}><Pencil size={14} /> Edit</Button></header>
                      <p><b>{c.name}</b>{c.organization && <><br />{c.organization}</>}</p>
                      <address>{c.address.map((l, i) => <span key={i}>{l}<br /></span>)}</address>
                      <p>{c.email}<br />{c.phone}</p>
                    </section>
                  );
                })}
              </div>
              <p className="muted small rg-foot">The data has to be right. With a wrong address or email, a registry can switch the domain off.</p>
              {editing && <ContactForm domain={domain} group={editing} all={all} onClose={() => setEditing(null)} />}
            </>
          );
        }}
      </Async>
    </Card>
  );
}

function ContactForm({ domain, group, all: live, onClose }: { domain: Registration; group: { roles: Role[]; contact: Contact }; all: Contacts; onClose: () => void }) {
  const all = useOpened(live);
  const { path, refresh } = useContacts(domain), [before] = useState(() => contactDraft(group.contact)), [d, setDraft] = useState(before), others = ROLES.filter(([r]) => all[r] && !group.roles.includes(r)).length > 0, [every, setEvery] = useState(false);
  const roles = every ? ROLES.map(([r]) => r).filter((r) => all[r]) : group.roles, owner = roles.includes('registrant');
  const text = (key: keyof typeof d, label: string, props: { hint?: string; placeholder?: string } = {}) => <Field label={label} hint={props.hint}><input value={d[key]} placeholder={props.placeholder} spellCheck={false} onChange={(e) => setDraft({ ...d, [key]: e.target.value })} /></Field>;
  return (
    <EditDialog
      title={`Contact data of ${domain.domain_name}`} action="Save" needs={NEEDS} success="Cloudflare has the new contact data" refresh={refresh} onClose={onClose}
      problem={() => contactProblem(d, before)} body={() => { const change = contactChange(d, before); return change && { change, body: contactsBody(all, roles, change) }; }}
      sure={async ({ change }) => !(owner && needsApproval(change)) || ask({ title: 'Ask for approval?', body: 'A new name, organization or email of the owner has to be approved. Cloudflare sends a mail to the old address, and to the new one if it changes. Who does not answer within seven days leaves everything as it is. After the approval, the domain cannot be moved to another registrar for 60 days, unless this is declined on the page behind the link.', action: 'Send mails', safe: true })}
      save={async ({ body }) => {
        const now = (await get<{ contacts?: Contacts } | null>(path))?.contacts ?? {};
        if (roles.some((r) => JSON.stringify(contactDraft(now[r])) !== JSON.stringify(contactDraft(all[r])))) throw new Error('The contact data was changed elsewhere after you opened it. Close this window and look at it again.');
        await change(path, body);
      }}
    >
      {owner && <p className="note-box">A new name, organization or email needs an approval by mail. Everything else is changed at once.</p>}
      <div className="mv-pair">{text('name', 'Full name')}{text('organization', 'Organization (optional)')}{text('email', 'Email')}{text('phone', 'Phone', { hint: 'With the country code and a dot, such as +1.2025550123' })}</div>
      {text('street', 'Street and number')}
      <div className="mv-pair">{text('postal', 'Postal code')}{text('city', 'City')}{text('state', 'State or region')}
        <Field label="Country"><select value={d.country} onChange={(e) => setDraft({ ...d, country: e.target.value })}>{!d.country && <option value="">Choose one</option>}{allCountries().filter(([id]) => id !== 'T1' && id !== 'XX').map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      </div>
      {others && <Toggle label="Change the other contacts in the same way" text="Only what you change here is changed there too." checked={every} onChange={setEvery} />}
    </EditDialog>
  );
}

/* ---------- Below the list ---------- */

/** Moving a domain costs money and cannot be taken back, so it is only explained here. */
export function MoveDomains() {
  return (
    <Card title={<><span className="chip-icon"><ArrowRightLeft size={14} /></span><h2>Move a domain to Cloudflare</h2></>} actions={<Button onClick={() => openDashboard('transfer')}><ArrowUpRight size={14} /> Move a domain in Cloudflare</Button>}>
      <ul className="rg-steps">
        <li><Check size={14} /> The domain is in this account already and uses the nameservers of Cloudflare.</li>
        <li><Check size={14} /> It was registered or moved more than 60 days ago.</li>
        <li><Check size={14} /> At the old registrar, you turned off DNSSEC and the transfer lock, and you have the transfer code.</li>
      </ul>
      <p className="muted small rg-foot">Most domains are renewed for one more year when they move, and Cloudflare charges for that year. This cannot be taken back, so it is done in the dashboard.</p>
    </Card>
  );
}
