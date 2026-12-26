import { CircleCheck, Eye, KeyRound, MapPin, Pencil, ServerCog, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, copy, enc, get, useAction, useApi } from '../lib/api';
import { ANALYTICS, deltaNote } from '../lib/data-metrics';
import { withFilter, type Filter } from '../lib/filters';
import { ago, dash, dateTime, num } from '../lib/format';
import { useKept } from '../lib/kept';
import { leave } from '../lib/leave';
import { course, pct, pointNames, pointNote, rangeOf, share, split, type Range, type RangeId } from '../lib/ranges';
import { changedSince, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { actionProblem, CLEARANCE, countOf, EVENTS, foreignHosts, formCode, hostsProblem, KEEP, LANGUAGES, MODES, modeName, places, refusalName, serverCode, SOLVED, widgetBody, type Language, type Look, type Widget } from '../lib/turnstile';
import { comparable, FILTERS, loadAddresses, loadAll, loadLimits, loadLists, loadWidget, periods, type Listed, type ListId } from '../lib/turnstile-figures';
import { change } from '../lib/worker';
import { browserName, networkName, placeName, systemName } from '../lib/zone-names';
import { nearest } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Figures, RangePicker } from '../ui/figures';
import { Filters } from '../ui/filters';
import { ask, Async, Button, Card, CopyButton, Empty, Field, Page, Segmented, Tabs } from '../ui/kit';
import { RevealDialog, useResource, type MoreColumn, type Revealed } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { Choices } from '../ui/steps';
import { Trend, Trends } from '../ui/trend';
import { Code, confirmWord, EditDialog, Setting } from './media-parts';
import type { ItemProps } from './registry';
import { Remarks } from './stores';
import './access.css';
import './security.css';

const [WIDGETS] = SECTIONS.turnstile, NEEDS = WIDGETS.needs!, PLACE = ['turnstile', WIDGETS.id];
const DOCS = 'https://developers.cloudflare.com/turnstile/get-started/';

/** The chosen time is the same for the list and for every widget. */
function usePeriod() {
  const account = useAccount(), limits = useApi(['turnstile-limits', account.id], () => loadLimits(account.id));
  const [wanted, set] = useKept<RangeId>(['turnstile-period'], '7d'), offered = periods(limits.data), id = nearest(wanted, offered) as RangeId;
  return { id, offered, compare: comparable(limits.data, id), ready: !limits.isLoading, choose: (next: RangeId) => set(() => next) };
}
const delta = (compare: boolean, now: number, before: number | undefined) => (compare && before !== undefined ? change(now, before) : null);

/* ---------- All widgets ---------- */

function useAll() {
  const account = useAccount(), { id, compare, ready } = usePeriod();
  return useApi(['turnstile-all', account.id, id, compare], () => loadAll(account.id, rangeOf(id), compare), { keep: true, enabled: ready });
}

/** Above the list: how much all widgets had to do. */
export function TurnstileTotals() {
  const query = useAll(), { id, offered, compare, choose } = usePeriod(), widgets = useResource(WIDGETS).query.data?.rows ?? [];
  if (!widgets.length) return null;
  const nameOf = (sitekey: string) => widgets.find((w) => w.sitekey === sitekey)?.name ?? 'A deleted widget';
  return (
    <Figures query={query} what="how often your widgets are shown and solved" needs={ANALYTICS}>
      {({ range, slots, before }) => {
        const shown = slots.filter((g) => EVENTS.shown.includes(g.dimensions.event)), points = pointNames(range), slot = (g: { dimensions: { slot: string } }) => g.dimensions.slot;
        const lines = split(range, shown, slot, (g) => nameOf(g.dimensions.widget), (g) => g.count), all = countOf(slots, 'shown');
        return (
          <>
            <div className="row wrap between"><h2>All widgets</h2><RangePicker value={id} onChange={choose} options={offered} /></div>
            <Trends>
              <Trend title="Shown" icon={Eye} value={num(all)} delta={delta(compare, all, before && countOf(before, 'shown'))} note={compare && all ? deltaNote(range) : all ? undefined : 'No widget was shown in this period'} bars points={points} lines={lines.length ? lines : [{ name: 'Shown', values: points.map(() => 0) }]} />
              <Solved range={range} slots={slots} />
              <Checked range={range} slots={slots} />
            </Trends>
          </>
        );
      }}
    </Figures>
  );
}

