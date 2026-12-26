import { Info } from 'lucide-react';
import { useState } from 'react';
import { NAMES, SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { copy, get, useApi } from '../lib/api';
import { getPath, type Resource, type Row, type Source } from '../lib/resource';
import { go } from '../lib/route';
import { itemOf } from '../nav';
import { Async, Button, Card, Dialog, Empty, Page, Segmented } from '../ui/kit';
import { nameOf, ResourceCard, useResource } from '../ui/resource';
import { CHILD_EXTRA, EXTRA, GATES } from './extras';
import { ITEMS, PARTS } from './registry';

/** Shows names instead of codes in the columns that data/resources.ts has another list for. Without that list, the codes stay. */
function useNames(page: string, def: Resource): Resource {
  const account = useAccount();
  const sources = Object.entries(NAMES[`${page}/${def.id}`] ?? {});
  const names = async ({ path, value, label }: Source) => {
    const items = await get<Row[] | Record<string, Row[]>>(`/accounts/${account.id}/${path}`).catch(() => []);
    return Object.fromEntries(Object.values(items ?? []).flat().map((item: Row) => [item[value], item[label]]));
  };
  const { data } = useApi(['names', account.id, page, def.id], async () => Object.fromEntries(await Promise.all(sources.map(async ([column, source]) => [column, await names(source)] as const))), { enabled: sources.length > 0 });
  return data ? { ...def, columns: def.columns.map((c) => (data[c.path] ? { ...c, labels: { ...c.labels, ...data[c.path] } } : c)) } : def;
}

/** The parts of a product in their order: what it opens with, its lists, and everything else. */
export function partsOf(page: string): [id: string, label: string][] {
  const own = PARTS[page] ?? [], named = (first: boolean) => own.filter((p) => !!p.first === first).map((p): [string, string] => [p.id, p.label]);
  return [...named(true), ...SECTIONS[page].map((r): [string, string] => [r.id, r.title]), ...named(false)];
}

/** A product that is described in data/resources.ts. */
export function Section({ page, tab, child, sub, more }: { page: string; tab?: string; child?: string; sub?: string; more?: string }) {
  const tabs = SECTIONS[page], parts = PARTS[page] ?? [], first = parts.filter((p) => p.first);
  const part = parts.find((p) => p.id === tab) ?? (tabs.some((r) => r.id === tab) ? undefined : first[0]);
  const def = useNames(page, tabs.find((r) => r.id === tab) ?? tabs[0]);
  const Item = ITEMS[`${page}/${def.id}`], Gate = GATES[page];
  if (!part && child && Item) return <Item key={child} id={child} tab={sub} sub={more} />;
  if (!part && child && def.child) return <Child page={page} def={def} id={child} />;
  const { above: Above, below: Below, list: List, toolbar: Toolbar, columns } = EXTRA[`${page}/${def.id}`] ?? {};
  const choices = partsOf(page);
  const content = (
    <>
      {choices.length > 1 && <Segmented label="Show" value={part?.id ?? def.id} onChange={(id) => go(page, id)} options={choices} />}
      {part ? <part.body key={part.id} id={child} sub={sub} /> : (
        <>
          {Above && <Above />}
          {List ? <List /> : <ResourceCard key={def.id} def={def} place={[page, def.id]} toolbar={Toolbar && <Toolbar />} more={columns} />}
          {Below && <Below />}
        </>
      )}
    </>
  );
  return <Page title={itemOf(page)?.label} part={tab && choices.length > 1 ? (part?.label ?? def.title) : undefined}>{Gate ? <Gate>{content}</Gate> : content}</Page>;
}

function Child({ page, def, id }: { page: string; def: Resource; id: string }) {
  const { query } = useResource(def);
  const [details, setDetails] = useState(false);
  const row = query.data?.rows.find((r) => String(getPath(r, def.key)) === id);
  const child = row && def.child!(row);
  const Above = child && CHILD_EXTRA[`${page}/${def.id}/${child.id}`];
  // A click on the name leads here instead of to the details, so they are offered here.
  return (
    <Page title={row ? nameOf(def, row) : '\u00a0'} back={{ label: def.title, onClick: () => go(page, def.id) }} actions={row && <Button onClick={() => setDetails(true)}><Info size={14} /> Details</Button>}>
      {row && details && <Details title={nameOf(def, row)} row={row} onClose={() => setDetails(false)} />}
      <Async query={query} bare needs={def.needs}>
        {() => child ? <div className="stack">{Above && <Above parent={row} />}<ResourceCard def={{ needs: def.needs, ...child }} parent={row} /></div> : <Card><Empty title={`This ${def.noun} no longer exists`}>It may have been deleted since the list was loaded.</Empty></Card>}
      </Async>
    </Page>
  );
}

/** Everything that Cloudflare says about one item. */
function Details({ title, row, onClose }: { title: string; row: Row; onClose: () => void }) {
  const json = JSON.stringify(row, null, 2);
  return (
    <Dialog wide title={title} onClose={onClose} footer={<><Button className="left" onClick={() => copy(json, 'JSON copied')}>Copy as JSON</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div className="inset"><pre style={{ padding: 0 }}>{json}</pre></div>
    </Dialog>
  );
}
