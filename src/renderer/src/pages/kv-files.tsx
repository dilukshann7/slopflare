import { useQuery } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { KvPlan } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, call, explain, type CfError } from '../lib/api';
import { bytes, visible } from '../lib/format';
import { exact, isMoving, pairsSent, some } from '../lib/moves';
import type { KvKey } from '../lib/types';
import { Button, Dialog, ErrorBox, Field, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import { answer, Note, Problems, useFollow, useMoves, Warn } from './moves';

const NEEDS = 'Workers KV Storage';
/** Counting takes a request for every 1,000 keys, so it ends here. */
const MOST_PAGES = 100;

/** The buttons that write a namespace to a file and read one, and their windows. The two are apart, because the buttons are in the header, where others look different. */
export function useKvFiles({ id, path, name, prefix, onImported }: { id: string; path: string; name?: string; prefix: string; onImported: () => void }) {
  const account = useAccount();
  const place = { accountId: account.id, id, name: name ?? id };
  const busy = useMoves(id).some(isMoving);
  const follow = useFollow(NEEDS, [['kv-keys', id], ['kv-value', path]]);
  const [exporting, setExporting] = useState(false);
  const [looking, setLooking] = useState(false);
  const [plan, setPlan] = useState<KvPlan | null>(null);
  const choose = async () => {
    setLooking(true);
    try {
      setPlan(await answer(bridge.data.choosePairs(place)));
    } catch (e) {
      toast.error(explain(e, `${NEEDS} Read`));
    } finally {
      setLooking(false);
    }
  };
  return {
    buttons: <>
      <Button disabled={!name || busy} busy={looking} onClick={choose}>{!looking && <Upload size={14} />} Import</Button>
      <Button disabled={!name || busy} onClick={() => setExporting(true)}><Download size={14} /> Export</Button>
    </>,
    windows: <>
      {exporting && <ExportDialog path={path} start={prefix} onClose={() => setExporting(false)} onExport={(only, total) => { setExporting(false); void follow(bridge.data.exportPairs(place, only, total)); }} />}
      {plan && <ImportDialog key={plan.id} plan={plan} name={place.name} onClose={() => setPlan(null)} onImport={(existing) => { setPlan(null); void follow(bridge.data.importPairs(plan.id, existing)).then(onImported); }} />}
    </>,
  };
}

function ExportDialog({ path, start, onClose, onExport }: { path: string; start: string; onClose: () => void; onExport: (prefix: string, total?: number) => void }) {
  const [prefix, setPrefix] = useState(start);
  const [wanted, setWanted] = useState(start);
  const [sofar, setSofar] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setWanted(prefix), 400);
    return () => clearTimeout(timer);
  }, [prefix]);
  const query = useQuery<{ keys: number; more: boolean }, CfError>({
    queryKey: ['kv-count', path, wanted],
    staleTime: 0,
    gcTime: 0,
    // The signal ends the count when the window is closed or another text is typed.
    queryFn: async ({ signal }) => {
      let keys = 0, cursor: string | undefined;
      setSofar(0);
      for (let page = 0; page < MOST_PAGES; page++) {
        const res = await call<KvKey[]>({ path: `${path}/keys`, query: { limit: 1000, prefix: wanted, cursor } });
        signal.throwIfAborted();
        setSofar((keys += res.result?.length ?? 0));
        cursor = res.resultInfo?.cursor || undefined;
        if (!cursor) return { keys, more: false };
      }
      return { keys, more: true };
    },
  });
  const counted = wanted === prefix && !query.isFetching ? query.data : undefined;
  const ready = !!counted && (counted.keys > 0 || counted.more);
  const total = counted && (counted.more ? `more than ${some(counted.keys, 'key')}` : some(counted.keys, 'key'));
  return (
    <Dialog
      title="Export keys and values" onClose={onClose} onSubmit={() => { if (ready) onExport(wanted, counted.more ? undefined : counted.keys); }}
      footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={!counted && !query.error} disabled={!ready}>{ready ? `Export ${total}` : 'Export'}</Button></>}
    >
      <p className="muted">Saves keys, values, metadata and expiry as a JSON file. You can import it again here or with Wrangler.</p>
      <Field label="Only keys that start with (optional)"><input className="mono" value={prefix} spellCheck={false} onChange={(e) => setPrefix(e.target.value)} /></Field>
      {query.error && !query.isFetching ? <ErrorBox bare error={query.error} retry={() => query.refetch()} needs={`${NEEDS} Read`} />
        : !counted ? <p className="muted" role="status">Counting the keys{sofar > 0 && `, ${exact(sofar)} so far`}</p>
        : !ready ? <p>{wanted ? 'No key starts with this.' : 'There are no keys in this namespace.'}</p>
        : (
          <>
            <Note>This reads {total}, and Cloudflare counts a read for each. The Workers Free plan has 100,000 reads a day, which your Workers use too. Workers Paid includes 10 million a month.</Note>
            <p className="small muted">The file holds all values as plain text. Keep it in a safe place if they are private.</p>
          </>
        )}
    </Dialog>
  );
}

