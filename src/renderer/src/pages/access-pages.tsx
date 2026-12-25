import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Info, KeyRound, LogOut, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { PAGE_KINDS, PAGES } from '../data/trust';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explain, get, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { assign, contrast, DESIGN, designBody, designProblem, intervalProblem, isKind, KINDS, ownAddress, pageProblem, preview, rotateText, sameDesign, sessionApps, showsPages, STARTER, VARIABLES, type BlockPage, type Checked, type Design, type Finding, type Keys, type Kind, type Session } from '../lib/login-pages';
import { organizationKey, organizationPath, useOrganization, type Organization } from '../lib/organization';
import { changedSince, editBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { permissionName } from '../lib/token';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, FormError, Page, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import './trust.css';

const def = (id: string) => SECTIONS.access.find((r) => r.id === id)!;
const APPS = def('apps');
const LISTED = def('block-pages');
const USERS = def('users');
const ORGANIZATION = 'Access: Organizations, Identity Providers, and Groups';
const plural = (n: number, noun: string) => `${num(n)} ${noun}${n === 1 ? '' : 's'}`;
const zeroTrust = (path = '') => bridge.openExternal(`https://one.dash.cloudflare.com/${path && `?to=/:account/${path}`}`);

/** An item of Access that has a page of its own. */
export function AccessItem({ part, id }: { part: 'block-pages' | 'users'; id: string }) {
  return part === 'users' ? <Person id={id} /> : <EditPage key={id} id={id} />;
}

/* ---------- Block pages ---------- */

export const AddPage = () => <Button kind="primary" onClick={() => go('access', 'block-pages', 'new')}><Plus size={15} /> Add page</Button>;

/** Shows HTML of somebody else. The empty sandbox forbids scripts, forms, popups and access to the app. */
const Preview = ({ html, filled }: { html: string; filled: boolean }) => <iframe className="trust-frame" title="Preview" sandbox="" tabIndex={-1} srcDoc={preview(html, filled)} />;

function EditPage({ id }: { id: string }) {
  const account = useAccount();
  const adding = id === 'new';
  const list = useResource(LISTED);
  const page = useApi(['block-page', account.id, id], () => get<BlockPage>(`/accounts/${account.id}/access/custom_pages/${enc(id)}`), { enabled: !adding });
  const back = { label: 'Block pages', onClick: () => go('access', 'block-pages') };
  if (adding) return <PageForm back={back} others={(list.query.data?.rows ?? []) as BlockPage[]} />;
  if (page.data && list.query.data) return <PageForm key={page.data.uid} back={back} page={page.data} others={(list.query.data.rows as BlockPage[]).filter((p) => p.uid !== id)} />;
  const failed = page.error ? page : list.query;
  return <Page title={failed.error ? 'Block page' : '\u00a0'} back={back}>{failed.error ? <ErrorBox error={failed.error} retry={() => failed.refetch()} bare needs={PAGES} /> : <Card><Async query={page}>{() => null}</Async></Card>}</Page>;
}

function PageForm({ page: opened, others, back }: { page?: BlockPage; others: BlockPage[]; back: { label: string; onClick: () => void } }) {
  const account = useAccount();
  const client = useQueryClient();
  const [page, setPage] = useState(opened);
  const [name, setName] = useState(opened?.name ?? '');
  const [kind, setKind] = useState<string>(opened?.type ?? 'identity_denied');
  const [html, setHtml] = useState(opened?.custom_html ?? STARTER);
  const [found, setFound] = useState<{ errors: Finding[]; warnings: Finding[] }>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const { key } = useResource(LISTED);
  const path = `/accounts/${account.id}/access/custom_pages`;
  const editable = isKind(kind);
  // Cloudflare fills in values only on pages that carry the version of its rules.
  const filled = !page || !!page.contract_version;
  const dirty = page ? name !== page.name || html !== (page.custom_html ?? '') : !!name || html !== STARTER;
  const latest = useRef(dirty);
  latest.current = dirty;
  const question = { title: page ? `Leave ${page.name} without saving?` : 'Leave without adding the page?', body: 'What you wrote here is lost.', action: 'Leave' };
  useLeaveGuard(() => latest.current, question, { ...question, title: 'Close without saving?' });

  const save = useAction(async () => {
    setFound(undefined);
    if (page) {
      const now = await get<BlockPage>(`${path}/${enc(page.uid)}`);
      if (now.name !== page.name || now.custom_html !== page.custom_html) throw new Error(`${page.name} was changed elsewhere after you opened it. Copy your text, then open the page again.`);
    }
    let version = page?.contract_version || undefined;
    if (filled) {
      const { result } = await call<Checked>({ method: 'POST', path: `${path}/validate`, body: { template: html, type: kind, ...(version ? { version } : {}) } });
      const { errors = [], warnings = [] } = result ?? {};
      setFound({ errors, warnings });
      if (errors.length) throw new Error('Cloudflare does not accept this page yet. The reasons are below the text.');
      version ??= result?.version;
      if (!version) throw new Error('Cloudflare did not say which version of its rules this page follows, so nothing was saved.');
    }
    const body = { name: name.trim(), type: kind, custom_html: html, ...(version ? { contract_version: version } : {}) };
    const { result } = await call<BlockPage>(page ? { method: 'PUT', path: `${path}/${enc(page.uid)}`, body } : { method: 'POST', path, body });
    const uid = result?.uid ?? page?.uid;
    latest.current = false;
    void client.invalidateQueries({ queryKey: key });
    if (!page) return uid ? go('access', 'block-pages', uid) : go('access', 'block-pages');
    client.setQueryData(['block-page', account.id, page.uid], { ...page, ...body });
    setPage({ ...page, ...body });
    setName(body.name);
  }, { success: page ? 'Page saved' : 'Page added', inline: true, needs: PAGES });
  const submit = () => {
    setAttempt((n) => n + 1);
    const problem = filled ? pageProblem({ name, html }, others) : pageProblem({ name, html: html.trim() && 'as it is' }, others);
    setError(problem ?? undefined);
    if (!problem) save.mutate();
  };
  const { remove, dialog } = useRemovePage(page, () => { latest.current = false; });
  const title = page?.name ?? 'Add a block page';
  return (
    <Page back={back} title={title} sub={page ? PAGE_KINDS[page.type] : 'People see it when Access does not let them in.'} actions={page && editable && <Button busy={remove.isPending} onClick={() => remove.mutate()}><Trash2 size={14} /> Delete</Button>}>
      {!editable && <div className="note-box"><Info size={16} /><div>This page needs parts that only Cloudflare can check, so it is read-only here. <button className="link go" onClick={() => zeroTrust('settings/custom_pages')}>Change it in Cloudflare</button></div></div>}
      <div className="trust-editor">
        <Card title="Page" pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <fieldset disabled={!editable || save.isPending} className="stack trust-fields">
              <Field label="Name"><input value={name} placeholder="No access to this application" autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
              {!page && <Field label="Shown to" hint={KINDS.find(([k]) => k === kind)?.[2]}><select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setFound(undefined); }}>{KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></Field>}
              <Field label="HTML" hint={filled ? undefined : 'This page is of the older kind: Cloudflare shows it exactly as it is and fills nothing in.'}><textarea rows={20} spellCheck={false} value={html} onChange={(e) => setHtml(e.target.value)} /></Field>
            </fieldset>
            {found && [...found.errors.map((f) => [f, true] as const), ...found.warnings.map((f) => [f, false] as const)].map(([f, bad], i) => <div key={i} className={bad ? 'trust-warn bad' : 'trust-warn'}>{bad ? <CircleAlert size={16} /> : <TriangleAlert size={16} />}<div>{f.message}</div></div>)}
            <FormError error={error ?? save.error} attempt={attempt} />
            {editable && <div className="row wrap between"><span className="small muted">{page?.app_count ? 'A change shows at once in every application with this page.' : 'No application shows this page before you choose it there.'}</span><Button type="submit" kind="primary" busy={save.isPending} disabled={!!page && !dirty}>{page ? 'Save page' : 'Add page'}</Button></div>}
          </form>
        </Card>
        <Card title="Preview" pad>
          <Preview html={html} filled={filled} />
          <p className="small muted trust-under">About what people see{filled && ', with made-up values. Of a condition, every part is shown'}. Pictures and fonts from other addresses stay empty here.</p>
          {filled && (
            <dl className="trust-values">{VARIABLES.map(([v, meaning]) => <div key={v}><dt className="mono">{`{{ ${v} }}`}</dt><dd>{meaning}<CopyButton text={`{{ ${v} }}`} label={`Copy ${v}`} /></dd></div>)}</dl>
          )}
        </Card>
      </div>
      {page && editable && <Shown page={page} all={[page, ...others]} />}
      {dialog}
    </Page>
  );
}