const cell = (value: (groups: { count: number; dimensions: { event: string } }[]) => string) => function Cell({ row }: { row: Row }) {
  const { data } = useAll();
  return <>{data ? value(data.slots.filter((g) => g.dimensions.widget === row.sitekey)) : <span className="faint">{dash}</span>}</>;
};
export const TURNSTILE_COLUMNS: MoreColumn[] = [
  { label: 'Shown', cell: cell((g) => num(countOf(g, 'shown'))) },
  { label: 'Solved', cell: cell((g) => pct(share(Math.min(countOf(g, 'solved'), countOf(g, 'shown')), countOf(g, 'shown')))) },
];

type Slots = { count: number; dimensions: { slot: string; event: string } }[];
const over = (range: Range, slots: Slots, events: string[]) => course(range, slots.filter((g) => events.includes(g.dimensions.event)), (g) => g.dimensions.slot, (g) => g.count, 'sum');
/** Samples can have more solved ones than shown ones, and nothing is solved more often than always. */
const rate = (solved: number, shown: number) => share(Math.min(solved, shown), shown);

function Solved({ range, slots }: { range: Range; slots: Slots }) {
  const shown = countOf(slots, 'shown'), solved = countOf(slots, 'solved'), click = countOf(slots, [SOLVED.click]), [a, b] = [over(range, slots, EVENTS.solved), over(range, slots, EVENTS.shown)];
  return <Trend title="Solved" icon={CircleCheck} value={pct(rate(solved, shown))} note={solved ? `${num(solved)} times, ${pct(share(click, solved))} of them with a click` : 'Nothing was solved'} format={(n) => pct(n)} points={pointNames(range)} lines={[{ name: 'Solved', values: a.map((n, i) => rate(n, b[i])) }]} />;
}
function Checked({ range, slots }: { range: Range; slots: Slots }) {
  const good = countOf(slots, 'valid'), bad = countOf(slots, 'refused');
  return <Trend title="Checked by your server" icon={ServerCog} value={num(good + bad)} note={good + bad ? (bad ? `${num(bad)} were refused, ${pct(share(bad, good + bad))}` : 'None was refused') : 'Your server asked nothing'} bars points={pointNames(range)} lines={[{ name: 'Valid', values: over(range, slots, EVENTS.valid) }, { name: 'Refused', values: over(range, slots, EVENTS.refused), color: 'var(--bad)' }]} />;
}

/* ---------- One widget ---------- */

type Tab = 'overview' | 'code' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['code', 'Add to your site'], ['settings', 'Settings']];

