import { ScanSearch } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { call } from '../lib/api';
import { num } from '../lib/format';
import { useKept } from '../lib/kept';
import { useRoute } from '../lib/route';
import { countOf, exampleFor, filterOf, inShort, makersFor, METRICS, notIndexed, numbersIn, type Match, type Metric, type Vector } from '../lib/vectorize';
import { Button, Card, Empty, ErrorBox, Field, FormError, Segmented } from '../ui/kit';
import { NEEDS, open, useFilters, useIndex, type VectorTabProps } from './vectorize-data';
import { VectorDialog } from './vectorize-vectors';

type By = 'text' | 'id';
interface Kept { by: By; text: string; id: string; count: string; filter: string; busy?: boolean; error?: Error; found?: { name: string; by: By; matches: Match[]; ms: number; unknown: string[] } }

/** Finds what is close to a text, or to a vector that is already there. */
export function VectorTry({ index: i }: VectorTabProps) {
  const account = useAccount(), { path } = useIndex(i.name), filters = useFilters(i.name), dimensions = i.config.dimensions, makers = makersFor(dimensions);
  const [kept, change] = useKept<Kept>(['vectorize-try', account.id, i.name], { by: makers.length ? 'text' : 'id', text: '', id: '', count: '10', filter: '' });
  const { by, busy, error, found } = kept;
  const [form, setForm] = useState({ text: kept.text, id: kept.id, count: kept.count, filter: kept.filter }), [maker, setMaker] = useState(makers[0]?.[0] ?? '');
  const [problem, setProblem] = useState(''), [attempt, setAttempt] = useState(0), [shown, setShown] = useState<string | null>(null);
  const set = (next: Partial<typeof form>) => { setForm((old) => ({ ...old, ...next })); change((k) => ({ ...k, ...next })); };
  // Another tab sends a vector here: vectorize/vectorize/{index}/try/{vector}.
  const wanted = useRoute()[4];
  useEffect(() => { if (wanted) { change((k) => ({ ...k, by: 'id' })); setForm((old) => ({ ...old, id: wanted })); } }, [wanted]);

  const run = async () => {
    setAttempt((n) => n + 1);
    setProblem('');
    const name = (by === 'text' ? form.text : form.id).trim();
    if (busy || !name) return;
    let topK: number, filter: ReturnType<typeof filterOf>;
    try { topK = countOf(form.count); filter = filterOf(form.filter); } catch (e) { return setProblem((e as Error).message); }
    change((k) => ({ ...k, busy: true, error: undefined }));
    try {
      let vector: number[] | undefined;
      if (by === 'text') vector = numbersIn((await call({ method: 'POST', path: `/accounts/${account.id}/ai/run/${maker}`, body: { text: [name] } })).result, dimensions);
      else {
        vector = (await call<Vector[]>({ method: 'POST', path: `${path}/get_by_ids`, body: { ids: [name] } })).result?.[0]?.values;
        if (!vector) throw new Error(`No vector has the ID ${name}. Capital letters count.`);
      }
      // One more than asked for, because the vector itself is always the closest one.
      const { result, ms } = await call<{ matches?: Match[] }>({ method: 'POST', path: `${path}/query`, body: { vector, topK: by === 'id' ? Math.min(50, topK + 1) : topK, returnMetadata: 'all', ...(filter && { filter }) } });
      const matches = (result?.matches ?? []).filter((m) => by === 'text' || m.id !== name).slice(0, topK);
      change((k) => ({ ...k, busy: false, found: { name, by, matches, ms, unknown: filters.data ? notIndexed(filter, filters.data) : [] } }));
    } catch (e) {
      change((k) => ({ ...k, busy: false, error: e as Error }));
    }
  };
  const needsText = by === 'text';

  return (
    <div className="ai-play">
      <div className="stack">
        <Card title="Find similar ones" pad actions={<Segmented label="Search with" value={by} onChange={(next) => change((k) => ({ ...k, by: next }))} options={[['text', 'A text'], ['id', 'A stored vector']]} />}>
          {needsText && !makers.length ? <Empty title="A text cannot be used here">{`This index has ${num(dimensions)} dimensions, and no model of Workers AI gives that many numbers. Search with a stored vector instead.`}</Empty> : (
            <form className="stack tight" onSubmit={(e) => { e.preventDefault(); void run(); }}>
              <div className="finder am-ask">
                {needsText ? <input key="text" className="grow" autoFocus aria-label="Text" placeholder="red running shoes" value={form.text} onChange={(e) => set({ text: e.target.value })} />
                  : <input key="id" className="grow mono" autoFocus aria-label="ID of a stored vector" placeholder="ID of a stored vector" spellCheck={false} value={form.id} onChange={(e) => set({ id: e.target.value })} />}
                <Button type="submit" kind="primary" busy={busy} disabled={!(needsText ? form.text : form.id).trim()}>{!busy && <ScanSearch size={14} />} Search</Button>
              </div>
              <FormError error={problem} attempt={attempt} />
              <p className="ai-quiet">{needsText ? 'A model turns the text into numbers first, which uses a few of the free neurons. ' : ''}A search counts {num(dimensions)} dimensions. 30 million a month are free.</p>
            </form>
          )}
        </Card>
        {error && <ErrorBox error={error} bare needs={needsText ? `${NEEDS} and Workers AI` : NEEDS} />}
        {busy && !found && <Card><div className="loading" role="status" aria-label="Loading"><i /><i style={{ width: '60%' }} /></div></Card>}
        {found ? <Found found={found} metric={i.config.metric} busy={!!busy} onOpen={setShown} /> : !busy && !error && <Card><Empty title="See what your app would find">The closest vectors appear here, with their score and their fields.</Empty></Card>}
      </div>
      <div className="ai-side">
        <section className="card pad stack">
          <h2>For this search</h2>
          {needsText && makers.length > 0 && <Field label="Model" hint="It has to be the one that made the stored vectors"><select value={maker} onChange={(e) => setMaker(e.target.value)}>{makers.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
          <Field label="Results" hint="From 1 to 50"><input inputMode="numeric" value={form.count} onChange={(e) => set({ count: e.target.value.trim() })} /></Field>
          <Field label="Filter, as JSON"><textarea rows={4} className="mono" spellCheck={false} value={form.filter} placeholder={'{"category": "shoes"}'} onChange={(e) => set({ filter: e.target.value })} /></Field>
          {filters.data && (filters.data.length ? (
            <div className="am-picks"><span className="ai-quiet">Start with</span>{filters.data.map((f) => <button key={f.propertyName} type="button" className="link go small" onClick={() => set({ filter: exampleFor(f) })}>{f.propertyName}</button>)}</div>
          ) : <p className="ai-quiet">This index has no filters yet. <button type="button" className="link go" onClick={() => open(i.name, 'filters')}>Add one</button></p>)}
        </section>
      </div>
      {shown !== null && <VectorDialog name={i.name} id={shown} onClose={() => setShown(null)} />}
    </div>
  );
}

function Found({ found: { name, by, matches, ms, unknown }, metric, busy, onOpen }: { found: NonNullable<Kept['found']>; metric?: string; busy: boolean; onOpen: (id: string) => void }) {
  return (
    <div className={busy ? 'am-old' : undefined} aria-live="polite">
      <Card title={<><h2>{by === 'id' ? 'Closest to' : 'Results for'} “{name.length > 40 ? `${name.slice(0, 40)}…` : name}”</h2><span className="count">{num(matches.length)}</span></>} actions={<span className="ai-quiet">{num(ms)} ms</span>}>
        {unknown.length > 0 && <p className="note-box gw-note gw-alert am-inside"><span>There is no filter for {unknown.join(', ')}, so nothing can be found by {unknown.length === 1 ? 'it' : 'them'}.</span></p>}
        {!matches.length ? <Empty title="Nothing found">Try it without the filter. New vectors can take a few seconds to appear.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th className="num">Score</th><th>Fields</th></tr></thead>
                <tbody>{matches.map((m) => <tr key={m.id}><td><button className="link mono" onClick={() => onOpen(m.id)}>{m.id}</button>{m.namespace && <div className="small faint">{m.namespace}</div>}</td><td className="num">{m.score.toFixed(4)}</td><td><div className="cell am-meta" title={inShort(m.metadata)}>{inShort(m.metadata) || <span className="faint">None</span>}</div></td></tr>)}</tbody>
              </table>
            </div>
            <p className="small muted am-inside">{METRICS[metric as Metric]?.about}</p>
          </>
        )}
      </Card>
    </div>
  );
}
