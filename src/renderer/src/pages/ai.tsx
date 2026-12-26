import { AlignLeft, ArrowLeftRight, ArrowUp, BookOpen, Download, Eraser, ExternalLink, Image, Languages, MessageSquareText, Mic, RotateCcw, ScanSearch, Sparkles, Tags, Volume2, Waypoints, type LucideIcon } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiRequest } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { accepts, author, blocks, facts, fileInput, findModels, labelsOf, LANGUAGES, linkOf, modelPath, pictureIn, pictureOf, plan, property, readAnswer, sample, shorten, shortName, similarity, soundOf, spans, tasksOf, tokens, usageOf, vectorsOf, withFile, type Answer, type Model, type ModelSchema, type Schema } from '../lib/ai';
import { bridge, call, get, getAll, useApi } from '../lib/api';
import { bytes, num, percent } from '../lib/format';
import { useKept as useKeptState } from '../lib/kept';
import { go } from '../lib/route';
import { FileInput } from '../ui/file-input';
import { Async, Badge, Button, Card, CopyButton, Empty, ErrorBox, Field, FormError, IconButton, Page, SearchBox, Segmented, Tabs } from '../ui/kit';
import { CodeFor } from './ai-code';
import './ai.css';

export const NEEDS = 'Workers AI';
const icons: [part: string, icon: LucideIcon][] = [['speech recognition', Mic], ['to-speech', Volume2], ['to speech', Volume2], ['image', Image], ['translation', Languages], ['embedding', Waypoints], ['classification', Tags], ['detection', ScanSearch], ['summar', AlignLeft], ['text generation', MessageSquareText]];
export const iconOf = (task = '') => icons.find(([part]) => task.toLowerCase().includes(part))?.[1] ?? Sparkles;
/** The date as Cloudflare wrote it, whatever the time zone. */
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const docs = (name: string) => bridge.openExternal(`https://developers.cloudflare.com/workers-ai/models/${encodeURIComponent(shortName(name))}/`);

function useModels() {
  const account = useAccount();
  return useApi(['ai-models', account.id], () => getAll<Model>(`/accounts/${account.id}/ai/models/search`, {}, 100));
}

/* ---------- The catalogue ---------- */

/** Survives a visit to a model, so that the list looks the same on the way back. */
const filter = { text: '', task: '' };

export function Catalogue() {
  const query = useModels();
  const [text, setText] = useState(filter.text);
  const [task, setTask] = useState(filter.task);
  Object.assign(filter, { text, task });
  const all = query.data ?? [];
  return (
    <Async query={query} needs={NEEDS} bare rows={8}>
      {() => {
        const shown = findModels(all, text, task);
        return (
          <div className="stack">
            <div className="ai-filters">
              <SearchBox value={text} onChange={setText} placeholder="Find a model" />
              <select aria-label="Task" value={task} onChange={(e) => setTask(e.target.value)}>
                <option value="">All tasks ({all.length})</option>
                {tasksOf(all).map(([name, count]) => <option key={name} value={name}>{name} ({count})</option>)}
              </select>
            </div>
            {!shown.length && <Card><Empty title={all.length ? 'No model matches' : 'Cloudflare lists no models for this account'} action={(text || task) && <Button onClick={() => { setText(''); setTask(''); }}>Show all models</Button>} /></Card>}
            {[...tasksOf(shown).map(([name]) => name), ''].map((group) => {
              const models = shown.filter((m) => (m.task?.name ?? '') === group);
              if (!models.length) return null;
              return (
                <section className="stack tight" key={group} aria-label={group || 'Other'}>
                  <div className="ai-group"><h2>{group || 'Other'}</h2><span className="count">{models.length}</span></div>
                  <div className="grid">{models.map((m) => <ModelCard key={m.name} model={m} />)}</div>
                </section>
              );
            })}
          </div>
        );
      }}
    </Async>
  );
}

function ModelCard({ model }: { model: Model }) {
  const { context, prices, beta, ends } = facts(model);
  const Icon = iconOf(model.task?.name);
  return (
    <button className="card ai-model pick" onClick={() => go('ai', model.name)}>
      <span className="top"><span className="chip-icon"><Icon size={14} /></span><span className="truncate">{author(model.name)}</span><span>{context && <>Context <b>{tokens(context)}</b></>}</span></span>
      <h3>{shortName(model.name)}</h3>
      {model.description && <span className="about">{model.description}</span>}
      {(prices.length > 0 || beta || ends) && (
        <span className="end">
          {prices.slice(0, 2).map((p) => <span key={p.unit}><b>{p.amount}</b> {p.unit}</span>)}
          {beta && <Badge status="beta" />}
          {ends && <Badge status="ending" label={`Ends ${day(ends)}`} />}
        </span>
      )}
    </button>
  );
}

