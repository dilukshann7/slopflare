import { FileText, Search, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { shortName } from '../lib/ai';
import { AS_SET, filesOf, optionProblem, plural, readAsked, searchOptions, WAY_NAMES, waysOf, type Asked, type Hit, type Options, type Way } from '../lib/ai-search';
import { call } from '../lib/api';
import { num, visible } from '../lib/format';
import { useKept } from '../lib/kept';
import { Button, Card, CopyButton, Empty, ErrorBox, Field, FormError, Segmented } from '../ui/kit';
import { Prose } from './ai';
import { RUN, useInstance, type SearchTabProps } from './ai-search-data';
import { ModelList } from './gateway-parts';

type Kind = 'search' | 'ask';
interface Turn { question: string; answer: string }
interface Tried { kind: Kind; question: string; ms: number; hits: Hit[]; asked?: Asked; /** What was asked before in the same conversation. */ before: Turn[] }
interface Kept { kind: Kind; text: string; options: Options; busy?: boolean; error?: Error; tried?: Tried }

const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Searches as an app would, or lets a model answer from what was found. */
export function SearchTry({ instance: i, space }: SearchTabProps) {
  const account = useAccount(), { path } = useInstance(space, i.id);
  // An answer cost money, so another tab must not lose it. It is gone when the app closes.
  const [kept, change] = useKept<Kept>(['ai-search-try', account.id, space, i.id], { kind: 'search', text: '', options: AS_SET });
  const { kind, busy, error, tried } = kept;
  // Fields need their new value at once, or the cursor jumps to the end.
  const [text, setText] = useState(kept.text), [options, setOptions] = useState(kept.options);
  const [problem, setProblem] = useState(''), [attempt, setAttempt] = useState(0);
  const set = (next: Partial<Options>) => { const all = { ...options, ...next }; setOptions(all); change((k) => ({ ...k, options: all })); };
  const ways = waysOf(i), going = kind === 'ask' && tried?.kind === 'ask' && !!tried.asked?.answer;

  const run = async () => {
    const question = text.trim(), wrong = optionProblem(options);
    setAttempt((n) => n + 1);
    setProblem(wrong ?? '');
    if (busy || !question || wrong) return;
    // Only follow-up questions of a conversation can be rewritten.
    const given = searchOptions(kind === 'ask' ? options : { ...options, rewrite: '' }), with_ = Object.keys(given).length > 0 && { ai_search_options: given };
    change((k) => ({ ...k, text: question, busy: true, error: undefined }));
    try {
      if (kind === 'search') {
        const { result, ms } = await call<{ chunks?: Hit[] }>({ method: 'POST', path: `${path}/search`, body: { query: question, ...with_ } });
        change((k) => ({ ...k, busy: false, tried: { kind, question, ms, hits: result?.chunks ?? [], before: [] } }));
      } else {
        const before = tried?.kind === 'ask' && tried.asked?.answer ? [...tried.before, { question: tried.question, answer: tried.asked.answer }] : [];
        const messages = [...before.flatMap((t) => [{ role: 'user', content: t.question }, { role: 'assistant', content: t.answer }]), { role: 'user', content: question }];
        const res = await call({ method: 'POST', path: `${path}/chat/completions`, body: { messages, ...(options.model.trim() && { model: options.model.trim() }), ...with_ } }), asked = readAsked(res.result);
        change((k) => ({ ...k, busy: false, tried: { kind, question, ms: res.ms, hits: asked.chunks, asked, before } }));
        setText('');
      }
    } catch (e) {
      change((k) => ({ ...k, busy: false, error: e as Error }));
    }
  };

  return (
    <div className="ai-play">
      <div className="stack">
        <Card title="Question" pad actions={<Segmented label="What you get" value={kind} onChange={(next) => change((k) => ({ ...k, kind: next }))} options={[['search', 'Search results'], ['ask', 'An answer']]} />}>
          <form className="stack tight" onSubmit={(e) => { e.preventDefault(); void run(); }}>
            <div className="finder am-ask">
              <input className="grow" autoFocus aria-label="Question" placeholder={going ? 'Ask a follow-up question' : 'How do I reset my password?'} value={text} onChange={(e) => setText(e.target.value)} />
              <Button type="submit" kind="primary" busy={busy} disabled={!text.trim()}>{!busy && (kind === 'search' ? <Search size={14} /> : <Sparkles size={14} />)} {kind === 'search' ? 'Search' : 'Ask'}</Button>
            </div>
            <FormError error={problem} attempt={attempt} />
            <p className="ai-quiet">{kind === 'search' ? `A search counts towards the 1,000 free ones a month. After them, 1,000 searches cost ${(options.way || ways[0]) === 'keyword' ? '$0.10' : '$0.75'}.` : 'An answer counts as a search, 1,000 a month are free, and the model that writes it is billed on top.'}</p>
          </form>
        </Card>
        {error && <ErrorBox error={error} bare needs={RUN} />}
        {busy && tried?.kind !== kind && <Card><div className="loading" role="status" aria-label="Loading"><i /><i style={{ width: '60%' }} /></div></Card>}
        {tried?.kind === kind ? <Found tried={tried} busy={!!busy} onNew={() => { setText(''); change((k) => ({ ...k, text: '', tried: undefined })); }} /> : !busy && !error && <Card><Empty title="See what your visitors would find">Search results show the pieces of your files that fit best. An answer is written by a model from those pieces.</Empty></Card>}
      </div>
      <div className="ai-side">
        <section className="card pad stack">
          <div className="row between"><h2>For this try</h2>{JSON.stringify(options) !== JSON.stringify(AS_SET) && <button type="button" className="link go small" onClick={() => set(AS_SET)}>Reset</button>}</div>
          {ways.length > 1 && <Field label="Search by"><select value={options.way} onChange={(e) => set({ way: e.target.value as Way | '' })}><option value="">As it is set</option>{ways.map((w) => <option key={w} value={w}>{WAY_NAMES[w]}</option>)}</select></Field>}
          <div className="cols">
            <Field label="Results"><input inputMode="numeric" value={options.results} placeholder={String(i.max_num_results ?? 10)} onChange={(e) => set({ results: e.target.value.trim() })} /></Field>
            <Field label="Smallest score"><input inputMode="decimal" value={options.score} placeholder={String(i.score_threshold ?? 0.4)} onChange={(e) => set({ score: e.target.value.trim() })} /></Field>
          </div>
          <Field label="Sort by a second model"><Choice value={options.rerank} now={!!i.reranking} onChange={(rerank) => set({ rerank })} /></Field>
          {kind === 'ask' && <Field label="Model for the answer" hint="Empty: the one that is set"><input list="am-models" value={options.model} placeholder={i.ai_search_model || 'Chosen by Cloudflare'} onChange={(e) => set({ model: e.target.value })} /></Field>}
          {kind === 'ask' && <ModelList id="am-models" />}
          {going && <Field label="Rewrite follow-up questions" hint="A model is asked first, and billed"><Choice value={options.rewrite} now={!!i.rewrite_query} onChange={(rewrite) => set({ rewrite })} /></Field>}
          <p className="ai-quiet">Nothing here changes the settings of the instance.</p>
        </section>
      </div>
    </div>
  );
}

const Choice = ({ value, now, onChange }: { value: '' | 'on' | 'off'; now: boolean; onChange: (value: '' | 'on' | 'off') => void }) => (
  <select value={value} onChange={(e) => onChange(e.target.value as '' | 'on' | 'off')}><option value="">As it is set ({now ? 'yes' : 'no'})</option><option value="on">Yes</option><option value="off">No</option></select>
);

function Found({ tried: { question, ms, hits, asked, before }, busy, onNew }: { tried: Tried; busy: boolean; onNew: () => void }) {
  const files = filesOf(hits);
  return (
    <div className={`stack ${busy ? 'am-old' : ''}`} aria-live="polite">
      {asked && (
        <Card title="Answer" pad actions={<><span className="ai-quiet">{[asked.model && shortName(asked.model), took(ms)].filter(Boolean).join(', ')}</span>{asked.answer && <CopyButton text={asked.answer} label="Copy answer" />}<Button onClick={onNew}>New conversation</Button></>}>
          {before.length > 0 && <details className="am-before"><summary>{plural(before.length, 'question')} before</summary>{before.map((t, n) => <div key={n}><h3>{t.question}</h3><Prose text={t.answer} /></div>)}</details>}
          <h3 className="am-asked">{question}</h3>
          {asked.answer ? <Prose text={asked.answer} /> : <p className="muted">The model gave no answer.</p>}
        </Card>
      )}
      <Card title={<><h2>{asked ? 'What the answer is based on' : 'Results'}</h2><span className="count">{num(hits.length)}</span></>} actions={!asked && <span className="ai-quiet">{took(ms)}</span>}>
        {!hits.length ? <Empty title={`Nothing fits “${question}”`}>Try other words, or a smaller score.</Empty> : (
          <div className="am-hits">
            <p className="small muted">{plural(hits.length, 'piece')} from {plural(files.length, 'file')}: {files.slice(0, 5).map((f) => visible(f.key.split('/').filter(Boolean).pop() ?? f.key)).join(', ')}{files.length > 5 && ' and more'}.</p>
            {hits.map((h, n) => (
              <article key={h.id}>
                <header><FileText size={14} /><span className="truncate" title={visible(h.item?.key ?? '')}>{visible(h.item?.key ?? 'Unknown file')}</span><span className="am-score" title={scores(h)}><i style={{ width: `${Math.min(1, Math.max(0, h.score)) * 100}%` }} /></span><b>{h.score.toFixed(2)}</b><CopyButton text={h.text} label={`Copy result ${n + 1}`} /></header>
                <p>{h.text}</p>
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
const scores = ({ scoring_details: d, score }: Hit) => [`Score ${score.toFixed(3)}`, d?.vector_score !== undefined && `meaning ${d.vector_score.toFixed(3)}`, d?.keyword_score !== undefined && `words ${d.keyword_score.toFixed(2)}`, d?.reranking_score !== undefined && `second model ${d.reranking_score.toFixed(3)}`].filter(Boolean).join(', ');
