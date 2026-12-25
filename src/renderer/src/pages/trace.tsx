import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, ChevronRight, ExternalLink, Info, Minus, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, useAction } from '../lib/api';
import { num } from '../lib/format';
import { go } from '../lib/route';
import { canChange, countRules, EMPTY, hasBody, METHODS, onlyHits, outcome, readTrace, traceBody, withScheme, zoneOf, type Outcome, type Target, type TraceForm, type TraceNode, type TraceResult } from '../lib/trace';
import type { Zone } from '../lib/types';
import { ask, Badge, Button, Card, CopyButton, Empty, Field, FormError, Page, Segmented, Switch } from '../ui/kit';
import { allCountries } from '../ui/rule-editor';
import { OpenInCloudflare } from './compute-parts';
import './network.css';
import './tools.css';

const NEEDS = 'Allow Request Tracer Read';
const DOCS = 'https://developers.cloudflare.com/rules/simulator/limitations/';

interface Kept {
  form: TraceForm;
  /** The answer, with the request that it belongs to. */
  done?: { result: TraceResult; form: TraceForm; zone?: Zone };
}

/** Somebody who follows a link from the result finds it again on the way back. It is never written to disk. */
function useKept() {
  const account = useAccount();
  const client = useQueryClient();
  const key = ['trace', account.id];
  const { data } = useQuery<Kept>({ queryKey: key, queryFn: skipToken, initialData: { form: EMPTY }, staleTime: Infinity });
  return [data as Kept, (change: Partial<Kept>) => client.setQueryData<Kept>(key, (old) => ({ ...(old ?? { form: EMPTY }), ...change }))] as const;
}