/* ---------- The playground ---------- */

export const MODEL_TABS: [string, string][] = [['try', 'Try it'], ['code', 'Code']];

/** One model of Workers AI. */
export function Playground({ name, tab }: { name: string; tab?: string }) {
  const account = useAccount();
  const models = useModels();
  const model = models.data?.find((m) => m.name === name);
  // Many models have no published schema. Their task then decides which form fits.
  const schema = useApi(['ai-schema', account.id, name], () => get<ModelSchema>(`/accounts/${account.id}/ai/models/schema`, { model: name }).catch((error) => { if (error.status === 0) throw error; return {} as ModelSchema; }));
  const about = model && facts(model);
  return (
    <Page
      title={shortName(name)}
      back={{ label: 'Workers AI', onClick: () => go('ai') }} part={tab === 'code' ? 'Code' : undefined}
      sub={about && (
        <span className="row wrap" style={{ gap: 6 }}>
          {model.task && <span className="stat-pill">{model.task.name}</span>}
          {about.context && <span className="stat-pill">Context <b>{tokens(about.context)}</b></span>}
          {about.prices.slice(0, 3).map((p) => <span className="stat-pill" key={p.unit}><b>{p.amount}</b> {p.unit}</span>)}
        </span>
      )}
      actions={<Button onClick={() => docs(name)}><BookOpen size={15} /> Read about this model</Button>}
    >
      <Async query={models} needs={NEEDS} bare>
        {() => !model ? <Card><Empty title="This model is not in the catalog" action={<Button onClick={() => go('ai')}>See all models</Button>}>Cloudflare may have retired it.</Empty></Card> : (
          <>
            <Tabs tabs={MODEL_TABS} value={tab === 'code' ? 'code' : 'try'} onChange={(next) => go('ai', name, next)} />
            <Async query={schema} needs={NEEDS} bare rows={6}>{(s) => (tab === 'code' ? <CodeFor id={name} input={sample(plan(model.task?.name, s).input ?? s.input)} /> : <Workbench model={model} schema={s} />)}</Async>
          </>
        )}
      </Async>
    </Page>
  );
}

/** Requests to models of other providers go through a gateway, and are paid differently. */
export interface Route { gateway: string; /** Do not take an answer from the cache. */ fresh: boolean; cost: string }
export const Through = createContext<Route | null>(null);
const COST = 'Every run counts towards the free daily allowance of this account. What goes beyond it costs money on a paid plan.';
const Cost = () => useContext(Through)?.cost ?? COST;

/** The form that fits the model. `example` is a request that is known to work. */
export function Workbench({ model, schema, example, about = <About model={model} /> }: { model: Model; schema: ModelSchema; example?: unknown; about?: ReactNode }) {
  const { mode, input, multipart } = plan(model.task?.name, schema);
  const [json, setJson] = useState(false);
  const props: FormProps = { model, input, about, toJson: () => setJson(true) };
  if (mode === 'file') {
    return (
      <div className="ai-play">
        <Card><Empty title="This model answers with a file" action={<Button onClick={() => go('ai', model.name, 'code')}>Show the code</Button>}>Slopflare can receive text and pictures, but no sound yet. You can call this model from a Worker or through the API.</Empty></Card>
        <div className="ai-side">{about}</div>
      </div>
    );
  }
  if (json || mode === 'json') return <JsonForm model={model} schema={schema.input} start={example ?? sample(input ?? schema.input)} about={about} toForm={mode === 'json' ? undefined : () => setJson(false)} />;
  switch (mode) {
    case 'chat': return <Chat {...props} />;
    case 'image': return <Pictures {...props} multipart={multipart} />;
    case 'translate': return <Translate {...props} />;
    case 'embed': return <Embed {...props} />;
    default: return <OneText {...props} mode={mode} />;
  }
}

interface FormProps {
  model: Model;
  /** The part of the model's schema that the form fills, if Cloudflare publishes one. */
  input?: Schema;
  about: ReactNode;
  toJson: () => void;
}

const FormSwitch = ({ json, onChange }: { json: boolean; onChange: () => void }) => <Segmented label="Input as" value={json ? 'json' : 'form'} onChange={(v) => (v === 'json') !== json && onChange()} options={[['form', 'Form'], ['json', 'JSON']]} />;