function ImportDialog({ plan, name, onClose, onImport }: { plan: KvPlan; name: string; onClose: () => void; onImport: (existing: 'replace' | 'keep') => void }) {
  const [choice, setChoice] = useState<'keep' | 'replace'>('keep');
  const [typed, setTyped] = useState('');
  // Keys that nobody could look for cannot be left alone either.
  const existing = plan.unsure ? 'replace' : choice;
  const sending = pairsSent(plan, existing), replacing = !!plan.unsure || (existing === 'replace' && plan.replaces > 0);
  const refused = plan.problems.length > 0, ready = !refused && sending > 0 && (!replacing || typed === name);
  return (
    <Dialog
      title={`Import into ${name}`} onClose={onClose} onSubmit={() => { if (ready) onImport(existing); }}
      footer={refused ? <Button kind="primary" onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button type="submit" kind={replacing ? 'danger' : 'primary'} className={replacing ? 'solid' : ''} disabled={!ready}>Import {some(sending, 'pair')}</Button></>}
    >
      <p><b className="mono break">{plan.file}</b>, {bytes(plan.size)}{!refused && `, ${some(plan.pairs, 'pair')}`}</p>
      {refused ? <Problems title="This file cannot be imported" list={plan.problems} /> : (
        <>
          {plan.unsure && <Warn>This namespace has too many keys to look at all of them first. Keys that are also in the file get its values, and that cannot be undone.</Warn>}
          {plan.replaces > 0 && !plan.unsure && (
            <>
              <p>{plan.replaces === plan.pairs ? (plan.pairs === 1 ? 'This key exists already.' : 'All of these keys exist already.') : `${exact(plan.replaces)} of these keys ${plan.replaces === 1 ? 'exists' : 'exist'} already.`}</p>
              <Segmented label="Keys that exist already" value={choice} onChange={setChoice} options={[['keep', 'Leave them as they are'], ['replace', 'Replace them']]} />
              {replacing && <Warn>Their values, metadata and expiry are replaced with those of the file. This cannot be undone. Export the namespace first if you may need the old values.</Warn>}
            </>
          )}
          {plan.replaces === 0 && !plan.unsure && <p className="muted">None of these keys exists yet, so nothing is replaced.</p>}
          {plan.existing.length > 0 && (
            <details className="move-more small">
              <summary>{plan.unsure ? 'Keys that were found' : 'Show which'}</summary>
              <div className="move-names mono">{plan.existing.map((k) => <div key={k} className="break">{visible(k)}</div>)}</div>
              {plan.replaces > plan.existing.length && <p className="muted">and {exact(plan.replaces - plan.existing.length)} more</p>}
            </details>
          )}
          {plan.expired > 0 && <p className="small muted">{some(plan.expired, 'pair')} {plan.expired === 1 ? 'is' : 'are'} left out, because {plan.expired === 1 ? 'it has' : 'they have'} expired.</p>}
          {sending > 0 && <Note>Cloudflare counts {some(sending, 'write')}. The Workers Free plan has 1,000 a day. Workers may see the old state for a minute or longer.</Note>}
          {replacing && <Field label={`Type ${name} to confirm`}><input value={typed} spellCheck={false} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></Field>}
        </>
      )}
    </Dialog>
  );
}
