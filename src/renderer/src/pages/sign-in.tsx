import { ArrowUpRight, Info, Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { useOpened } from '../lib/careful';
import { num } from '../lib/format';
import { go } from '../lib/route';
import { appAt, appsForHosts, include, isShared, newApp, openApp, peopleProblem, policyBody, readSignIn, rulesFor, type AccessApp, type Place, type SignIn } from '../lib/sign-in';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError } from '../ui/kit';
import { useResource } from '../ui/resource';

const NEEDS = 'Access: Apps and Policies';
const APPS = SECTIONS.access.find((d) => d.id === 'apps')!;

/** The same list that the page of Access shows. */
function useApps() {
  const { query, key, reload } = useResource(APPS);
  return { query, key, now: async () => (await reload()).rows as unknown as AccessApp[], apps: query.data?.rows as unknown as AccessApp[] | undefined };
}

/** Everything about sign-in fails until the account has chosen a team name. */
const notSetUp = (error: Error | null) => !!error && ((error as CfError).status === 404 || /not[_ ]enabled/i.test(error.message));

function SignInCard({ title = 'Sign-in', children }: { title?: string; children: (apps: AccessApp[]) => ReactNode }) {
  const { query, apps } = useApps();
  return (
    <Card title={title}>
      {!apps && notSetUp(query.error) ? (
        <Empty title="Zero Trust is not set up yet" action={<Button onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}>Set up in Cloudflare <ArrowUpRight size={14} /></Button>}>Cloudflare Access can ask people to sign in before they reach this. Choose a team name and a plan in Cloudflare first, then come back and refresh.</Empty>
      ) : <Async query={query} rows={2} needs={NEEDS}>{() => children(apps!)}</Async>}
    </Card>
  );
}

const inWords = (state: SignIn) => (state.kind === 'open' ? 'Everyone can open it without signing in' : state.kind === 'closed' ? 'Nobody can open it, because the application in Access has no rule' : `Only for ${state.who}`);

interface PartProps {
  apps: AccessApp[];
  place: Place;
  title: string;
  /** What this covers, while no sign-in is needed. */
  about: string;
  /** Name of the application in Access. */
  name: string;
  /** What happens for everybody who is not on the list. Shown before saving. */
  warning: ReactNode;
  /** Has to be confirmed before saving, for a change that reaches far. */
  confirm?: string;
  /** Said before the sign-in is turned off. */
  off: string;
  /** A rule further up that already covers this. */
  covered?: string;
  /** Whether a wider rule applies again when an exception is deleted. */
  above?: boolean;
  children?: ReactNode;
}

