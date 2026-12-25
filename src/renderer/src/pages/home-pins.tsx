import type { QueryKey } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Pencil, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, getAll, useApi } from '../lib/api';
import type { MeshNode } from '../lib/mesh';
import { arrange, move, nameNow, placeOf, usePins, without, type Pin } from '../lib/pins';
import { go } from '../lib/route';
import type { Bucket, D1Database, KvNamespace, PagesProject, Tunnel, WorkerScript, Zone } from '../lib/types';
import { itemOf } from '../nav';
import { Button, Card, IconButton } from '../ui/kit';

interface Kind {
  label: string;
  /** The list that also the page of this product shows, so that both use the same data. */
  key: (account: string, to: string[]) => QueryKey;
  load: (account: string, to: string[]) => Promise<unknown[]>;
  item: (row: never) => { id: string; name: string };
}
const kind = <T,>(label: string, key: Kind['key'], load: (account: string, to: string[]) => Promise<T[]>, item: (row: T) => { id: string; name: string }): Kind => ({ label, key, load, item: item as Kind['item'] });

export const KINDS: Record<string, Kind> = {
  zones: kind('Domain', (a) => ['zones', a], (a) => getAll<Zone>('/zones', { 'account.id': a, order: 'name' }), (z) => z),
  workers: kind('Worker', (a) => ['workers', a], (a) => get<WorkerScript[]>(`/accounts/${a}/workers/scripts`), (w) => ({ id: w.id, name: w.id })),
  pages: kind('Pages project', (a) => ['pages', a], (a) => getAll<PagesProject>(`/accounts/${a}/pages/projects`, {}, 10), (p) => ({ id: p.name, name: p.name })),
  r2: kind('R2 bucket', (a, [, , jurisdiction]) => ['r2', a, jurisdiction], async (a, [, , jurisdiction]) => (await call<{ buckets: Bucket[] }>({ path: `/accounts/${a}/r2/buckets`, query: { per_page: 1000 }, jurisdiction })).result?.buckets ?? [], (b) => ({ id: b.name, name: b.name })),
  kv: kind('KV namespace', (a) => ['kv', a], (a) => getAll<KvNamespace>(`/accounts/${a}/storage/kv/namespaces`, {}, 100), (n) => ({ id: n.id, name: n.title })),
  d1: kind('D1 database', (a) => ['d1', a], (a) => getAll<D1Database>(`/accounts/${a}/d1/database`, {}, 1000), (d) => ({ id: d.uuid, name: d.name })),
  tunnels: kind('Tunnel', (a) => ['tunnels', a], (a) => getAll<Tunnel>(`/accounts/${a}/cfd_tunnel`, { is_deleted: false }, 100), (t) => t),
  mesh: kind('Mesh node', (a) => ['mesh', a], (a) => getAll<MeshNode>(`/accounts/${a}/warp_connector`, { is_deleted: false }, 100), (n) => n),
};

/** What the user pinned. Without any pins there is no card. */
export function Pinned() {
  const account = useAccount();
  const [all, save] = usePins(account.id);
  const pins = all.filter((p) => KINDS[p.to[0]]);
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
  if (!pins.length) return null;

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
    <Card title="Pinned" actions={editing ? <Button onClick={() => setEditing(false)}>Done</Button> : <IconButton label="Change the pinned items" onClick={() => setEditing(true)}><Pencil size={14} /></IconButton>}>
      <ul className={editing ? 'pins editing' : 'pins'} ref={list} aria-label="Pinned">
        {pins.map((pin, i) => <Item key={placeOf(pin)} pin={pin} place={editing ? [i + 1, pins.length] : undefined} onMove={(by) => shift(pin, by)} onRemove={() => remove(pin)} />)}
      </ul>
      <span className="sr" role="status">{said}</span>
    </Card>
  );
}

function Item({ pin, place, onMove, onRemove }: { pin: Pin; /** Its place while the list is being changed. */ place?: [at: number, of: number]; onMove: (by: 1 | -1) => void; onRemove: () => void }) {
  const account = useAccount();
  const { label, key, load, item } = KINDS[pin.to[0]];
  const query = useApi(key(account.id, pin.to), () => load(account.id, pin.to));
  const found = nameNow(pin, query.data?.map((row) => item(row as never)));
  // A list from before could be older than the pinned thing itself, so only a new one can say that it is gone.
  const since = useRef(Date.now());
  const old = found === null && query.dataUpdatedAt < since.current;
  useEffect(() => { if (old && !query.isFetching) void query.refetch(); }, [old]);
  const gone = found === null && !old;
  const name = found ?? pin.name, Icon = itemOf(pin.to[0])!.icon, is = placeOf(pin);

  const text = <><span className="chip-icon"><Icon size={14} /></span><span className="grow"><b className="truncate" title={name}>{name}</b><small>{gone ? 'Not found any more' : label}</small></span></>;
  const drop = <IconButton data-is={`remove ${is}`} label={`Unpin ${name}`} onClick={onRemove}><X size={14} /></IconButton>;
  if (!place) return <li>{gone ? <div className="pin gone" title={`Cloudflare does not list this ${label} any more. It may have been deleted, or your API token cannot see it.`}>{text}{drop}</div> : <button type="button" className="pin" onClick={() => go(...pin.to)}>{text}</button>}</li>;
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
