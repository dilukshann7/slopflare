import { Activity, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { siteRules, webAnalytics as SITES } from '../data/insight';
import { useAccount, useZones } from '../lib/account';
import { call, enc, useAction } from '../lib/api';
import { useKept } from '../lib/kept';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { FIRST_VIEW, hostProblem, siteName, wayBody, wayOf, WAYS, zoneOf, type View, type Way } from '../lib/rum';
import { ask, Async, Button, Card, Empty, Field, Page } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { Choices } from '../ui/steps';
import { Code, confirmWord, EditDialog, Setting } from './media-parts';
import type { ItemProps } from './registry';

const LIST = ['web-analytics', SITES.id], NEEDS = 'Account Settings';
export const useSites = () => useResource(SITES).query;

export type Change = (next: Partial<View>) => void;
/** What is looked at stays while other parts and pages are open. */
export function useView(): readonly [View, Change] {
  const account = useAccount();
  const [view, set] = useKept<View>(['web-view', account.id], FIRST_VIEW);
  return [view, (next) => set((old) => ({ ...old, ...next }))];
}

/* ---------- A new site ---------- */

export function AddSite() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add site</Button>{open && <NewSite onClose={() => setOpen(false)} />}</>;
}

function NewSite({ onClose }: { onClose: () => void }) {
  const account = useAccount(), { query, key, reload } = useResource(SITES), zones = useZones();
  const [kind, setKind] = useState<'zone' | 'host'>('zone'), [zone, setZone] = useState(''), [host, setHost] = useState('');
  const free = zones.data?.filter((z) => !query.data?.rows.some((s) => zoneOf(s) === z.id)) ?? [];
  return (
    <EditDialog
      title="Add site" action="Add site" needs={NEEDS} success="Site added" refresh={[key]} onClose={onClose}
      problem={() => (kind === 'host' ? hostProblem(host) : zone ? null : 'Choose a domain.')}
      body={() => (kind === 'host' ? { host: host.trim().toLowerCase() } : { zone_tag: zone, auto_install: true })}
      save={async (body) => {
        const { rows } = await reload(), name = body.host ?? zones.data?.find((z) => z.id === body.zone_tag)?.name;
        if (rows.some((s) => siteName(s) === name)) throw new Error(`${name} is already in the list.`);
        const { result } = await call<Row>({ method: 'POST', path: `/accounts/${account.id}/rum/site_info`, body });
        onClose();
        if (result?.site_tag) go(...LIST, result.site_tag);
      }}
    >
      <Choices label="What do you want to measure?" value={kind} onChange={setKind} options={[['zone', 'A domain of this account', 'Cloudflare adds the code to its pages.'], ['host', 'Another website', 'You add a line of code to its pages. Up to 10 of these.']]} />
      {kind === 'zone' ? (
        <Field label="Domain" hint={zones.error ? `Could not load your domains: ${zones.error.message}` : zones.data && !free.length ? 'All domains of this account are in the list already.' : 'Only pages that go through Cloudflare are measured. You can leave out visitors from the EU afterwards.'}>
          <select value={zone} onChange={(e) => setZone(e.target.value)}><option value="">{zones.isLoading ? 'Loading' : 'Choose one'}</option>{free.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
        </Field>
      ) : <Field label="Hostname"><input value={host} placeholder="www.example.com" spellCheck={false} onChange={(e) => setHost(e.target.value)} /></Field>}
    </EditDialog>
  );
}

/* ---------- One site ---------- */

export function SitePage({ id }: ItemProps) {
  const { query } = useResource(SITES), site = query.data?.rows.find((r) => r.site_tag === id), [, setView] = useView();
  return (
    <Page title={site ? siteName(site) : undefined} back={{ label: 'Web Analytics sites', onClick: () => go(...LIST) }} sub={site && (WAYS.find(([way]) => way === wayOf(site))![1])}
      actions={site && <Button kind="primary" onClick={() => { setView({ site: id, filters: [] }); go('web-analytics', 'visits'); }}><Activity size={15} /> See its visits</Button>}>
      <Async query={query} needs={NEEDS}>
        {() => (site ? <Site site={site} /> : <Card><Empty title="This site is no longer measured">It may have been deleted since the list was loaded.</Empty></Card>)}
      </Async>
    </Page>
  );
}

function Site({ site }: { site: Row }) {
  const account = useAccount(), { key } = useResource(SITES), [editing, setEditing] = useState(false), name = siteName(site), way = wayOf(site), zone = zoneOf(site);
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/rum/site_info/${enc(site.site_tag)}` }), { success: 'Site deleted', refresh: [key], needs: NEEDS, onDone: () => leave([...LIST, site.site_tag], ...LIST) });
  return (
    <div className="stack">
      <Card title="How it is measured">
        <Setting title={zone ? 'The code' : 'Hostname'} action={<Button onClick={() => setEditing(true)}>Change</Button>}>
          {zone ? <>{WAYS.find(([w]) => w === way)![1]}.{way === 'auto' && ' Cloudflare does not say here whether visitors from the EU are left out.'}</> : name}
        </Setting>
      </Card>
      {way === 'manual' && site.snippet && <Card title="Add this code to your pages" pad><div className="stack tight"><p className="muted">Put it before the closing body tag of every page. The first visits appear some minutes later.</p><Code label="Code" text={site.snippet} /></div></Card>}
      {zone && way !== 'off' && <ResourceCard def={siteRules(site)} parent={site} refresh={[key]} />}
      <Card title="Delete">
        <Setting title="Delete this site" action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the site ${name}?`, body: 'Its visits are no longer counted, and you cannot see its figures here any more.', action: 'Delete site', typeToConfirm: confirmWord(name) })) remove.mutate(); }}><Trash2 size={14} /> Delete site</Button>}>Only the measuring ends. The website itself stays as it is.</Setting>
      </Card>
      {editing && (zone ? <ChangeWay site={site} onClose={() => setEditing(false)} /> : <ChangeHost site={site} onClose={() => setEditing(false)} />)}
    </div>
  );
}