function About({ model }: { model: Model }) {
  const { features, beta, ends, terms, prices } = facts(model);
  return (
    <section className="card pad stack tight">
      <h2>About this model</h2>
      {model.description && <p className="muted small">{model.description}</p>}
      <dl className="kv-list">
        <dt className="muted small">Model ID</dt>
        <dd className="row" style={{ gap: 4 }}><span className="mono break">{model.name}</span><CopyButton text={model.name} label="Copy model ID" /></dd>
        {prices.length > 0 && <><dt className="muted small">Price</dt><dd>{prices.map((p) => <div key={p.unit}>{p.amount} {p.unit}</div>)}</dd></>}
        {features.length > 0 && <><dt className="muted small">Can do</dt><dd>{features.join(', ')}</dd></>}
        {ends && <><dt className="muted small">Cloudflare plans to retire it on</dt><dd>{day(ends)}</dd></>}
      </dl>
      {beta && <div><Badge status="beta" /></div>}
      {terms && <button className="link go small" onClick={() => bridge.openExternal(terms)}>Terms of use</button>}
    </section>
  );
}

/* ---------- Running ---------- */

interface Outcome {
  /** What the model was asked. */
  sent?: unknown;
  result?: unknown;
  ms: number;
  /** The model sent a file after all, which cannot be shown. */
  file?: SentFile;
}
interface SentFile {
  bytes?: number;
  contentType: string;
  /** The file itself, if it is a picture that is not too large. */
  base64?: string;
}
type Input = Pick<ApiRequest, 'body' | 'form' | 'text' | 'contentType'>;

function useRun(model: Model) {
  const account = useAccount(), through = useContext(Through);
  return async (input: Input): Promise<Outcome> => {
    const wrapped = () => `{"model":${JSON.stringify(model.name)},"input":${input.text ?? JSON.stringify(input.body)},"options":${JSON.stringify({ gateway: { id: through!.gateway, ...(through!.fresh && { skipCache: true }) } })}}`;
    const res = await call<unknown>({ method: 'POST', ...(through ? { path: `/accounts/${account.id}/ai/run`, text: wrapped(), contentType: 'application/json' } : { path: `/accounts/${account.id}/ai/run/${modelPath(model.name)}`, ...input }) });
    return { sent: input.body, result: res.result ?? res.text, ms: res.ms, file: res.binary };
  };
}

/** One run at a time, with its outcome. The last one stays when a later run fails, because it may have cost money. */
function useOnce(model: Model) {
  const run = useRun(model);
  const [state, setState] = useState<{ busy?: boolean; error?: Error; outcome?: Outcome }>({});
  const start = async (input: Input) => {
    setState((s) => ({ ...s, busy: true, error: undefined }));
    try {
      setState({ outcome: await run(input) });
    } catch (error) {
      setState(({ outcome }) => ({ outcome, error: error as Error }));
    }
  };
  return { ...state, start };
}

/** Keeps what the models made while the app is open, so that leaving the page does not lose it. */
function useKept<T>(kind: string, model: Model, empty: T) {
  const account = useAccount();
  return useKeptState<T>(['ai-kept', kind, account.id, model.name], empty);
}

