import { CircleAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import { onlyTag, sameNames, tagsOf, toDelete, wordFor, type CustomerScript } from '../lib/platforms';
import { Async, Button, Dialog, Empty, Field, FormError } from '../ui/kit';

const NEEDS = 'Workers Scripts';
/** Cloudflare deletes this many at most with one request, as far as its examples say. */
const PART = 1000, ROUNDS = 20;

/** Deletes all Workers with one tag, for a customer who leaves. Everything that will be gone stands in the window first. */
export function DeleteByTag({ namespace, rows, refresh }: { namespace: string; rows: CustomerScript[]; refresh: unknown[][] }) {
  const [open, setOpen] = useState(false), tags = tagsOf(rows);
  return <><Button kind="danger" disabled={!tags.length} title={tags.length ? undefined : 'None of these Workers has a tag'} onClick={() => setOpen(true)}><Trash2 size={14} /> Delete by tag</Button>{open && <TagWindow namespace={namespace} tags={tags} all={rows.length} refresh={refresh} onClose={() => setOpen(false)} />}</>;
}

function TagWindow({ namespace, tags, all, refresh, onClose }: { namespace: string; tags: { tag: string; count: number }[]; all: number; refresh: unknown[][]; onClose: () => void }) {
  const account = useAccount(), path = `/accounts/${account.id}/workers/dispatch/namespaces/${enc(namespace)}/scripts`, [tag, setTag] = useState(''), [typed, setTyped] = useState(''), [tried, setTried] = useState(0), word = wordFor(tag);
  // The same question that is asked for the deletion, so that the list is exactly what Cloudflare would delete.
  const find = async (of: string) => toDelete((await get<CustomerScript[] | null>(path, { tags: onlyTag(of) })) ?? [], of);
  const query = useApi(['dispatch-by-tag', account.id, namespace, tag], () => find(tag), { enabled: !!tag }), names = query.data ?? [];
  const remove = useAction(async () => {
    let left = await find(tag);
    if (!sameNames(left, names)) { void query.refetch(); throw new Error('The Workers with this tag have changed since you opened this window, so nothing was deleted. Look at the new list.'); }
    for (let i = 0; left.length && i < ROUNDS; i++) {
      await call({ method: 'DELETE', path, query: { tags: onlyTag(tag), limit: Math.min(PART, left.length) } });
      const now = await find(tag);
      // A Worker that came in the meantime was not in the list, so it has to stay.
      if (now.some((n) => !names.includes(n))) throw new Error(`${num(names.length - now.filter((n) => names.includes(n)).length)} Workers were deleted. Then a new one with this tag appeared, so the app stopped.`);
      if (now.length >= left.length) break;
      left = now;
    }
    if (left.length) throw new Error(`Cloudflare did not delete ${num(left.length)} of the ${num(names.length)} Workers. Try it again.`);
  }, { success: () => `${num(names.length)} ${names.length === 1 ? 'Worker' : 'Workers'} deleted`, refresh: [...refresh, ['dispatch-by-tag', account.id, namespace]], needs: NEEDS, inline: true, onDone: onClose });
  const ready = !!tag && names.length > 0 && !query.isFetching && typed === word;
  return (
    <Dialog title="Delete Workers by tag" stay={remove.isPending} onClose={() => { if (!remove.isPending) onClose(); }} onSubmit={() => { if (ready && !remove.isPending) { setTried(tried + 1); remove.mutate(); } }} footer={<><Button disabled={remove.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" className="solid" disabled={!ready} busy={remove.isPending}>{names.length ? `Delete ${num(names.length)} ${names.length === 1 ? 'Worker' : 'Workers'}` : 'Delete Workers'}</Button></>}>
      <p className="muted">For a customer who leaves: deletes every Worker in {namespace} that has one tag.</p>
      <Field label="Tag"><select value={tag} disabled={remove.isPending} onChange={(e) => { setTag(e.target.value); setTyped(''); }}><option value="">Choose a tag</option>{tags.map((t) => <option key={t.tag} value={t.tag}>{`${t.tag} (${num(t.count)})`}</option>)}</select></Field>
      {tag && (
        <Async query={query} rows={3} bare needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No Worker has this tag any more" /> : (
            <div className="stack">
              <div className="trust-warn bad"><CircleAlert size={16} /><div>{list.length === all ? <b>These are all Workers in this namespace. </b> : null}{list.length === 1 ? 'This Worker stops' : `These ${num(list.length)} Workers stop`} running at once. Their secrets are deleted, and so is all data in Durable Objects that they define. This cannot be undone.</div></div>
              <ul className="ac-people" aria-label="Workers that will be deleted" tabIndex={0}>{list.map((n) => <li key={n} className="mono">{n}</li>)}</ul>
              <Field label={`Type ${word} to confirm`}><input value={typed} spellCheck={false} autoComplete="off" disabled={remove.isPending} onChange={(e) => setTyped(e.target.value)} /></Field>
            </div>
          )}
        </Async>
      )}
      <FormError error={remove.error} attempt={tried} />
    </Dialog>
  );
}