/** One thing that can be put behind a sign-in, with its state and the way to change it. */
export function Protect({ apps, place, title, about, name, warning, confirm, off, covered, above, children }: PartProps) {
  const account = useAccount();
  const { key, now } = useApps();
  const [editing, setEditing] = useState(false);
  const app = appAt(apps, place), state = app && readSignIn(app), exception = state?.kind === 'open';
  const base = `/accounts/${account.id}/access/apps`;
  const remove = useAction(async (id: string) => {
    const found = appAt(await now(), place);
    if (found?.id !== id) throw new Error('This was changed elsewhere in the meantime, so nothing was turned off.');
    // An application that was given more to protect meanwhile must not be deleted with all of it.
    if (isShared(found)) throw new Error('The application protects something else as well now. Change it under Access.');
    await call({ method: 'DELETE', path: `${base}/${enc(id)}` });
  }, { success: exception ? 'Exception removed' : 'Sign-in turned off', refresh: [key], needs: NEEDS });
  const editable = state?.kind === 'limited' && state.policy;
  return (
    <>
      <div className="setting">
        <div className="grow">
          <h3>{title}{state && <Badge status={state.kind === 'open' ? 'inactive' : state.kind === 'closed' ? 'failed' : 'active'} label={state.kind === 'open' ? 'Public' : state.kind === 'closed' ? 'Closed' : 'Sign-in needed'} />}</h3>
          <p className="break">{state ? inWords(state) : (covered ?? about)}</p>
        </div>
        {children}
        {!app ? <Button onClick={() => setEditing(true)}><Lock size={13} /> Require sign-in</Button> : (
          <div className="row" style={{ flex: 'none' }}>
            {editable ? <Button aria-label={`Change who can open it: ${title}`} onClick={() => setEditing(true)}>Change</Button> : state!.kind !== 'open' && <Button aria-label={`Open in Access: ${title}`} onClick={() => go('access', 'apps', app.id, 'policies')}>Open in Access</Button>}
            {!isShared(app) && <Button aria-label={`${!exception ? 'Turn off sign-in' : above ? 'Require sign-in again' : 'Remove the exception'}: ${title}`} busy={remove.isPending} onClick={async () => {
              if (await ask(!exception ? { title: 'Turn off the sign-in?', body: off, action: 'Turn off sign-in' }
                : above ? { title: 'Require sign-in again?', body: 'The exception is deleted, and the wider rule applies here again. Who is not on its list sees a sign-in page at once.', action: 'Require sign-in' }
                : { title: 'Remove the exception?', body: 'No wider rule asks for a sign-in now, so everyone can still open this. The exception only matters if such a rule is added later.', action: 'Remove exception' })) remove.mutate(app.id);
            }}>{!exception ? 'Turn off' : above ? 'Require sign-in' : 'Remove exception'}</Button>}
          </div>
        )}
      </div>
      {editing && <PeopleDialog title={title} app={app} state={state} place={place} name={name} warning={warning} confirm={confirm} onClose={() => setEditing(false)} />}
    </>
  );
}

