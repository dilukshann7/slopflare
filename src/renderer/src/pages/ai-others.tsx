import { ExternalLink, KeyRound, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { sample, tokens } from '../lib/ai';
import { asModel, authorName, authorsOf, findListed, inWords, isHosted, kindsOf, leadPrices, onlyOwnKey, pricesOf, type Listed } from '../lib/ai-catalog';
import { bridge, get, getAll, useApi } from '../lib/api';
import { dash, num } from '../lib/format';
import type { Gateway } from '../lib/gateway';
import { cents, type Balance } from '../lib/gateway-rules';
import { useKept } from '../lib/kept';
import { go } from '../lib/route';
import { Async, Badge, Button, Card, CopyButton, Empty, Field, Page, SearchBox, Switch, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { iconOf, MODEL_TABS, NEEDS, Through, Workbench } from './ai';
import { CodeFor, useListed } from './ai-code';
import './gateway-rules.css';
import './ai-more.css';

const link = (url: string | null | undefined) => (url?.startsWith('https://') ? url : undefined);

/* ---------- The list ---------- */

/** Survives a visit to a model, as in the list of models that run on Cloudflare. */
const filter = { text: '', author: '', kind: '' };

export function OtherModels() {
  const account = useAccount();
  const query = useApi(['ai-catalog', account.id], async () => (await getAll<Listed>(`/accounts/${account.id}/ai/models`, {}, 100)).filter((m) => !isHosted(m.model_id)));
  const [shape, setShape] = useState({ ...filter });
  const change = (next: Partial<typeof filter>) => { Object.assign(filter, next); setShape({ ...filter }); };
  return (
    <Async query={query} needs={NEEDS} bare rows={8}>
      {(all) => {
        const shown = findListed(all, shape), chosen = shape.text || shape.author || shape.kind;
        return (
          <div className="stack">
            <p className="muted am-about">These models run at other providers. You pay them with credits of AI Gateway, or with your own key at the provider. Nothing of it is free. <button type="button" className="link go" onClick={() => go('ai-gateway', 'credits')}>Your credits</button></p>
            <div className="ai-filters">
              <SearchBox value={shape.text} onChange={(text) => change({ text })} placeholder="Find a model" />
              <select aria-label="Made by" value={shape.author} onChange={(e) => change({ author: e.target.value })}>
                <option value="">All makers ({all.length})</option>
                {authorsOf(all).map(([id, count]) => <option key={id} value={id}>{authorName(id)} ({count})</option>)}
              </select>
              <select aria-label="Kind" value={shape.kind} onChange={(e) => change({ kind: e.target.value })}>
                <option value="">All kinds</option>
                {kindsOf(all).map(([id, count]) => <option key={id} value={id}>{inWords(id)} ({count})</option>)}
              </select>
            </div>
            {!shown.length ? <Card><Empty title={all.length ? 'No model matches' : 'Cloudflare lists no models of other providers for this account'} action={chosen && <Button onClick={() => change({ text: '', author: '', kind: '' })}>Show all models</Button>} /></Card>
              : <div className="grid">{shown.map((m) => <ListedCard key={m.model_id} model={m} />)}</div>}
          </div>
        );
      }}
    </Async>
  );
}

function ListedCard({ model: m }: { model: Listed }) {
  const Icon = iconOf(inWords(m.modality)), prices = leadPrices(m);
  return (
    <button className="card ai-model pick" onClick={() => go('ai', m.model_id)}>
      <span className="top"><span className="chip-icon"><Icon size={14} /></span><span className="truncate">{authorName(m.author)}</span><span>{m.context_length ? <>Context <b>{tokens(m.context_length)}</b></> : inWords(m.modality)}</span></span>
      <h3>{m.name}</h3>
      {m.description && <span className="about">{m.description}</span>}
      <span className="end">
        {prices.map((p) => <span key={p.unit}><b>{p.amount}</b> {p.unit}</span>)}
        {onlyOwnKey(m) && <Badge status="off" label="Own key only" />}
        {m.zdr && <span title="Zero data retention: the provider does not keep prompts and answers">Keeps nothing</span>}
      </span>
    </button>
  );
}

/* ---------- One model ---------- */

export function OtherModel({ id, tab }: { id: string; tab?: string }) {
  const query = useListed(id), m = query.data, code = tab === 'code';
  return (
    <Page
      title={m?.name ?? id} back={{ label: 'Models of other providers', onClick: () => go('ai', 'others') }} part={code ? 'Code' : undefined}
      sub={m && <span className="row wrap" style={{ gap: 6 }}>
        <span className="stat-pill">{authorName(m.author)}</span><span className="stat-pill">{inWords(m.modality)}</span>
        {!!m.context_length && <span className="stat-pill">Context <b>{tokens(m.context_length)}</b></span>}
        {!!m.max_output_tokens && <span className="stat-pill">Longest answer <b>{tokens(m.max_output_tokens)}</b></span>}
      </span>}
      actions={link(m?.external_info) && <Button onClick={() => bridge.openExternal(link(m!.external_info)!)}><ExternalLink size={14} /> About this model</Button>}
    >
      <Async query={query} needs={NEEDS} bare rows={8}>
        {(model) => !model ? <Card><Empty title="This model is not in the catalog" action={<Button onClick={() => go('ai', 'others')}>See all models</Button>}>Cloudflare may have taken it out.</Empty></Card> : (
          <div className="stack">
            {model.banner?.text && <div className={`note-box ${model.banner.severity === 'info' ? '' : 'gw-alert'}`}><TriangleAlert size={16} /><div className="grow">{model.banner.title && <b>{model.banner.title} </b>}{model.banner.text}</div></div>}
            <Tabs tabs={MODEL_TABS} value={code ? 'code' : 'try'} onChange={(next) => go('ai', id, next)} />
            {code ? <CodeFor id={id} input={sample(model.schema?.input)} /> : <TryOther key={id} model={model} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

interface Paid { agreed: boolean; gateway: string; fresh: boolean }

/** The forms are those of the other models. Only the way there differs, and who is paid. */
function TryOther({ model }: { model: Listed }) {
  const account = useAccount(), own = onlyOwnKey(model);
  const [{ agreed, gateway, fresh }, change] = useKept<Paid>(['ai-paid', account.id], { agreed: false, gateway: 'default', fresh: false });
  const gateways = useResource(SECTIONS['ai-gateway'][0]).query.data?.rows as Gateway[] | undefined;
  const balance = useApi(['ai-gateway-credits', account.id, 'balance'], () => get<Balance>(`/accounts/${account.id}/ai-gateway/billing/credit-balance`)).data?.balance;
  const chosen = gateways?.find((g) => g.id === gateway), names = [...new Set(['default', gateway, ...(gateways ?? []).map((g) => g.id)])];
  const provider = pricesOf(model)[0]?.name ?? authorName(model.author), empty = !own && balance !== undefined && balance <= 0;
  const pay = (
    <section className="card pad stack tight">
      <h2>How it is paid</h2>
      <Field label="Gateway" hint="Your requests go through it.">
        <select value={gateway} onChange={(e) => { const { value } = e.target; change((p) => ({ ...p, gateway: value })); }}>{names.map((g) => <option key={g} value={g}>{g}</option>)}</select>
      </Field>
      <dl className="kv-list">
        <dt className="muted small">Credits left</dt>
        <dd>{balance === undefined ? dash : cents(balance)} <button type="button" className="link go small" onClick={() => go('ai-gateway', 'credits')}>Open credits</button></dd>
      </dl>
      {(own || chosen?.byok_only) && <p className="small muted"><KeyRound size={13} className="gw-inline" /> {own ? `Only works with your own key of ${provider}.` : 'This gateway only takes your own keys.'} {chosen && <button type="button" className="link go" onClick={() => go('ai-gateway', 'ai-gateway', gateway, 'keys')}>Provider keys</button>}</p>}
      {chosen?.collect_logs && <p className="small muted">This gateway stores prompts and answers in its logs.</p>}
      <label className="row between small"><span>Answer anew, not from the cache</span><Switch label="Answer anew, not from the cache" checked={fresh} onChange={(on) => change((p) => ({ ...p, fresh: on }))} /></label>
    </section>
  );
  const about = <>{pay}<AboutListed model={model} /></>;
  if (!agreed) return (
    <div className="ai-play">
      <Card>
        <Empty title="Every run costs money" action={<Button kind="primary" onClick={() => change((p) => ({ ...p, agreed: true }))}>I understand</Button>}>
          {own ? `${provider} bills the key that is stored in your gateway.` : 'Cloudflare takes the price of each answer from your credits. If your gateway has a key of the provider, that key is billed instead.'} There is no free part. {empty && 'You have no credits left, so requests fail without a key of your own.'}
        </Empty>
      </Card>
      <div className="ai-side">{about}</div>
    </div>
  );
  return (
    <Through value={{ gateway, fresh, cost: own ? `Every run costs money. ${provider} bills your own key.` : 'Every run costs money, paid with your credits or your own key.' }}>
      <Workbench model={asModel(model)} schema={model.schema ?? {}} example={model.examples?.find((e) => e.input)?.input} about={about} />
    </Through>
  );
}

function AboutListed({ model: m }: { model: Listed }) {
  const prices = pricesOf(m), row = (label: string, value: ReactNode) => <><dt className="muted small">{label}</dt><dd>{value}</dd></>;
  return (
    <section className="card pad stack tight">
      <h2>About this model</h2>
      {m.description && <p className="muted small">{m.description}</p>}
      <dl className="kv-list">
        <dt className="muted small">Model ID</dt>
        <dd className="row" style={{ gap: 4 }}><span className="mono break">{m.model_id}</span><CopyButton text={m.model_id} label="Copy model ID" /></dd>
        {!!m.context_length && row('Context', `${num(m.context_length)} tokens`)}
        {!!m.max_output_tokens && row('Longest answer', `${num(m.max_output_tokens)} tokens`)}
        {row('Keeps prompts', m.zdr ? `No${m.zdr_comment ? `. ${m.zdr_comment}` : ', if the gateway asks for that'}` : 'Perhaps, as the provider decides')}
      </dl>
      {prices.map((p) => (
        <div key={p.id} className="am-price">
          <div className="row between"><h3>{p.name}</h3>{p.byok && <Badge status="off" label="Own key only" />}</div>
          {!p.groups.length && <p className="small muted">The price is not known.</p>}
          {p.groups.map((g, i) => <div key={i}>{g.label && <p className="small muted">{g.label}</p>}{g.rates.map((r) => <p key={r.unit}><b>{r.amount}</b> <span className="muted small">{r.unit}</span></p>)}</div>)}
        </div>
      ))}
      {link(m.terms) && <button className="link go small" onClick={() => bridge.openExternal(m.terms!)}>Terms of use</button>}
    </section>
  );
}
