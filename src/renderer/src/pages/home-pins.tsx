import type { QueryKey } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Pencil, Pin as PinIcon, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, getAll, useApi } from '../lib/api';
import type { MeshNode } from '../lib/mesh';
import { ago } from '../lib/format';
import { zoneItemAt } from '../lib/motion';
import { aboutPin, arrange, isFigures, KIND, move, nameNow, placeOf, usePins, without, type Pin } from '../lib/pins';
import type { Bucket, D1Database, KvNamespace, PagesProject, Tunnel, WorkerScript, Zone } from '../lib/types';
import { openPin } from '../lib/wanted';
import { itemOf } from '../nav';
import { Button, Card, IconButton } from '../ui/kit';
import { PinText, useRecent } from '../ui/quick';

/** What a list says about one of its things. `now` stands beside its kind, if there is something to tell. */
interface Listed { id: string; name: string; now?: string }
interface Kind {
  /** The list that also the page of this product shows, so that both use the same data. */
  key: (account: string, to: string[]) => QueryKey;
  load: (account: string, to: string[]) => Promise<unknown[]>;
  item: (row: never) => Listed;
}
const kind = <T,>(key: Kind['key'], load: (account: string, to: string[]) => Promise<T[]>, item: (row: T) => Listed): Kind => ({ key, load, item: item as Kind['item'] });

const BUILD: Record<string, string> = { success: 'deployed', failure: 'build failed', active: 'building', canceled: 'build stopped' };
const buildOf = ({ latest_deployment: d }: PagesProject) => d?.latest_stage ? `${BUILD[d.latest_stage.status] ?? 'waiting'} ${ago(d.created_on)}` : undefined;