function PeopleDialog({ title, app: appNow, state: stateNow, place, name, warning, confirm, onClose }: Pick<PartProps, 'title' | 'place' | 'name' | 'warning' | 'confirm'> & { app?: AccessApp; state?: SignIn; onClose: () => void }) {
  const account = useAccount();
  const { key, now } = useApps();
  // The list of applications is loaded again while somebody writes here, also after a refused save.
  const { app, state } = useOpened({ app: appNow, state: stateNow });
  const before = state?.kind === 'limited' ? { lines: state.lines ?? '', members: !!state.members } : { lines: '', members: false };
  const [people, setPeople] = useState(before.lines);
  const [members, setMembers] = useState(before.members);
  const [sure, setSure] = useState(false);
  // Members of the account can only sign in if Cloudflare itself is one of the login methods.
  const methods = useApi(['sign-in-methods', account.id], async () => (await get<{ type: string }[] | null>(`/accounts/${account.id}/access/identity_providers`)) ?? []);
  const canMembers = before.members || !!methods.data?.some((m) => m.type === 'cloudflare');
  const problem = peopleProblem(people, members);
  const changed = !app || people !== before.lines || members !== before.members;
  const save = useAction(async () => {
    const found = appAt(await now(), place), base = `/accounts/${account.id}/access/apps`, allowed = include(people, members);
    if (!app) {
      if (found) throw new Error('A sign-in was set up here in the meantime, so nothing was saved. Close this window to see it.');
      return call({ method: 'POST', path: base, body: newApp(name, place, allowed) });
    }
    const current = found?.id === app.id ? readSignIn(found) : undefined;
    if (current?.kind !== 'limited' || !current.policy || current.lines !== before.lines || !!current.members !== before.members) throw new Error('Who can sign in was changed elsewhere in the meantime, so nothing was saved. Close this window and open it again to see the new list.');
    return call({ method: 'PUT', path: `${base}/${enc(app.id)}/policies/${enc(current.policy.id!)}`, body: policyBody(current.policy, allowed) });
  }, { success: app ? 'List of people saved' : 'Sign-in turned on', refresh: [key], needs: NEEDS, inline: true, onDone: onClose });
  const ok = problem === null && changed && (!!app || !confirm || sure);
  return (
    <Dialog title={app ? 'Who can open it' : 'Require sign-in'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>{app ? 'Save list' : 'Require sign-in'}</Button></>}>
      <p className="muted">{title}: who opens it signs in first. People get a code by email, or use the login methods of your account.</p>
      <Field label="People who may open it" hint={people && problem ? <span className="wk-bad">{problem}</span> : 'One per line: an email address, or @example.com for everyone with such an address.'}>
        <textarea rows={4} value={people} placeholder={'@example.com\nguest@example.org'} spellCheck={false} onChange={(e) => setPeople(e.target.value)} />
      </Field>
      {canMembers && <label className="check"><input type="checkbox" checked={members} onChange={(e) => setMembers(e.target.checked)} /> All members of this Cloudflare account</label>}
      {!app && <div className="note-box"><Info size={16} /><div>{warning}</div></div>}
      {!app && confirm && <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {confirm}</label>}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

const PROGRAMS = 'Programs that call it, such as webhooks and apps, cannot sign in and stop working.';
const SOCKETS = 'WebSocket connections fail with error 403. If the Worker needs them, protect its hostname under Access instead.';
const Warning = ({ first, sockets = true }: { first: string; sockets?: boolean }) => <>{first} {PROGRAMS}{sockets && ` ${SOCKETS}`}</>;

/** Who can open a Worker. A rule for one hostname counts first, then the one for the Worker, then the one for all Workers. */
export function WorkerSignIn({ name, tag, hosts }: { name: string; tag?: string; hosts: string[] }) {
  const account = useAccount();
  const { key, now } = useApps();
  const whole: Place = { type: 'worker', worker_id: tag ?? '' };
  const expose = useAction(async () => {
    if (appAt(await now(), whole)) throw new Error('A rule for this Worker was made elsewhere in the meantime, so nothing was changed.');
    await call({ method: 'POST', path: `/accounts/${account.id}/access/apps`, body: openApp(`Public access for ${name}`, whole) });
  }, { success: `${name} is public now`, refresh: [key], needs: NEEDS });
  return (
    <SignInCard>
      {(apps) => {
        if (!tag) return <Empty title="Not available">Cloudflare did not say which ID this Worker has, so a sign-in cannot be set up here.</Empty>;
        const { own, ownOpen, all, allPreviews, previewsAsk } = rulesFor(apps, tag);
        const about = (app: AccessApp) => { const state = readSignIn(app); return state.kind === 'limited' ? ` for ${state.who}` : ''; };
        return (
          <>
            {all && !own && (
              <div className="setting">
                <div className="grow"><h3>All Workers of this account<Badge status="active" label="Sign-in needed" /></h3><p className="break">A rule for the whole account covers {name} too{about(all)}. You can change it on the page with all Workers.</p></div>
                <Button busy={expose.isPending} onClick={async () => {
                  if (await ask({ title: `Make ${name} public?`, body: `Everyone on the internet can open ${name} at once and without signing in, on all of its addresses. The other Workers stay as they are.`, action: 'Make public' })) expose.mutate();
                }}>Make this Worker public</Button>
              </div>
            )}
            <Protect
              apps={apps} place={whole} title="This Worker" name={`Access for ${name}`} about="No sign-in is needed. A sign-in covers all its domains, routes, its workers.dev address and its previews" covered={all && !own ? 'It has no rule of its own' : undefined} above={!!all}
              warning={<Warning first={`Everyone who is not on the list sees a sign-in page instead of ${name}, at once and on all of its addresses.`} />}
              off={all ? `The rule for all Workers applies to ${name} again.` : `Everyone on the internet can open ${name} at once, on all of its addresses.`}
            />
            <Protect
              apps={apps} place={{ type: 'preview_worker', worker_id: tag }} title="Only its previews" name={`Access for previews of ${name}`} about="No sign-in is needed for addresses of versions and branches that are not live"
              covered={own ? (ownOpen ? 'Public too, because the exception for this Worker covers them' : 'Covered by the rule for this Worker') : all ? 'Covered by the rule for all Workers' : allPreviews ? `A rule for the previews of all Workers covers them${about(allPreviews)}` : undefined} above={previewsAsk}
              warning={<Warning first="Everyone who is not on the list sees a sign-in page on the preview addresses. What is live stays public." />}
              off={previewsAsk ? 'The wider rule applies to its previews again.' : `Everyone who knows a preview address of ${name} can open it at once.`}
            />
            {appsForHosts(apps, hosts).map(({ app, uri }) => (
              <div key={app.id + uri} className="setting">
                <div className="grow"><h3 className="mono break">{uri}</h3><p className="break">Has a rule of its own, “{app.name ?? 'Application without a name'}”. It counts before the ones above.</p></div>
                <Button aria-label={`Open the rule for ${uri} in Access`} onClick={() => go('access', 'apps', app.id, 'policies')}>Open in Access</Button>
              </div>
            ))}
          </>
        );
      }}
    </SignInCard>
  );
}

/** For the whole account, opened from the list of Workers. */
export function AllWorkersSignIn({ count, onClose }: { count: number; onClose: () => void }) {
  const { query, apps } = useApps();
  return (
    <Dialog wide title="Sign-in for all Workers" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <p className="muted">One rule for every Worker of this account, also for the ones that you add later. To protect a single Worker, open it and choose Domains.</p>
      {!apps && notSetUp(query.error) ? <Empty title="Zero Trust is not set up yet" action={<Button onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}>Set up in Cloudflare <ArrowUpRight size={14} /></Button>}>Choose a team name and a plan in Cloudflare first, then come back and refresh.</Empty> : (
        <Async query={query} rows={2} bare needs={NEEDS}>
          {() => (
            <div className="ws-rules">
              <Protect
                apps={apps!} place={{ type: 'all_workers' }} title="All Workers" name="Access for all Workers" about="No sign-in is needed, unless a Worker has a rule of its own"
                warning={<Warning first={`All ${num(count)} Workers of this account ask for a sign-in at once, also the ones that serve your websites and APIs. You can make single Workers public again under Domains.`} />}
                confirm="Visitors of my websites may see a sign-in page"
                off="Every Worker without a rule of its own is open to everyone on the internet at once."
              />
              <Protect
                apps={apps!} place={{ type: 'all_preview_workers' }} title="Previews of all Workers" name="Access for all previews" about="Everyone who knows the address of a preview can open it"
                covered={appAt(apps!, { type: 'all_workers' }) ? 'Covered by the rule for all Workers' : undefined}
                warning={<Warning first="Everyone who is not on the list sees a sign-in page on preview addresses. What is live stays as it is." />}
                off="Everyone who knows the address of a preview can open it at once."
              />
            </div>
          )}
        </Async>
      )}
    </Dialog>
  );
}

/** Previews of a Pages project have addresses of their own below it. */
export function PreviewSignIn({ project, host }: { project: string; host: string }) {
  return (
    <SignInCard title="Sign-in for previews">
      {(apps) => (
        <>
          <Protect
            apps={apps} place={{ type: 'public', uri: `*.${host}` }} title="All previews" name={`Previews of ${project}`} about="Everyone who knows the address of a preview can open it"
            warning={<Warning sockets={false} first={`Everyone who is not on the list sees a sign-in page on addresses below ${host}. The live site on ${host} and on your own domains stays public.`} />}
            off={`Everyone who knows the address of a preview of ${project} can open it at once.`}
          />
          <p className="s-none small muted">This covers every address like <span className="mono break">branch.{host}</span>. It does not cover the live site.</p>
        </>
      )}
    </SignInCard>
  );
}