export function WidgetPage({ id, tab: at }: ItemProps) {
  const { query } = useResource(WIDGETS), widget = query.data?.rows.find((w) => w.sitekey === id) as Widget | undefined;
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', period = usePeriod();
  return (
    <Page
      title={widget?.name} back={{ label: 'Turnstile', onClick: () => go('turnstile') }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={widget && <span className="row wrap"><span className="stat-pill">{modeName(widget.mode)}</span><span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy site key" /></span></span>}
      actions={tab === 'overview' && <RangePicker value={period.id} onChange={period.choose} options={period.offered} />}
    >
      <Tabs value={tab} onChange={(t) => go(...PLACE, id, t)} tabs={TABS} />
      <Async query={query} bare needs={NEEDS}>
        {() => !widget ? <Card><Empty title="This widget no longer exists" action={<Button onClick={() => go('turnstile')}>Show all widgets</Button>}>It may have been deleted since the list was loaded.</Empty></Card>
          : tab === 'overview' ? <Overview widget={widget} period={period} /> : tab === 'code' ? <Setup widget={widget} /> : <Settings widget={widget} />}
      </Async>
    </Page>
  );
}

function Overview({ widget, period: { id, compare, ready } }: { widget: Widget; period: ReturnType<typeof usePeriod> }) {
  const account = useAccount(), [filters, change] = useKept<Filter[]>(['turnstile-filters', widget.sitekey], []), set = (list: Filter[]) => change(() => list);
  const query = useApi(['turnstile-widget', account.id, widget.sitekey, id, compare, filters], () => loadWidget(account.id, widget.sitekey, rangeOf(id), filters, compare), { keep: true, enabled: ready });
  return (
    <div className="stack">
      <Filters fields={FILTERS(allCountries())} value={filters} onChange={set} />
      <Async query={query} bare needs={ANALYTICS} rows={8}>
        {({ range, slots, before }) => {
          const shown = countOf(slots, 'shown'), solved = countOf(slots, 'solved'), points = pointNames(range), alone = over(range, slots, [SOLVED.alone]), click = over(range, slots, [SOLVED.click]);
          const checked = countOf(slots, 'valid') + countOf(slots, 'refused'), refused = EVENTS.refused.map((e) => ({ id: e, label: refusalName(e), value: countOf(slots, [e]) })).filter((r) => r.value).sort((a, b) => b.value - a.value);
          if (!slots.length) {
            return (
              <Card>
                {filters.length ? <Empty title="Nothing matches these filters" action={<Button onClick={() => set([])}>Clear filters</Button>}>Try another country, browser or hostname.</Empty>
                  : <Empty title="This widget was not shown in this period" action={<Button kind="primary" onClick={() => go(...PLACE, widget.sitekey, 'code')}>See the code for your site</Button>}>Its figures begin as soon as somebody opens a page with it. They can come some minutes late.</Empty>}
              </Card>
            );
          }
          return (
            <div className="stack">
              {solved > 0 && !checked && !filters.length && (
                <div className="warn-box" role="note">
                  <TriangleAlert size={16} />
                  <div>Your server did not check a single answer. Without this check, a bot can send your form without the widget, and nothing is protected. <button type="button" className="link go" onClick={() => go(...PLACE, widget.sitekey, 'code')}>See how to check it</button></div>
                </div>
              )}
              <Trends>
                <Trend title="Shown" icon={ShieldCheck} value={num(shown)} delta={delta(compare, shown, before && countOf(before, 'shown'))} note={compare ? deltaNote(range) : 'How often somebody met this widget'} bars points={points} lines={[{ name: 'Solved without a click', values: alone }, { name: 'Solved with a click', values: click }, { name: 'Not solved', values: over(range, slots, EVENTS.shown).map((n, i) => Math.max(0, n - alone[i] - click[i])) }]} />
                <Solved range={range} slots={slots} />
                <Checked range={range} slots={slots} />
              </Trends>
              <Lists widget={widget} range={id} filters={filters} onPick={(field, value) => set(withFilter(filters, { field, op: 'is', value }))} refused={refused} />
              <Remarks>{pointNote(range)} The figures are estimates from samples. A solved widget does not prove that somebody is human: your server has to check it. Many that are not solved can be bots, or people who left the page.</Remarks>
            </div>
          );
        }}
      </Async>
    </div>
  );
}

const NAMES: [ListId, string, (id: string) => string][] = [['country', 'Countries', placeName], ['host', 'Hostnames', (h) => h || 'Unknown'], ['browser', 'Browsers', browserName], ['system', 'Operating systems', systemName], ['network', 'Networks', (n) => networkName(n)], ['action', 'Actions', (a) => a || 'Without a name']];

function Lists({ widget, range, filters, onPick, refused }: { widget: Widget; range: RangeId; filters: Filter[]; onPick: (field: string, value: string) => void; refused: { id: string; label: string; value: number }[] }) {
  const account = useAccount(), [by, setBy] = useState<'shown' | 'unsolved'>('shown'), [open, setOpen] = useState(false);
  const query = useApi(['turnstile-lists', account.id, widget.sitekey, range, filters], () => loadLists(account.id, widget.sitekey, rangeOf(range), filters), { keep: true });
  const addresses = useApi(['turnstile-addresses', account.id, widget.sitekey, range, filters], () => loadAddresses(account.id, widget.sitekey, rangeOf(range), filters), { enabled: open });
  const items = (groups: Listed, nameOf: (id: string) => string) => places(groups).map((p) => ({ id: p.id, label: nameOf(p.id), value: p[by] })).filter((p) => p.value).sort((a, b) => b.value - a.value);
  const empty = by === 'shown' ? 'Nothing is known.' : 'Everything was solved.';
  return (
    <>
      <div className="row wrap between"><h2>Where it was</h2><Segmented label="Count" value={by} onChange={setBy} options={[['shown', 'Shown'], ['unsolved', 'Not solved']]} /></div>
      <Figures query={query} what="the countries, browsers and hostnames">
        {(lists) => (
          <div className="ac-half">
            {NAMES.map(([id, title, nameOf]) => { const list = items(lists[id], nameOf); return id === 'action' && list.every((i) => !i.id) ? null : <BarList key={id} title={title} items={list} empty={empty} onPick={({ id: value }) => value && value !== '0' && onPick(id, value)} />; })}
            {refused.length > 0 && <BarList title="Why answers were refused" items={refused} empty="" />}
            {open && addresses.data ? <BarList title="IP addresses" items={items(addresses.data, (ip) => ip || 'Unknown')} empty={empty} onPick={({ id }) => id && onPick(id.includes(':') ? 'ip6' : 'ip4', id)} />
              : <Card title="IP addresses" pad><p className="muted">{addresses.error ? `They could not be loaded. ${addresses.error.message}` : 'Many attempts from one address can be a bot. These are addresses of your visitors, so they are loaded only when you ask for them.'}</p><div style={{ marginTop: 12 }}><Button busy={addresses.isFetching} onClick={() => (open ? addresses.refetch() : setOpen(true))}>{!addresses.isFetching && <MapPin size={14} />} Show addresses</Button></div></Card>}
          </div>
        )}
      </Figures>
    </>
  );
}

/* ---------- The code ---------- */

/** Goes straight to the clipboard: the secret is neither shown nor kept. */
function useCopySecret(sitekey: string) {
  const account = useAccount();
  return useAction(async () => {
    const { secret } = await get<{ secret?: string }>(`/accounts/${account.id}/challenges/widgets/${enc(sitekey)}`);
    if (!secret) throw new Error('Cloudflare did not return the secret key.');
    await copy(secret, 'Secret key copied', true);
  }, { needs: NEEDS });
}

function Setup({ widget }: { widget: Widget }) {
  const [look, setLook] = useState<Look>({ theme: 'auto', size: 'normal', action: '' }), [language, setLanguage] = useState<Language>('js'), secret = useCopySecret(widget.sitekey);
  const set = (next: Partial<Look>) => setLook((old) => ({ ...old, ...next })), wrong = actionProblem(look.action);
  return (
    <div className="stack">
      <Card title="1. Put the widget into your form" pad>
        <div className="stack">
          {widget.mode !== 'invisible' && (
            <div className="ts-look">
              <Field label="Colours"><select value={look.theme} onChange={(e) => set({ theme: e.target.value as Look['theme'] })}><option value="auto">Like the visitor’s system</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
              <Field label="Size"><select value={look.size} onChange={(e) => set({ size: e.target.value as Look['size'] })}><option value="normal">Normal, 300 pixels wide</option><option value="flexible">As wide as the form</option><option value="compact">Compact, 150 pixels wide</option></select></Field>
              <Field label="Action (optional)" hint={wrong ?? 'A name for this form, such as login. The figures can then be told apart.'}><input value={look.action} placeholder="login" spellCheck={false} onChange={(e) => set({ action: e.target.value })} /></Field>
            </div>
          )}
          <Code label="HTML" text={formCode(widget, look)} />
          <p className="small muted">It works on {widget.domains.join(', ')}{widget.domains.length === 1 ? ' and its subdomains' : ' and their subdomains'}. If your site sends a Content Security Policy, allow challenges.cloudflare.com for scripts and frames.</p>
        </div>
      </Card>
      <Card title="2. Check the answer on your server" actions={<Segmented label="Language" value={language} onChange={setLanguage} options={LANGUAGES} />} pad>
        <div className="stack">
          <p className="muted">The widget adds the field <code className="mono">cf-turnstile-response</code> to your form. Only this check protects you: a bot can send the form without the widget. An answer counts once, and for five minutes.</p>
          <Code label="Code for the server" text={serverCode(language, widget.region)} />
        </div>
      </Card>
      <Card title="3. Give your server the secret key" pad>
        <div className="stack tight">
          <p className="muted">Store it on the server under the name <code className="mono">TURNSTILE_SECRET_KEY</code>. It must never be in a page or in public code.</p>
          <div className="row wrap"><Button kind="primary" busy={secret.isPending} onClick={() => secret.mutate()}>{!secret.isPending && <KeyRound size={14} />} Copy secret key</Button><button type="button" className="link go" onClick={() => bridge.openExternal(DOCS)}>Read the instructions of Cloudflare</button></div>
        </div>
      </Card>
    </div>
  );
}

/* ---------- Settings ---------- */

type Part = 'name' | 'hosts' | 'mode' | 'clearance' | 'secret' | null;

function Settings({ widget }: { widget: Widget }) {
  const account = useAccount(), { key } = useResource(WIDGETS), zones = useZones(), secret = useCopySecret(widget.sitekey), [open, setOpen] = useState<Part>(null), close = () => setOpen(null);
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/challenges/widgets/${enc(widget.sitekey)}` }), { success: 'Widget deleted', refresh: [key], needs: NEEDS, onDone: () => leave([...PLACE, widget.sitekey], 'turnstile') });
  const clearance = CLEARANCE.find(([id]) => id === (widget.clearance_level ?? 'no_clearance')), foreign = zones.data ? foreignHosts(widget.domains, zones.data) : [];
  const extras = [widget.bot_fight_mode && 'heavy puzzles for known bots', widget.ephemeral_id && 'a short-lived ID for each visitor', widget.offlabel && 'no Cloudflare logo', widget.region === 'china' && 'servers in mainland China'].filter(Boolean);
  const edit = (part: Part, what: string) => <Button aria-label={`Change ${what}`} onClick={() => setOpen(part)}><Pencil size={14} /> Change</Button>;
  return (
    <div className="stack">
      <Card>
        <Setting title="Name" action={edit('name', 'the name')}>{widget.name}</Setting>
        <Setting title="Hostnames" action={edit('hosts', 'the hostnames')}>{widget.domains.join(', ')}. The widget works there and on their subdomains, and nowhere else.</Setting>
        <Setting title="What visitors do" action={edit('mode', 'what visitors do')}>{modeName(widget.mode)}. {MODES.find(([id]) => id === widget.mode)?.[2]}</Setting>
        <Setting title="Challenges that visitors are spared afterwards" action={edit('clearance', 'what visitors are spared')}>
          {clearance ? `${clearance[1]}. ${clearance[2]}` : widget.clearance_level}
          {clearance?.[0] !== 'no_clearance' && foreign.length > 0 && ` It has no effect on ${foreign.join(', ')}, because no domain of this account has ${foreign.length === 1 ? 'this name' : 'these names'}.`}
        </Setting>
        {extras.length > 0 && <Setting title="Enterprise options">On: {extras.join(', ')}. These are changed in Cloudflare.</Setting>}
      </Card>
      <Card>
        <Setting title="Secret key" action={<div className="row wrap"><Button busy={secret.isPending} onClick={() => secret.mutate()}>{!secret.isPending && <KeyRound size={14} />} Copy</Button><Button onClick={() => setOpen('secret')}>Replace</Button></div>}>Your server needs it to check answers. Replace it if somebody else may have it.</Setting>
        <Setting title="Delete this widget" action={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the widget ${widget.name}?`, body: 'Forms that use it stop working at once: visitors see an error, and your server gets no valid answer. Take it out of your pages first.', action: 'Delete widget', typeToConfirm: confirmWord(widget.name) })) remove.mutate(); }}><Trash2 size={14} /> Delete widget</Button>}>Take it out of your pages first. Forms that still use it stop working.</Setting>
      </Card>
      <p className="small muted">Created <span title={dateTime(widget.created_on)}>{ago(widget.created_on)}</span>, changed <span title={dateTime(widget.modified_on)}>{ago(widget.modified_on)}</span>.</p>
      {open === 'secret' ? <SecretDialog widget={widget} onClose={close} /> : open && <EditPart key={open} part={open} widget={widget} zones={zones.data ?? []} onClose={close} />}
    </div>
  );
}