const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${num(ms / 1000)} s`);

function Meta({ ms, usage, children }: { ms?: number; usage?: { input?: number; output?: number }; children?: ReactNode }) {
  return (
    <div className="ai-meta">
      {children}
      {ms !== undefined && <span>{took(ms)}</span>}
      {usage?.input !== undefined && <span>{num(usage.input)} tokens in</span>}
      {usage?.output !== undefined && <span>{num(usage.output)} tokens out</span>}
    </div>
  );
}

const FileAnswer = ({ file }: { file: SentFile }) => {
  const picture = pictureIn(file);
  return picture ? <img className="ai-answer-picture" src={picture.src} alt="The answer of the model" /> : <div className="note-box">The model answered with a file ({[file.contentType, file.bytes && bytes(file.bytes)].filter(Boolean).join(', ')}), which Slopflare cannot show.</div>;
};

const Raw = ({ result }: { result: unknown }) => {
  const sound = soundOf(result), link = linkOf(result);
  return (
    <div className="stack tight">
      {link && <div className="row wrap"><Button onClick={() => bridge.openExternal(link)}><ExternalLink size={14} /> Open in browser</Button><span className="ai-quiet">The answer is a file at the provider. It may be deleted there later, so save it.</span></div>}
      {sound && <div className="row wrap"><a className="btn" href={sound.src} download={`answer.${sound.type}`}><Volume2 size={14} /> Save sound</a><span className="ai-quiet">The model answered with a sound. Save it to listen to it.</span></div>}
      <pre style={{ maxHeight: 460, padding: 0 }}>{typeof result === 'string' ? result : JSON.stringify(shorten(result), null, 2)}</pre>
    </div>
  );
};

/** The answer to a single run. `children` shows it, or returns null if it has another shape than expected. */
function Result({ state, title = 'Answer', copy, children }: { state: { busy?: boolean; error?: Error; outcome?: Outcome }; title?: string; copy?: (result: unknown) => string | undefined; children: (result: unknown) => ReactNode }) {
  const { busy, error, outcome } = state;
  const problem = error && <ErrorBox error={error} bare needs={NEEDS} />;
  if (!outcome) return problem ?? (busy ? <Card><div className="loading" role="status" aria-label="Loading"><i /><i style={{ width: '60%' }} /></div></Card> : null);
  const text = outcome.file ? undefined : copy?.(outcome.result) ?? JSON.stringify(outcome.result, null, 2);
  return (
    <>
      {problem}
      <section className={`card ${busy ? 'stale' : ''}`} aria-live="polite">
        <div className="card-head">
          <h2>{error ? `Earlier ${title.toLowerCase()}` : title}</h2>
          <div className="end"><Meta ms={outcome.ms} usage={usageOf(outcome.result)} />{text && <CopyButton text={text} label="Copy answer" />}</div>
        </div>
        <div className="card-body">{outcome.file ? <FileAnswer file={outcome.file} /> : children(outcome.result) ?? <Raw result={outcome.result} />}</div>
      </section>
    </>
  );
}

/** Number field that leaves the choice to the model while it is empty. */
function Setting({ label, schema, value, onChange, hint }: { label: string; schema?: Schema; value: string; onChange: (value: string) => void; hint?: string }) {
  const { minimum, maximum, default: standard } = schema ?? {};
  const range = minimum !== undefined && maximum !== undefined ? `${minimum} to ${maximum}` : maximum !== undefined ? `Up to ${maximum}` : undefined;
  return (
    <Field label={label} hint={hint ?? range}>
      <input type="number" step="any" min={minimum} max={maximum} value={value} placeholder={typeof standard === 'number' ? `${standard}` : 'Automatic'} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

const numbers = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '' && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)]));

/* ---------- Chat ---------- */

interface Turn extends Answer {
  role: 'user' | 'assistant';
  ms?: number;
  /** An answer that is not text. */
  other?: Outcome;
}

interface Conversation {
  turns: Turn[];
  busy?: boolean;
  error?: Error;
  /** What was asked when the error came. */
  failed?: Turn[];
  system: string;
  temperature: string;
  limit: string;
}

const NEW: Conversation = { turns: [], system: '', temperature: '', limit: '1024' };

function Chat({ model, input, about, toJson }: FormProps) {
  const run = useRun(model);
  const [chat, change] = useKept('chat', model, NEW);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { turns, busy, error, failed } = chat;
  // Fields need their new value at once. The cache tells its readers a moment later, and then the cursor jumps to the end.
  const [{ system, temperature, limit }, setOptions] = useState(() => ({ system: chat.system, temperature: chat.temperature, limit: chat.limit }));
  useEffect(() => { change((c) => ({ ...c, system, temperature, limit })); }, [system, temperature, limit]);
  const limitName = property(input, 'max_completion_tokens') ? 'max_completion_tokens' : 'max_tokens';

  useEffect(() => {
    end.current?.scrollTo({ top: end.current.scrollHeight });
  }, [turns.length, busy, error]);

  const ask = async (history: Turn[]) => {
    // When an answer is asked for again, the old one comes back if that fails.
    const before = history.length < turns.length ? turns : history;
    change((c) => ({ ...c, turns: history, busy: true, error: undefined }));
    // Some providers want the system prompt beside the messages.
    const beside = !!property(input, 'system'), rules = system.trim();
    const messages = [...(rules && !beside ? [{ role: 'system', content: rules }] : []), ...history.filter((t) => t.text).map((t) => ({ role: t.role, content: t.text }))];
    const settings = numbers({ temperature, [limitName]: limit });
    try {
      const outcome = await run({ body: { messages, ...(rules && beside && { system: rules }), ...settings } });
      const answer = readAnswer(outcome.result, settings[limitName]);
      const turn: Turn = { role: 'assistant', ms: outcome.ms, ...(answer ?? { text: '', other: outcome, usage: usageOf(outcome.result) }) };
      change((c) => ({ ...c, turns: [...history, turn], busy: false }));
    } catch (e) {
      change((c) => ({ ...c, turns: before, busy: false, error: e as Error, failed: history }));
    }
  };
  const send = () => {
    if (busy || !text.trim()) return;
    // A question that failed is asked again together with the new one, so that no two follow each other.
    const last = turns.at(-1);
    const next = last?.role === 'user' ? [...turns.slice(0, -1), { ...last, text: `${last.text}\n\n${text.trim()}` }] : [...turns, { role: 'user' as const, text: text.trim() }];
    void ask(next);
    setText('');
  };
  const sum = (kind: 'input' | 'output') => (turns.some((t) => t.usage?.[kind] !== undefined) ? turns.reduce((n, t) => n + (t.usage?.[kind] ?? 0), 0) : undefined);

  return (
    <div className="ai-play">
      <section className="card ai-chat">
        <div className="card-head">
          <h2>Chat</h2>
          <div className="end">
            {turns.length > 0 && <Button disabled={busy} onClick={() => change((c) => ({ ...c, turns: [], error: undefined }))}><Eraser size={14} /> Clear chat</Button>}
            <FormSwitch json={false} onChange={toJson} />
          </div>
        </div>
        <div className="ai-turns" ref={end} aria-live="polite">
          {!turns.length && <Empty title={`Ask ${shortName(model.name)} something`}>The whole chat is sent with every message, so the model remembers what was said.</Empty>}
          {turns.map((t, i) => t.role === 'user' ? <div className="ai-turn user" key={i}>{t.text}</div> : (
            <div className="ai-turn" key={i}>
              {t.thinking && <details><summary>Thoughts</summary><div>{t.thinking}</div></details>}
              {t.other ? (t.other.file ? <FileAnswer file={t.other.file} /> : <Raw result={t.other.result} />) : t.text ? <Prose text={t.text} /> : <p className="muted">The model gave no answer.</p>}
              <Meta ms={t.ms} usage={t.usage}>
                {t.text && <CopyButton text={t.text} label="Copy answer" />}
                {i === turns.length - 1 && !busy && <IconButton label="Answer again" onClick={() => ask(turns.slice(0, i))}><RotateCcw size={14} /></IconButton>}
                {t.cut && <span className="stop">Stopped at the token limit</span>}
              </Meta>
            </div>
          ))}
          {busy && <div className="ai-wait" role="status" aria-label="Waiting for the answer"><i /><i /><i /></div>}
          {error && <ErrorBox error={error} bare needs={NEEDS} retry={() => ask(failed ?? turns)} />}
        </div>
        <form className="ai-compose" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea rows={1} autoFocus aria-label="Message" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <Button type="submit" kind="primary" busy={busy} disabled={!text.trim()}>{!busy && <ArrowUp size={15} />} Send</Button>
        </form>
        <p className="ai-quiet"><Cost /></p>
      </section>
      <div className="ai-side">
        <section className="card pad stack">
          <h2>Settings</h2>
          <Field label="System prompt" hint="Tells the model how to behave"><textarea className="ai-text" rows={3} style={{ minHeight: 84 }} value={system} placeholder="You are a helpful assistant" onChange={(e) => { const { value } = e.target; setOptions((o) => ({ ...o, system: value })); }} /></Field>
          <Setting label="Temperature" schema={property(input, 'temperature')} value={temperature} hint="Higher values give more surprising answers" onChange={(value) => setOptions((o) => ({ ...o, temperature: value }))} />
          <Setting label="Maximum tokens" schema={property(input, limitName)} value={limit} hint="The longest answer. 1,000 tokens are about 750 words." onChange={(value) => setOptions((o) => ({ ...o, limit: value }))} />
          {sum('output') !== undefined && <div className="inset ai-sum"><span>Tokens in</span><span>Tokens out</span><b>{num(sum('input'))}</b><b>{num(sum('output'))}</b></div>}
        </section>
        {about}
      </div>
    </div>
  );
}

export function Prose({ text }: { text: string }) {
  return (
    <div className="ai-prose">
      {blocks(text).map((b, i) => b.kind === 'code' ? (
        <div className="ai-code" key={i}><header><span>{b.lang || 'Code'}</span><CopyButton text={b.text} label="Copy code" /></header><pre>{b.text}</pre></div>
      ) : b.kind === 'heading' ? <h3 key={i}>{b.text}</h3> : (
        <p key={i}>{spans(b.text).map((s, n) => s.kind === 'bold' ? <b key={n}>{s.text}</b> : s.kind === 'code' ? <code key={n}>{s.text}</code> : s.text)}</p>
      ))}
    </div>
  );
}

/* ---------- Pictures ---------- */

const PICTURE_FIELDS: [name: string, label: string][] = [['negative_prompt', 'Leave out'], ['width', 'Width in pixels'], ['height', 'Height in pixels'], ['num_steps', 'Steps'], ['steps', 'Steps'], ['guidance', 'Guidance'], ['seed', 'Seed']];
/** Documented for every FLUX.2 model, whose schema does not list them. */
const FLUX_FIELDS: Record<string, Schema> = { width: { type: 'integer', minimum: 256, maximum: 1920, default: 1024 }, height: { type: 'integer', minimum: 256, maximum: 1920, default: 768 }, seed: { type: 'integer' } };
const HINTS: Record<string, string> = { guidance: 'Higher values follow the text more closely', seed: 'The same seed gives the same picture', negative_prompt: 'What the picture should not show' };
/** Pictures are large, so only the latest ones are kept. */
const KEPT = 12;

interface Picture {
  src: string;
  type: string;
  prompt: string;
  ms: number;
}

function Pictures({ model, input, about, toJson, multipart }: FormProps & { multipart?: boolean }) {
  const run = useRun(model);
  const [{ pictures, busy, error, odd }, change] = useKept<{ pictures: Picture[]; busy?: boolean; error?: Error; odd?: Outcome }>('pictures', model, { pictures: [] });
  const [prompt, setPrompt] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const schemas = multipart ? FLUX_FIELDS : Object.fromEntries(PICTURE_FIELDS.flatMap(([name]) => { const s = property(input, name); return s ? [[name, s]] : []; }));
  // Some models list the same setting under two names.
  const fields = PICTURE_FIELDS.filter(([name]) => schemas[name] && !(name === 'steps' && schemas.num_steps));
  const create = async () => {
    const text = prompt.trim();
    const { negative_prompt, ...rest } = values;
    const body = { prompt: text, ...(negative_prompt?.trim() ? { negative_prompt: negative_prompt.trim() } : {}), ...numbers(rest) };
    change((s) => ({ ...s, busy: true, error: undefined, odd: undefined }));
    try {
      const outcome = await run(multipart ? { form: Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)])) } : { body });
      const picture = pictureOf(outcome.result) ?? pictureIn(outcome.file);
      change((s) => (picture ? { pictures: [{ ...picture, prompt: text, ms: outcome.ms }, ...s.pictures].slice(0, KEPT) } : { ...s, busy: false, odd: outcome }));
    } catch (e) {
      change((s) => ({ ...s, busy: false, error: e as Error }));
    }
  };
  return (
    <div className="ai-play">
      <div className="stack">
        <Card title="Picture" actions={!multipart && <FormSwitch json={false} onChange={toJson} />} pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (prompt.trim() && !busy) void create(); }}>
            <Field label="What should it show?"><textarea className="ai-text" style={{ minHeight: 76 }} rows={3} autoFocus value={prompt} placeholder="A lighthouse at dusk, painted in watercolor" onChange={(e) => setPrompt(e.target.value)} /></Field>
            {fields.length > 0 && (
              <div className="cols">
                {fields.map(([name, label]) => name === 'negative_prompt'
                  ? <Field key={name} label={label} hint={HINTS[name]}><input value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} /></Field>
                  : <Setting key={name} label={label} schema={schemas[name]} hint={HINTS[name]} value={values[name] ?? ''} onChange={(v) => setValues({ ...values, [name]: v })} />)}
              </div>
            )}
            <div className="row wrap"><Button type="submit" kind="primary" busy={busy} disabled={!prompt.trim()}>{!busy && <Sparkles size={14} />} Create picture</Button><span className="ai-quiet grow"><Cost /></span></div>
          </form>
        </Card>
        {error && <ErrorBox error={error} bare needs={NEEDS} />}
        {odd && <Card title="Answer" pad>{odd.file ? <FileAnswer file={odd.file} /> : <Raw result={odd.result} />}</Card>}
        {(busy || pictures.length > 0) && (
          <div className="ai-pictures" aria-live="polite">
            {busy && <figure className="card"><div className="picture-wait"><div className="ai-wait" role="status" aria-label="Creating the picture"><i /><i /><i /></div></div></figure>}
            {pictures.map((p, i) => (
              <figure className="card" key={pictures.length - i}>
                <img src={p.src} alt={p.prompt} />
                <figcaption>
                  <span className="grow truncate" title={p.prompt}>{p.prompt}</span>
                  <span className="ai-quiet">{took(p.ms)}</span>
                  <a className="icon-btn" href={p.src} download={`${shortName(model.name)}-${pictures.length - i}.${p.type}`} aria-label="Save picture" title="Save picture"><Download size={15} /></a>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
      <div className="ai-side">{about}</div>
    </div>
  );
}

/* ---------- Text in, something out ---------- */

function TextForm({ title, action, state, onRun, toJson, ready, about, result, children }: { title: string; action: string; state: { busy?: boolean }; onRun: () => void; toJson: () => void; ready: boolean; about: ReactNode; result: ReactNode; children: ReactNode }) {
  return (
    <div className="ai-play">
      <div className="stack">
        <Card title={title} actions={<FormSwitch json={false} onChange={toJson} />} pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ready && !state.busy) onRun(); }}>
            {children}
            <div className="row wrap"><Button type="submit" kind="primary" busy={state.busy} disabled={!ready}>{action}</Button><span className="ai-quiet grow"><Cost /></span></div>
          </form>
        </Card>
        {result}
      </div>
      <div className="ai-side">{about}</div>
    </div>
  );
}

const names = new Intl.DisplayNames(['en'], { type: 'language' });
// M2M100 uses "ns" for Northern Sotho, which is "nso" everywhere else.
const language = (code: string) => { try { return names.of(code === 'ns' ? 'nso' : code) ?? code; } catch { return code; } };

function Translate({ model, input, about, toJson }: FormProps) {
  const state = useOnce(model);
  const [text, setText] = useState('');
  const [from, setFrom] = useState('en');
  const [to, setTo] = useState('es');
  const own = property(input, 'target_lang')?.enum?.map(String);
  const options = (own ?? LANGUAGES).map((code) => [code, language(code)]).sort((a, b) => a[1].localeCompare(b[1]));
  const pick = (label: string, value: string, set: (v: string) => void) => <Field label={label}><select value={value} onChange={(e) => set(e.target.value)}>{options.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></Field>;
  const read = (result: unknown) => (result as { translated_text?: string } | undefined)?.translated_text;
  return (
    <TextForm title="Translate" action="Translate" state={state} toJson={toJson} about={about} ready={!!text.trim()} onRun={() => state.start({ body: { text: text.trim(), source_lang: from, target_lang: to } })}
      result={<Result state={state} title="Translation" copy={read}>{(r) => read(r) !== undefined ? <p className="ai-prose" style={{ whiteSpace: 'pre-wrap' }}>{read(r)}</p> : null}</Result>}>
      <div className="ai-langs">
        {pick('From', from, setFrom)}
        <IconButton label="Swap languages" onClick={() => { setFrom(to); setTo(from); }}><ArrowLeftRight size={15} /></IconButton>
        {pick('To', to, setTo)}
      </div>
      <Field label="Text"><textarea className="ai-text" autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
    </TextForm>
  );
}

/** Summaries and classification: both take one text. */
function OneText({ model, input, about, toJson, mode }: FormProps & { mode: 'summarize' | 'classify' }) {
  const state = useOnce(model);
  const [text, setText] = useState('');
  const [limit, setLimit] = useState('');
  const summary = mode === 'summarize';
  const read = (result: unknown) => (result as { summary?: string } | undefined)?.summary;
  return (
    <TextForm title={summary ? 'Summarize' : 'Classify'} action={summary ? 'Summarize' : 'Classify'} state={state} toJson={toJson} about={about} ready={!!text.trim()}
      onRun={() => state.start({ body: summary ? { input_text: text.trim(), ...numbers({ max_length: limit }) } : { text: text.trim() } })}
      result={
        <Result state={state} title={summary ? 'Summary' : 'Labels'} copy={summary ? read : undefined}>
          {(r) => {
            if (summary) return read(r) !== undefined ? <Prose text={read(r)!} /> : null;
            const labels = labelsOf(r);
            return labels && <div className="bars" style={{ padding: 0 }}>{labels.map((l) => <div className="bar" key={l.label}><span className="truncate" title={l.label}>{l.label}</span><div className="track"><div className="fill" style={{ width: `${Math.min(100, Math.max(0, l.value * 100))}%` }} /></div><span className="num">{percent(l.value, 1)}</span></div>)}</div>;
          }}
        </Result>
      }>
      <Field label="Text"><textarea className="ai-text" rows={summary ? 9 : 4} autoFocus value={text} onChange={(e) => setText(e.target.value)} /></Field>
      {summary && <div className="cols"><Setting label="Maximum tokens" schema={property(input, 'max_length')} value={limit} onChange={setLimit} hint="The longest summary" /></div>}
    </TextForm>
  );
}

function Embed({ model, about, toJson }: FormProps) {
  const state = useOnce(model);
  const [text, setText] = useState('');
  const sent = (state.outcome?.sent as { text?: string[] } | undefined)?.text ?? [];
  const list = text.split('\n').map((t) => t.trim()).filter(Boolean);
  return (
    <TextForm title="Create embeddings" action="Create embeddings" state={state} toJson={toJson} about={about} ready={list.length > 0 && list.length <= 100} onRun={() => state.start({ body: { text: list } })}
      result={
        <Result state={state} title="Embeddings" copy={(r) => { const v = vectorsOf(r); return v ? JSON.stringify(v.length === 1 ? v[0] : v) : undefined; }}>
          {(r) => {
            const vectors = vectorsOf(r);
            return vectors && (
              <div className="table-wrap" style={{ margin: '0 -20px -12px' }}>
                <table>
                  <thead><tr><th>Text</th><th className="num">Size</th>{vectors.length > 1 && <th className="num">Like the first</th>}<th>First values</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {vectors.map((v, i) => (
                      <tr key={i}>
                        <td><div className="cell" title={sent[i]}>{sent[i]}</div></td>
                        <td className="num">{num(v.length)}</td>
                        {vectors.length > 1 && <td className="num">{similarity(vectors[0], v).toFixed(2)}</td>}
                        <td><span className="ai-vector">{v.slice(0, 6).map((n) => n.toFixed(4)).join('  ')} …</span></td>
                        <td className="end"><CopyButton text={JSON.stringify(v)} label="Copy all values" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }}
        </Result>
      }>
      <Field label="Texts" hint={list.length > 100 ? 'At most 100 at a time.' : 'One per line. With two or more you also see how alike they are: 1 means the same.'}><textarea className="ai-text" autoFocus value={text} placeholder={'How do I reset my password?\nI forgot my login'} onChange={(e) => setText(e.target.value)} /></Field>
    </TextForm>
  );
}

/* ---------- JSON ---------- */

/** In bytes. As a list of numbers, a file is sent as almost four times as much text. */
const FILE_LIMIT = 10_000_000;

function JsonForm({ model, schema, start, about, toForm }: { model: Model; schema?: Schema; start?: unknown; about: ReactNode; toForm?: () => void }) {
  const state = useOnce(model);
  const input = useMemo(() => fileInput(schema), [schema]);
  const takes = input === 'other' ? null : input;
  const [text, setText] = useState(() => {
    const body = start;
    // The file goes there when the request is sent.
    return JSON.stringify(takes && body && typeof body === 'object' ? { ...body, [takes.name]: undefined } : body, null, 2);
  });
  const [file, setFile] = useState<File>();
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const kinds = useMemo(() => accepts(schema), [schema]);
  const [kind, setKind] = useState('0');
  const shown = kinds[Number(kind)];
  const send = async () => {
    const stop = (why: string) => { setProblem(why); setTries((n) => n + 1); };
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text);
    } catch (e) {
      return stop(`This is not valid JSON. ${(e as Error).message}`);
    }
    setProblem('');
    if (takes && !file && !body?.[takes.name] && kinds.every((k) => k.fields.some((f) => f.name === takes.name && f.required))) return stop('Choose a file first.');
    if (!takes || !file) return state.start({ body });
    if (!body || typeof body !== 'object' || Array.isArray(body)) return stop('With a file, the request body must be an object in { }.');
    if (file.size > FILE_LIMIT) return stop(`This file has ${bytes(file.size)}. Slopflare sends at most ${bytes(FILE_LIMIT)}.`);
    const data = await file.arrayBuffer().catch(() => null);
    if (!data) return stop('The file could not be read. Choose it again.');
    void state.start({ text: withFile(body, takes, new Uint8Array(data)), contentType: 'application/json' });
  };
  return (
    <div className="ai-play">
      <div className="stack">
        <Card title="Input" actions={toForm && <FormSwitch json onChange={toForm} />} pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!state.busy) void send(); }}>
            {input === 'other' && <div className="note-box">This model needs a file in a form that Slopflare cannot send yet. You can call it from a Worker or through the API.</div>}
            {takes && <Field label={takes.name === 'audio' ? 'Sound file' : 'Picture'} hint={`Sent as “${takes.name}” with the request body. At most ${bytes(FILE_LIMIT)}.`}><FileInput accept={`${takes.name}/*`} onChange={(e) => setFile(e.target.files?.[0])} /></Field>}
            <Field label="Request body" hint={toForm ? 'Sent to the model exactly as written.' : 'There is no form for this model, so its input is written as JSON.'}><textarea rows={9} autoFocus spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <FormError error={problem} attempt={tries} />
            <div className="row wrap"><Button type="submit" kind="primary" busy={state.busy}>Run</Button><span className="ai-quiet grow"><Cost /></span></div>
          </form>
        </Card>
        <Result state={state}>{(r) => <Raw result={r} />}</Result>
        {shown ? (
          <Card title="What this model accepts" actions={<>{kinds.length > 1 && <Segmented label="Kind of input" value={kind} onChange={setKind} options={kinds.map((k, i) => [String(i), k.title ?? `Option ${i + 1}`])} />}<CopyButton text={JSON.stringify(schema, null, 2)} label="Copy schema" /></>}>
            <div className="table-wrap ai-accepts">
              <table>
                <thead><tr><th>Name</th><th>Value</th><th>Meaning</th></tr></thead>
                <tbody>{shown.fields.map((f) => <tr key={f.name}><td className="mono">{f.name}</td><td>{f.type}{f.required && <div className="small faint">Required</div>}</td><td className="about">{f.about || '\u2013'}</td></tr>)}</tbody>
              </table>
            </div>
          </Card>
        ) : <Card title="What this model accepts" pad><p className="muted">Cloudflare publishes no schema for this model. <button className="link go" onClick={() => docs(model.name)}>Read about it</button></p></Card>}
      </div>
      <div className="ai-side">{about}</div>
    </div>
  );
}