export const KINDS: Record<string, Kind> = {
  zones: kind((a) => ['zones', a], (a) => getAll<Zone>('/zones', { 'account.id': a, order: 'name' }), (z) => ({ ...z, now: z.paused ? 'paused' : z.status === 'active' ? undefined : z.status })),
  workers: kind((a) => ['workers', a], (a) => get<WorkerScript[]>(`/accounts/${a}/workers/scripts`), (w) => ({ id: w.id, name: w.id, now: w.modified_on && `changed ${ago(w.modified_on)}` })),
  pages: kind((a) => ['pages', a], (a) => getAll<PagesProject>(`/accounts/${a}/pages/projects`, {}, 10), (p) => ({ id: p.name, name: p.name, now: buildOf(p) })),
  r2: kind((a, [, , jurisdiction]) => ['r2', a, jurisdiction], async (a, [, , jurisdiction]) => (await call<{ buckets: Bucket[] }>({ path: `/accounts/${a}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result?.buckets ?? [], (b) => ({ id: b.name, name: b.name })),
  kv: kind((a) => ['kv', a], (a) => getAll<KvNamespace>(`/accounts/${a}/storage/kv/namespaces`, {}, 100), (n) => ({ id: n.id, name: n.title })),
  d1: kind((a) => ['d1', a], (a) => getAll<D1Database>(`/accounts/${a}/d1/database`, {}, 1000), (d) => ({ id: d.uuid, name: d.name })),
  tunnels: kind((a) => ['tunnels', a], (a) => getAll<Tunnel>(`/accounts/${a}/cfd_tunnel`, { is_deleted: false }, 100), (t) => ({ ...t, now: t.status })),
  mesh: kind((a) => ['mesh', a], (a) => getAll<MeshNode>(`/accounts/${a}/warp_connector`, { is_deleted: false }, 100), (n) => ({ ...n, now: n.status })),
};
/** Only the thing itself is looked up. A row on its page has a name of its own. */
const kindOf = ({ to, row }: Pin): Kind | undefined => (row || to.length < 2 || isFigures(to) || zoneItemAt(to) ? undefined : KINDS[to[0]]);

/** What the user pinned, and where they were last. */
export function QuickCard() {
  const account = useAccount();
  const [all, save] = usePins(account.id);
  const recent = useRecent(account.id).slice(0, 6);
  // A later version could know more products.
  const pins = all.filter((p) => itemOf(p.to[0]));
  const [editing, setEditing] = useState(false);
  const [said, say] = useState('');
  const list = useRef<HTMLUListElement>(null);
  /** The button that had the focus, before its row moved or went away. */
  const focus = useRef<string[]>(null);
  useLayoutEffect(() => {
    const names = focus.current;
    focus.current = null;
    // A row at the end of the list has only one of the two directions.
    for (const name of names ?? []) {
      const button = [...(list.current?.querySelectorAll('button') ?? [])].find((b) => b.dataset.is === name && !b.disabled);
      if (button) return button.focus();
    }
  }, [all]);

  const shift = (pin: Pin, by: 1 | -1) => {
    const next = move(pins, pin, by);
    focus.current = by < 0 ? [`left ${placeOf(pin)}`, `right ${placeOf(pin)}`] : [`right ${placeOf(pin)}`, `left ${placeOf(pin)}`];
    say(`${pin.name} is now ${next.findIndex((p) => placeOf(p) === placeOf(pin)) + 1} of ${next.length}`);
    save(arrange(all, next));
  };
  const remove = (pin: Pin) => {
    const at = pins.indexOf(pin), neighbour = pins[at + 1] ?? pins[at - 1];
    focus.current = neighbour ? [`remove ${placeOf(neighbour)}`] : null;
    say(`${pin.name} is not pinned any more`);
    save(without(all, pin));
  };
  return (
    <Card title="Quick access" actions={editing && pins.length ? <Button onClick={() => setEditing(false)}>Done</Button> : pins.length > 0 && <IconButton label="Change the pinned items" onClick={() => setEditing(true)}><Pencil size={14} /></IconButton>}>
      {pins.length ? (
        <ul className={editing ? 'pins editing' : 'pins'} ref={list} aria-label="Pinned">
          {pins.map((pin, i) => <Item key={placeOf(pin)} pin={pin} place={editing ? [i + 1, pins.length] : undefined} onMove={(by) => shift(pin, by)} onRemove={() => remove(pin)} />)}
        </ul>
      ) : <p className="pins-none"><PinIcon size={15} /> <span>Pin what you need often: a domain, a Worker, a deployment or any other page. The pin is beside the name of a page, and in the rows of lists.</span></p>}
      {recent.length > 0 && !(editing && pins.length) && (
        <nav className="pins-recent" aria-label="Opened last">
          <h3>Opened last</h3>
          {recent.map((pin) => <button key={placeOf(pin)} type="button" title={aboutPin(pin)} onClick={() => openPin(pin)}><RecentIcon pin={pin} /><span className="truncate">{pin.name}</span></button>)}
        </nav>
      )}
      <span className="sr" role="status">{said}</span>
    </Card>
  );
}

function RecentIcon({ pin }: { pin: Pin }) {
  const Icon = itemOf(pin.to[0])?.icon ?? PinIcon;
  return <Icon size={13} />;
}

function Item({ pin, place, onMove, onRemove }: { pin: Pin; /** Its place while the list is being changed. */ place?: [at: number, of: number]; onMove: (by: 1 | -1) => void; onRemove: () => void }) {
  const kind = kindOf(pin);
  return kind ? <Known kind={kind} pin={pin} place={place} onMove={onMove} onRemove={onRemove} /> : <Tile pin={pin} name={pin.name} place={place} onMove={onMove} onRemove={onRemove} />;
}

type Props = Parameters<typeof Item>[0];

/** Asks the list of its product whether the thing still exists, and what it is called now. */
function Known({ kind: { key, load, item }, ...props }: Props & { kind: Kind }) {
  const account = useAccount(), { pin } = props;
  const query = useApi(key(account.id, pin.to), () => load(account.id, pin.to));
  const items = query.data?.map((row) => item(row as never));
  const found = nameNow(pin, items);
  // A list from before could be older than the pinned thing itself, so only a new one can say that it is gone.
  const since = useRef(Date.now());
  const old = found === null && query.dataUpdatedAt < since.current;
  useEffect(() => { if (old && !query.isFetching) void query.refetch(); }, [old]);
  return <Tile {...props} name={found ?? pin.name} now={items?.find((i) => i.id === pin.to[1])?.now} gone={found === null && !old} />;
}

function Tile({ pin, place, onMove, onRemove, name, now, gone }: Props & { name: string; now?: string; gone?: boolean }) {
  const is = placeOf(pin), label = (KIND[pin.to[0]] ?? 'thing').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
  const text = <PinText pin={pin} name={name}>{gone ? 'Not found any more' : [aboutPin(pin), now].filter(Boolean).join(', ')}</PinText>;
  const drop = <IconButton data-is={`remove ${is}`} label={`Unpin ${name}`} onClick={onRemove}><X size={14} /></IconButton>;
  if (!place) return <li>{gone ? <div className="pin gone" title={`Cloudflare does not list this ${label} any more. It may have been deleted, or your API token cannot see it.`}>{text}{drop}</div> : <button type="button" className="pin" onClick={() => openPin(pin)}>{text}</button>}</li>;
  const [at, of] = place;
  return (
    <li>
      <div className={gone ? 'pin gone' : 'pin'}>
        {text}
        <IconButton data-is={`left ${is}`} label={`Move ${name} left`} disabled={at === 1} onClick={() => onMove(-1)}><ArrowLeft size={14} /></IconButton>
        <IconButton data-is={`right ${is}`} label={`Move ${name} right`} disabled={at === of} onClick={() => onMove(1)}><ArrowRight size={14} /></IconButton>
        {drop}
      </div>
    </li>
  );
}