/** Which applications show a page, and which page the others show. */
function Shown({ page, all }: { page: BlockPage; all: BlockPage[] }) {
  const account = useAccount();
  const { key, query } = useResource(APPS);
  const pages = useResource(LISTED);
  const organization = useOrganization();
  const standard = organization.data?.custom_pages?.[page.type] || undefined;
  const nameOf = (uid?: string) => (uid ? (all.find((p) => p.uid === uid)?.name ?? 'Another page') : 'Page of Cloudflare');
  const own = (app: Row) => (app.custom_pages as string[] | undefined)?.find((uid) => all.find((p) => p.uid === uid)?.type === page.type);
  const refresh = [key, pages.key, organizationKey(account.id)];

  const choose = useAction(async ({ app, use }: { app: Row; use: boolean }) => {
    const path = `/accounts/${account.id}/access/apps/${enc(app.id)}`;
    const now = await get<Row>(path);
    if (!APPS.edit!.when!(now)) throw new Error(`${app.name} provisions users. Change it in Cloudflare.`);
    if (changedSince(app, now, {}, { keep: ['custom_pages'] })) throw new Error(`The pages of ${app.name} were changed elsewhere. The list is loaded again, so look at it first.`);
    // The rest of the application is sent back as it is, because the request replaces it.
    const body = APPS.edit!.prepare!(editBody([], {}, now, APPS.edit!), { row: now, picked: {} }) as Row;
    await call({ method: 'PUT', path, body: { ...body, custom_pages: assign(now.custom_pages, page, all, use) } });
  }, { success: ({ app, use }) => (use ? `${app.name} shows this page` : `${app.name} no longer shows this page`), refresh, needs: APPS.needs });

  const everywhere = useAction(async ({ on, before: seen }: { on: boolean; /** What the question named. */ before?: string }) => {
    const path = organizationPath(account.id);
    const { [page.type]: before, ...rest } = (await get<Organization>(path)).custom_pages ?? {};
    if ((before || undefined) !== seen) throw new Error('This was changed elsewhere. The page is loaded again, so look at it first.');
    await call({ method: 'PATCH', path, body: { custom_pages: on ? { ...rest, [page.type]: page.uid } : rest } });
    const after = (await get<Organization>(path)).custom_pages ?? {};
    if ((after[page.type] === page.uid) !== on || Object.keys(rest).some((k) => after[k] !== rest[k])) throw new Error('Cloudflare did not save this as you chose. Set the page for all applications in Cloudflare.');
  }, { success: ({ on }) => (on ? 'All other applications show this page' : 'The page is no longer shown everywhere'), refresh, needs: ORGANIZATION });
  const askEverywhere = async (on: boolean) => {
    const yes = await ask(on
      ? { title: 'Show this page in all applications?', body: `Every application without a page of its own shows it to people who are blocked${standard ? `, instead of ${nameOf(standard)}` : ''}.`, action: 'Show everywhere', safe: true }
      : { title: 'Stop showing this page everywhere?', body: 'Applications without a page of their own show the page of Cloudflare again.', action: 'Stop showing', safe: true });
    if (yes) everywhere.mutate({ on, before: standard });
  };
  return (
    <Card title="Where it is shown">
      {organization.error && !organization.data && <p className="trust-line small muted">Slopflare could not check which page applications without a page of their own show. {organization.error.denied ? <>For that, your token needs the permission {permissionName(ORGANIZATION)}.</> : organization.error.message}</p>}
      {organization.data && (
        <div className="row between trust-line">
          <div><div>In all applications that have no page of their own</div><div className="small muted">{standard === page.uid ? 'Yes, this page.' : `Now: ${nameOf(standard)}.`}</div></div>
          <Switch label="Show in all applications that have no page of their own" checked={standard === page.uid} disabled={everywhere.isPending} onChange={askEverywhere} />
        </div>
      )}
      <Async query={query} needs={APPS.needs}>
        {({ rows }) => {
          const apps = rows.filter((app) => showsPages(app) || app.custom_pages?.includes(page.uid));
          return !apps.length ? <Empty title="No application can show it yet">Add an application under Applications first.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Application</th><th>Shows now</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{apps.map((app) => {
                  const now = own(app), here = now === page.uid, away = ownAddress(app, page.type), busy = choose.isPending && choose.variables.app.id === app.id;
                  return (
                    <tr key={app.id}>
                      <td><div className="cell">{app.name}</div><div className="mono faint cell">{app.domain || '\u00a0'}</div></td>
                      <td><div className="cell">{away ? `Sends people to ${away}` : here ? 'This page' : now ? nameOf(now) : standard ? `${nameOf(standard)}, like all others` : organization.data ? 'Page of Cloudflare' : 'No page of its own'}</div></td>
                      <td className="end">{away && !here ? <Button onClick={() => zeroTrust('apps')} aria-label={`Change ${app.name} in Cloudflare`}>Change in Cloudflare</Button> : <Button busy={busy} disabled={choose.isPending} aria-label={here ? `Stop using it for ${app.name}` : `Use it for ${app.name}`} onClick={() => choose.mutate({ app, use: !here })}>{here ? 'Stop using' : 'Use here'}</Button>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          );
        }}
      </Async>
    </Card>
  );
}

/** Cloudflare asks to take a page out of every application first, so this looks who still uses it. */
function useRemovePage(page: BlockPage | undefined, /** What was typed into its form is lost with it. */ onGone: () => void) {
  const account = useAccount();
  const list = useResource(LISTED);
  const apps = useResource(APPS);
  const [used, setUsed] = useState<string[]>();
  const remove = useAction(async () => {
    if (!page) return;
    // Each of the two lists has a permission of its own.
    const blind = (needs: string) => (e: unknown): never => { throw new Error(`Slopflare could not check where this page is used, so nothing was deleted. ${explain(e, `${needs} Read`)}`, { cause: e }); };
    const [{ rows }, organization] = await Promise.all([apps.reload().catch(blind(APPS.needs!)), get<Organization>(organizationPath(account.id)).catch(blind(ORGANIZATION))]);
    const using = [...rows.filter((app) => app.custom_pages?.includes(page.uid)).map((app) => String(app.name)), ...(Object.values(organization.custom_pages ?? {}).includes(page.uid) ? ['All applications that have no page of their own'] : [])];
    if (using.length) return setUsed(using);
    if (!(await ask({ title: `Delete ${page.name}?`, body: 'No application shows this page. Its text is lost, so copy it first if you may need it again.', action: 'Delete page' }))) return;
    await call({ method: 'DELETE', path: `/accounts/${account.id}/access/custom_pages/${enc(page.uid)}` });
    toast.ok('Page deleted');
    onGone();
    leave(['access', 'block-pages', page.uid], 'access', 'block-pages');
  }, { refresh: [list.key], needs: PAGES });
  const dialog = used && (
    <Dialog title={`${page!.name} is still in use`} onClose={() => setUsed(undefined)} footer={<Button kind="primary" onClick={() => setUsed(undefined)}>Close</Button>}>
      <p className="muted">These applications show this page. Stop using it there first, then delete it.</p>
      <ul className="trust-list">{used.map((name) => <li key={name}>{name}</li>)}</ul>
    </Dialog>
  );
  return { remove, dialog };
}

/* ---------- The look of the login page ---------- */

const LABELS: Record<keyof Design, [label: string, placeholder: string, hint?: string]> = {
  header_text: ['Text at the top', 'Sign in to Example'],
  footer_text: ['Text at the bottom', 'Problems? Write to it@example.com'],
  logo_path: ['Address of the logo', 'https://example.com/logo.png', 'Everybody has to be able to load this picture without signing in.'],
  background_color: ['Background color', '#1f3a5f'],
  text_color: ['Text color', '#ffffff'],
};

export function LoginLook() {
  const { data } = useOrganization();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const look = data.login_design;
  const set = DESIGN.filter((k) => look?.[k]);
  return (
    <section className="card extra-line">
      <span className="muted">Look of the sign-in page</span>
      <span>{set.length ? set.map((k, i) => (i ? LABELS[k][0].toLowerCase() : LABELS[k][0])).join(', ') : 'As Cloudflare made it'}</span>
      <span className="end"><Button onClick={() => setOpen(true)}>Change the look</Button></span>
      {open && <LookDialog look={look} name={data.name} onClose={() => setOpen(false)} />}
    </section>
  );
}

function LookDialog({ look: given, name, onClose }: { look?: Row; name?: string; onClose: () => void }) {
  const account = useAccount();
  // As it was when the window opened. It is loaded again meanwhile, and the entered values belong to the old one.
  const [look] = useState(given);
  const [form, setForm] = useState<Design>(() => Object.fromEntries(DESIGN.map((k) => [k, look?.[k] ?? ''])));
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const path = organizationPath(account.id);
  const save = useAction(async () => {
    const now = await get<Organization>(path);
    if (!sameDesign(now.login_design, look)) throw new Error('The look was changed elsewhere after you opened this. Close this window and open it again.');
    const login_design = designBody(now.login_design, form);
    await call({ method: 'PATCH', path, body: { login_design } });
    if (!sameDesign((await get<Organization>(path)).login_design, login_design)) throw new Error('Cloudflare did not save everything as you entered it. Close this window and look at what is there now.');
  }, { success: 'Look saved', refresh: [organizationKey(account.id)], needs: ORGANIZATION, inline: true, onDone: onClose });
  const submit = () => {
    // An old value that Cloudflare took once is no reason to refuse the others.
    const wrong = designProblem(Object.fromEntries(DESIGN.filter((k) => form[k] !== (look?.[k] ?? '')).map((k) => [k, form[k]])));
    setAttempt((n) => n + 1);
    setProblem(wrong);
    if (wrong) return;
    if (sameDesign(look, designBody(look, form))) return onClose();
    save.mutate();
  };
  const back = /^#[0-9a-f]{6}$/i.test(form.background_color ?? '') ? form.background_color! : undefined, ink = /^#[0-9a-f]{6}$/i.test(form.text_color ?? '') ? form.text_color! : undefined;
  return (
    <Dialog wide title="Look of the sign-in page" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save look</Button></>}>
      <div className="trust-look">
        <div className="stack">
          {(Object.keys(LABELS) as (keyof Design)[]).map((k) => {
            const [label, placeholder, hint] = LABELS[k];
            const colour = k.endsWith('color');
            return (
              <Field key={k} label={`${label} (optional)`} hint={hint}>
                <span className="row">
                  <input value={form[k]} placeholder={placeholder} spellCheck={!colour && k !== 'logo_path'} autoComplete="off" onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                  {colour && <span className="trust-swatch" style={{ background: k === 'text_color' ? ink : back }} />}
                </span>
              </Field>
            );
          })}
        </div>
        <div className="stack tight">
          <span className="muted small">Preview</span>
          <div className="trust-login" style={{ background: back, color: ink }}>
            {form.logo_path && <span className="small">Logo</span>}
            <b>{form.header_text || name || 'Sign in'}</b>
            <span className="trust-choice">Ways to sign in</span>
            <span className="small">{form.footer_text}</span>
          </div>
          <span className="small muted">Cloudflare may arrange it differently. The logo is not loaded here.</span>
          {back && ink && contrast(back, ink) < 4.5 && <div className="trust-warn"><TriangleAlert size={16} /><div>These two colors are close to each other, so the text is hard to read.</div></div>}
        </div>
      </div>
      <p className="muted small">Everybody who signs in to one of your applications sees this.</p>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Signing keys ---------- */

export function SigningKeys() {
  const account = useAccount();
  const organization = useOrganization();
  const path = `/accounts/${account.id}/access/keys`;
  const key = ['access-keys', account.id];
  const query = useApi(key, () => get<Keys>(path));
  const [editing, setEditing] = useState(false);
  const rotate = useAction(() => call({ method: 'POST', path: `${path}/rotate` }), { success: 'Keys changed', refresh: [key], needs: ORGANIZATION });
  const start = async () => {
    const yes = await ask({ title: 'Change the signing keys now?', body: <>{rotateText(query.data, organization.data?.auth_domain).split('\n\n').map((text) => <p key={text} className="trust-para">{text}</p>)}</>, action: 'Change keys' });
    if (yes) rotate.mutate();
  };
  return (
    <Card title="Signing keys" actions={query.data && <><Button onClick={() => setEditing(true)}>Change how often</Button><Button busy={rotate.isPending} onClick={start}><KeyRound size={14} /> Change keys now</Button></>}>
      <Async query={query} rows={1} needs={ORGANIZATION}>
        {(keys) => (
          <div className="trust-facts">
            <div><span className="muted">Last change</span><span title={dateTime(keys.last_key_rotation_at)}>{ago(keys.last_key_rotation_at)}</span></div>
            <div><span className="muted">Next change</span><span>{keys.days_until_next_rotation === undefined ? dash : `In ${plural(Math.round(keys.days_until_next_rotation), 'day')}`}</span></div>
            <div><span className="muted">How often</span><span>{keys.key_rotation_interval_days ? `Every ${plural(keys.key_rotation_interval_days, 'day')}` : dash}</span></div>
            <p className="small muted">Access signs the pass of everybody who signs in with these keys. Your own servers can check it, so that nobody gets around Access.</p>
          </div>
        )}
      </Async>
      {editing && query.data && <IntervalDialog keys={query.data} path={path} queryKey={key} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function IntervalDialog({ keys: given, path, queryKey, onClose }: { keys: Keys; path: string; queryKey: string[]; onClose: () => void }) {
  const [keys] = useState(given);
  const [days, setDays] = useState(String(keys.key_rotation_interval_days ?? ''));
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const save = useAction(() => call({ method: 'PUT', path, body: { key_rotation_interval_days: Number(days) } }), { success: 'Changes saved', refresh: [queryKey], needs: ORGANIZATION, inline: true, onDone: onClose });
  const submit = () => {
    const wrong = intervalProblem(days);
    setAttempt((n) => n + 1);
    setProblem(wrong);
    if (wrong) return;
    if (Number(days) === keys.key_rotation_interval_days) return onClose();
    save.mutate();
  };
  return (
    <Dialog title="How often the keys change" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save</Button></>}>
      <Field label="Days between two changes" hint="From 21 to 365. Each time, servers that keep a copy of the key need the new one within 7 days."><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- One person ---------- */

function Person({ id }: { id: string }) {
  const account = useAccount();
  const { key, query } = useResource(USERS);
  const person = query.data?.rows.find((r) => r.id === id);
  const sessions = useApi(['access-sessions', account.id, id], async () => (await get<Session[] | null>(`/accounts/${account.id}/access/users/${enc(id)}/active_sessions`)) ?? []);
  const [ending, setEnding] = useState(false);
  const back = { label: 'Users', onClick: () => go('access', 'users') };
  if (!person) return <Page title={query.data ? 'User' : '\u00a0'} back={back}><Async query={query} bare needs={USERS.needs}>{() => <Card><Empty title="This user is not in the list">They may have been removed since the list was loaded.</Empty></Card>}</Async></Page>;
  return (
    <Page back={back} title={person.name || person.email} sub={person.name ? person.email : undefined} actions={<Button onClick={() => setEnding(true)}><LogOut size={14} /> Sign out everywhere</Button>}>
      <Card title="Sign-ins that are still valid">
        <Async query={sessions} rows={2} needs={USERS.needs}>
          {(list) => !list.length ? <Empty title="Not signed in anywhere">{person.last_successful_login ? `The last sign-in was ${ago(person.last_successful_login)}.` : 'This person has not signed in yet.'}</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Applications</th><th>Signed in</th><th>Valid until</th></tr></thead>
                <tbody>{list.map((s, i) => <tr key={i}><td>{sessionApps(s).join(', ') || dash}</td><td className="muted">{time(s.metadata?.iat)}</td><td className="muted">{time(s.expiration ?? s.metadata?.expires)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      <Card title="About this person">
        <div className="trust-facts">
          <div><span className="muted">Last sign-in</span><span>{person.last_successful_login ? dateTime(person.last_successful_login) : dash}</span></div>
          <div><span className="muted">Uses a seat for Access</span><span>{person.access_seat ? 'Yes' : 'No'}</span></div>
          <div><span className="muted">Uses a seat for Gateway</span><span>{person.gateway_seat ? 'Yes' : 'No'}</span></div>
        </div>
      </Card>
      {ending && <EndDialog email={person.email} refresh={[key, ['access-sessions', account.id, id]]} onClose={() => setEnding(false)} />}
    </Page>
  );
}

const time = (seconds?: number) => (seconds ? dateTime(new Date(seconds * 1000).toISOString()) : dash);

function EndDialog({ email, refresh, onClose }: { email: string; refresh: (string | null | unknown)[][]; onClose: () => void }) {
  const account = useAccount();
  const [devices, setDevices] = useState(false);
  const end = useAction(async () => {
    const { result } = await call<boolean>({ method: 'POST', path: `${organizationPath(account.id)}/revoke_user`, body: { email, ...(devices ? { devices: true } : {}) } });
    if ((result as unknown) === false) throw new Error('Cloudflare did not end the sessions of this person. Try it again.');
  }, { success: `${email} is signed out everywhere`, refresh, needs: ORGANIZATION, inline: true, onDone: onClose });
  return (
    <Dialog title={`Sign out ${email} everywhere?`} stay={end.isPending} onClose={() => { if (!end.isPending) onClose(); }} onSubmit={() => end.mutate()} footer={<><Button disabled={end.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" busy={end.isPending}>Sign out</Button></>}>
      <p className="muted">This person has to sign in again in every application. Unsaved work there can be lost.</p>
      <div className="trust-warn"><TriangleAlert size={16} /><div>They can sign in again after about a minute, as long as a policy lets them in. To keep somebody out, block their account at your login method first, or change the policies.</div></div>
      <div className="row between"><div><div>Also disconnect their devices</div><div className="small muted">Every device of this person has to join your organization again before it reaches private networks.</div></div><Switch label="Also disconnect their devices" checked={devices} onChange={setDevices} /></div>
      <FormError error={end.error} />
    </Dialog>
  );
}