function EditPart({ part, widget: given, zones, onClose }: { part: Exclude<Part, 'secret' | null>; widget: Widget; zones: { name: string }[]; onClose: () => void }) {
  const account = useAccount(), { key, reload } = useResource(WIDGETS);
  // As it was when the form opened. The list is loaded again meanwhile.
  const [seen] = useState(given), [name, setName] = useState(seen.name), [hosts, setHosts] = useState(seen.domains.join('\n')), [mode, setMode] = useState(seen.mode), [clearance, setClearance] = useState(seen.clearance_level ?? 'no_clearance');
  const list = [...new Set(hosts.split(/[\s,]+/).filter(Boolean))], foreign = foreignHosts(list, zones), gone = seen.domains.filter((d) => !list.includes(d));
  const next = (): Partial<Widget> | null => {
    const made: Partial<Widget> = part === 'name' ? { name: name.trim() } : part === 'hosts' ? { domains: list } : part === 'mode' ? { mode } : { clearance_level: clearance };
    return Object.entries(made).every(([k, v]) => JSON.stringify(v) === JSON.stringify(seen[k as keyof Widget] ?? (k === 'clearance_level' ? 'no_clearance' : undefined))) ? null : made;
  };
  return (
    <EditDialog<Partial<Widget>>
      title={{ name: 'Rename widget', hosts: 'Hostnames', mode: 'What visitors do', clearance: 'Spare visitors other challenges' }[part]} wide={part === 'mode' || part === 'clearance'} action={part === 'name' ? 'Rename' : 'Save'} success="Widget saved" needs={NEEDS} refresh={[key]} onClose={onClose}
      problem={() => (part === 'name' ? (!name.trim() ? 'Enter a name.' : name.trim().length > 254 ? 'The name is too long. 254 letters are allowed.' : null) : part === 'hosts' ? hostsProblem(list) : null)} body={next}
      sure={async () => part !== 'hosts' || !gone.length || ask({ title: 'Take these hostnames out?', body: `Forms on ${gone.join(', ')} show an error instead of the widget from then on.`, action: 'Take out' })}
      save={async (change) => {
        // The list has no secret, unlike the answer for a single widget.
        const now = (await reload()).rows.find((w) => w.sitekey === seen.sitekey);
        if (!now) throw new Error('This widget no longer exists. It may have been deleted elsewhere.');
        if (changedSince(seen as unknown as Row, now, change, { keep: KEEP })) throw new Error('This widget was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
        await call({ method: 'PUT', path: `/accounts/${account.id}/challenges/widgets/${enc(seen.sitekey)}`, body: widgetBody(now as Widget, change) });
      }}
    >
      {part === 'name' && <Field label="Name" hint="Only you see it."><input value={name} onChange={(e) => setName(e.target.value)} /></Field>}
      {part === 'hosts' && <Field label="Hostnames" hint={`One per line, without https://. Subdomains are included. Up to 10, or 200 with Enterprise.${foreign.length && zones.length && seen.clearance_level && seen.clearance_level !== 'no_clearance' ? ` Not a domain of this account: ${foreign.join(', ')}.` : ''}`}><textarea rows={5} value={hosts} spellCheck={false} onChange={(e) => setHosts(e.target.value)} /></Field>}
      {part === 'mode' && <Choices label="What do visitors have to do?" value={mode} onChange={setMode} options={MODES} />}
      {part === 'clearance' && <><p className="muted">Somebody who solved this widget can be trusted for a while. Which challenges of your security rules are they spared on the same domain?</p><Choices label="They are spared" value={clearance} onChange={setClearance} options={CLEARANCE} /><p className="small muted">How long this lasts is set as “Challenge passage” in the security settings of the domain. {foreign.length > 0 && `It works only for domains of this account, so not for ${foreign.join(', ')}.`}</p></>}
    </EditDialog>
  );
}

function SecretDialog({ widget, onClose }: { widget: Widget; onClose: () => void }) {
  const account = useAccount(), { key } = useResource(WIDGETS), [old, setOld] = useState<'keep' | 'end'>('keep'), [made, setMade] = useState<Revealed[] | null>(null);
  if (made) return <RevealDialog title="New secret key" values={made} onClose={onClose} />;
  return (
    <EditDialog<{ invalidate_immediately: boolean }>
      title={`Replace the secret key of ${widget.name}`} action="Replace key" success="Secret key replaced" needs={NEEDS} refresh={[key]} onClose={onClose} onSaved={() => {}} problem={() => null} body={() => ({ invalidate_immediately: old === 'end' })}
      sure={async () => old === 'keep' || ask({ title: 'End the current key at once?', body: 'Until your server has the new key, every form with this widget is refused.', action: 'Replace key' })}
      save={async (body) => {
        const { result } = await call<{ secret?: string }>({ method: 'POST', path: `/accounts/${account.id}/challenges/widgets/${enc(widget.sitekey)}/rotate_secret`, body });
        if (!result?.secret) throw new Error('The key was replaced, but Cloudflare did not return the new one. Copy it under Settings.');
        setMade([['Secret key', result.secret]]);
      }}
    >
      <Choices label="What happens to the current key?" value={old} onChange={setOld} options={[['keep', 'It works for two more hours', 'Enough time to give your server the new one. You cannot replace the key again until then.'], ['end', 'It ends at once', 'If somebody else has it.']]} />
    </EditDialog>
  );
}