/** Stops if somebody changed the site elsewhere after it was shown. */
function useSave(seen: Row) {
  const account = useAccount(), { reload } = useResource(SITES);
  return async (body: Row) => {
    const now = (await reload()).rows.find((r) => r.site_tag === seen.site_tag);
    if (!now) throw new Error('This site no longer exists. It may have been deleted elsewhere.');
    if (wayOf(now) !== wayOf(seen) || siteName(now) !== siteName(seen)) throw new Error('This site was changed elsewhere after you opened it. Close this window and look at it again.');
    await call({ method: 'PUT', path: `/accounts/${account.id}/rum/site_info/${enc(seen.site_tag)}`, body });
  };
}

function ChangeWay({ site: given, onClose }: { site: Row; onClose: () => void }) {
  // As it was when the form opened. The list is loaded again meanwhile.
  const [site] = useState(given), { key } = useResource(SITES), save = useSave(site), now = wayOf(site);
  // Which of the two automatic ways is in use is not known, so none of them is marked.
  const [way, setWay] = useState<Way | ''>(now === 'auto' ? '' : now);
  return (
    <EditDialog
      title={`Measure ${siteName(site)}`} action="Save" wide needs={NEEDS} success="Changes saved. They can take some minutes" refresh={[key]} onClose={onClose}
      problem={() => (way ? null : 'Choose one of them.')} body={() => (way === now ? null : wayBody(site, way as Way))} save={save}
      sure={async () => way === 'auto' || way === 'lite' || ask({ title: way === 'off' ? 'Stop measuring this site?' : 'Add the code yourself?', body: way === 'off' ? 'Visits and page speed are not counted from then on. What happens meanwhile cannot be counted later.' : 'Cloudflare no longer adds the code. Until it is on your pages, nothing is counted.', action: way === 'off' ? 'Stop measuring' : 'Save', safe: way !== 'off' })}
    >
      {now === 'auto' && <p className="muted">Cloudflare adds the code now. It does not say whether visitors from the EU are left out, so choose what you want.</p>}
      <Choices label="How should it be measured?" value={way as Way} onChange={setWay} options={WAYS} />
      <p className="muted small">“EU” also covers the other countries of the EEA, the United Kingdom and Switzerland.</p>
    </EditDialog>
  );
}

function ChangeHost({ site: given, onClose }: { site: Row; onClose: () => void }) {
  const [site] = useState(given), { key } = useResource(SITES), save = useSave(site), [host, setHost] = useState(siteName(site));
  return (
    <EditDialog title={`Edit ${siteName(site)}`} action="Save" needs={NEEDS} success="Changes saved" refresh={[key]} onClose={onClose} problem={() => hostProblem(host)} body={() => (host.trim().toLowerCase() === siteName(site) ? null : { host: host.trim().toLowerCase(), auto_install: false })} save={save}>
      <Field label="Hostname" hint="Visits of other hostnames are not counted. The code stays the same."><input value={host} spellCheck={false} onChange={(e) => setHost(e.target.value)} /></Field>
    </EditDialog>
  );
}