export function Trace() {
  const account = useAccount();
  const zones = useZones();
  const [{ form: kept, done }, keep] = useKept();
  // Fields need their new value at once. The cache tells its readers a moment later, and then the cursor jumps to the end.
  const [form, setForm] = useState(kept);
  useEffect(() => { keep({ form }); }, [form]);
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const [more] = useState(() => !!(form.headers || form.cookies || form.bot));
  const set = (change: Partial<TraceForm>) => setForm((old) => ({ ...old, ...change }));

  const run = useAction(async ({ body, form, zone }: { body: Record<string, unknown>; form: TraceForm; zone?: Zone }) => {
    const { result } = await call<TraceResult>({ method: 'POST', path: `/accounts/${account.id}/request-tracer/trace`, body });
    keep({ done: { result: result ?? {}, form, zone } });
  }, {
    needs: NEEDS, inline: true,
    // In a narrow window the result is below the form.
    onDone: () => { requestAnimationFrame(() => results.current?.querySelector('.card')?.scrollIntoView({ block: 'nearest' })); },
  });

  const submit = async () => {
    setAttempt(attempt + 1);
    const request = traceBody(form);
    if ('problem' in request) return setProblem(request.problem);
    const zone = zones.data && zoneOf(withScheme(form.url), zones.data);
    if (zones.data && !zone) return setProblem('This address belongs to none of the domains in this account.');
    setProblem(undefined);
    if (form.send && canChange(form.method) && !(await ask({ title: `Send ${form.method} to your server?`, body: <>Your server gets this request as if a visitor had sent it, and may create, change or delete something.<br /><span className="mono">{withScheme(form.url)}</span></>, action: 'Send and trace' }))) return;
    run.mutate({ body: request.body, form, zone });
  };

  return (
    <Page title="Trace" sub="See which rules and settings of your domains a request would meet." actions={<OpenInCloudflare path="rules/simulator" />}>
      <div className="trace">
        <Card title="Request" pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!run.isPending) void submit(); }}>
            <div className="trace-address">
              <Field label="Method"><select value={form.method} onChange={(e) => set({ method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
              <Field label="Address"><input value={form.url} placeholder={`https://${zones.data?.[0]?.name ?? 'example.com'}/login`} spellCheck={false} autoComplete="off" onChange={(e) => set({ url: e.target.value })} /></Field>
            </div>
            <Field label="Visitor’s country" hint={form.country ? 'Sets only the country. A rule about a continent, region or city may give another answer.' : undefined}>
              <select value={form.country} onChange={(e) => set({ country: e.target.value })}><option value="">Not set</option>{allCountries().filter(([code]) => code !== 'T1' && code !== 'XX').map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select>
            </Field>
            {hasBody(form.method) && <Field label="Body" hint="Sent as plain text"><textarea rows={3} value={form.body} spellCheck={false} onChange={(e) => set({ body: e.target.value })} /></Field>}
            <details className="net-more" open={more}>
              <summary>Headers, cookies and bot score</summary>
              <div className="stack">
                <Field label="Headers, one per line"><textarea rows={3} value={form.headers} placeholder={'User-Agent: Mozilla/5.0\nAccept-Language: de'} spellCheck={false} onChange={(e) => set({ headers: e.target.value })} /></Field>
                <Field label="Cookies, one per line"><textarea rows={2} value={form.cookies} placeholder="session=abc123" spellCheck={false} onChange={(e) => set({ cookies: e.target.value })} /></Field>
                <Field label="Bot score" hint="From 1, surely a bot, to 99, surely a person"><input value={form.bot} inputMode="numeric" autoComplete="off" onChange={(e) => set({ bot: e.target.value })} /></Field>
              </div>
            </details>
            <div className="inset switches">
              <div className="setting"><div className="grow"><h3>Pass challenges</h3><p>Goes on after a check, as if the visitor had solved it.</p></div><Switch label="Pass challenges" checked={form.skipChallenge} onChange={(skipChallenge) => set({ skipChallenge })} /></div>
              <div className="setting"><div className="grow"><h3>Send it to your server</h3><p>{form.send ? 'Your server gets this request like one from a visitor, unless a rule stops it.' : 'Off: the trace ends when all rules were checked, and your server notices nothing.'}</p></div><Switch label="Send it to your server" checked={form.send} onChange={(send) => set({ send })} /></div>
            </div>
            <FormError error={problem ?? run.error} attempt={attempt} />
            <div className="row wrap"><Button type="submit" kind="primary" busy={run.isPending}>{!run.isPending && <Play size={14} />} Run trace</Button><span className="small muted grow">A trace is a simulation. It changes no rule and no setting.</span></div>
          </form>
        </Card>
        <div className="stack" ref={results}>
          {done ? <Result key={JSON.stringify(done.form)} {...done} old={run.isPending} /> : (
            <Card><Empty title="Nothing traced yet">Enter an address of one of your domains. Cloudflare then shows step by step which of your rules match, what they do, and what the visitor would get.</Empty></Card>
          )}
        </div>
      </div>
    </Page>
  );
}

const OUTCOMES: Record<Exclude<Outcome['kind'], 'unexplained'>, { status: string; label: string; text: (by?: string) => string }> = {
  blocked: { status: 'blocked', label: 'Blocked', text: (by) => `The rule “${by}” blocks this request.` },
  challenged: { status: 'pending', label: 'Checked first', text: (by) => `The rule “${by}” shows the visitor a check first.` },
  redirected: { status: 'pending', label: 'Redirected', text: (by) => `The rule “${by}” sends the visitor to another address.` },
  through: { status: 'success', label: 'Gets through', text: () => 'No rule in this trace blocks, challenges or redirects the request.' },
};

function Result({ result, form, zone, old }: NonNullable<Kept['done']> & { old: boolean }) {
  const [all, setAll] = useState<'matched' | 'all'>('matched');
  const nodes = readTrace(result.trace);
  const { matched, all: total } = countRules(nodes);
  const end = outcome(nodes, form.skipChallenge, result.status_code);
  const words = end.kind === 'unexplained'
    ? { status: 'unknown', label: `Answer ${result.status_code}`, text: () => `No rule in this trace explains it.${form.send ? ' The answer may come from your server.' : ''}` }
    : OUTCOMES[end.kind];
  const shown = all === 'all' ? nodes : onlyHits(nodes);
  const url = withScheme(form.url);
  if (!nodes.length) return <Card><Empty title="Cloudflare returned no steps">The address may not be on Cloudflare, or no rule of the domain is turned on.</Empty></Card>;
  return (
    <div className={`stack ${old ? 'stale' : ''}`} aria-busy={old}>
      <Card pad title={<><h2>Result</h2><Badge status={words.status} label={words.label} /></>} actions={<CopyButton label="Copy the answer as JSON" text={JSON.stringify(result, null, 2)} />}>
        <div className="stack tight">
          <p className="trace-line"><span className="tag">{form.method}</span> <span className="mono break">{url}</span></p>
          <p>{words.text(end.by)}</p>
          <dl className="facts">
            <div><dt>Rules that match</dt><dd>{num(matched)} of {num(total)}</dd></div>
            <div><dt>Status code</dt><dd>{result.status_code ?? '\u2013'}</dd></div>
            {!form.send && <div><dt>Your server</dt><dd>Not asked</dd></div>}
          </dl>
        </div>
      </Card>
      <Card title="Steps" actions={<Segmented label="Steps to show" value={all} onChange={setAll} options={[['matched', 'Matched'], ['all', 'All']]} />}>
        {shown.length ? <ol className="trace-tree">{shown.map((n) => <StepRow key={n.id} node={n} zone={zone} top />)}</ol> : <p className="tools-sub">Nothing matches this request. Choose “All” to see what was checked.</p>}
        <div className="note-box rule-note"><Info size={16} /><div>A trace leaves out IP access rules, load balancing, and rules that are turned off. <button type="button" className="link go" onClick={() => bridge.openExternal(DOCS)}>What else is missing <ExternalLink size={12} /></button></div></div>
      </Card>
    </div>
  );
}

const openTarget = (target: Target, zone?: Zone) => ('page' in target ? () => go(...target.page) : zone && (() => go('zones', zone.id, ...target.zone)));

function StepRow({ node, zone, top }: { node: TraceNode; zone?: Zone; top?: boolean }) {
  const more = !!(node.steps.length || node.expression || node.parameters || node.cacheKey || node.cache);
  const link = node.target && openTarget(node.target.to, zone);
  const state = node.matched ? 'Matches' : node.hit ? 'Contains a match' : 'No match';
  const line = (
    <>
      {more ? <ChevronRight size={14} className="trace-arrow" /> : <span className="trace-arrow" />}
      <span className="trace-state" title={state}>{node.hit ? <Check size={13} /> : <Minus size={13} />}<span className="sr">{state}:</span></span>
      <span className="trace-name break">{node.title}</span>
      {node.action && <span className="tag plain">{node.action}</span>}
      {node.origin && <span className="small faint">{node.origin}</span>}
    </>
  );
  return (
    <li className="trace-step" data-hit={node.hit || undefined} data-top={top}>
      {more ? (
        <details open={node.hit && node.steps.length > 0}>
          <summary>{line}</summary>
          <div className="trace-inside">
            {node.expression && <div><span className="small muted">Condition</span><code>{node.expression}</code></div>}
            {node.parameters && <div><span className="small muted">What it does</span><pre>{node.parameters}</pre></div>}
            {node.cacheKey && <div><span className="small muted">Cache key</span><code>{node.cacheKey}</code></div>}
            {node.cache && <div><span className="small muted">Parts of the cache key</span><pre>{node.cache}</pre></div>}
            {node.steps.length > 0 && <ol className="trace-tree">{node.steps.map((n) => <StepRow key={n.id} node={n} zone={zone} />)}</ol>}
          </div>
        </details>
      ) : <div className="trace-plain">{line}</div>}
      {link && <button type="button" className="link go small trace-link" onClick={link}>Open {node.target!.label} <ArrowRight size={12} /></button>}
    </li>
  );
}
