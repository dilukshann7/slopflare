import { CircleAlert, CircleCheck, FileSearch, LoaderCircle, Search } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { errorKinds, hasSource, health, type Health, type Stats } from '../lib/ai-search';
import { useApi } from '../lib/api';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { ago, bytes, dash, num } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, total, type RangeId } from '../lib/ranges';
import { Figures, Tile } from '../ui/figures';
import { Async, Button, Card, Segmented } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { CodeBlock } from './ai-code';
import { NEEDS, open, useSave, useStats, type SearchTabProps } from './ai-search-data';
import { usePolling } from './compute-parts';
import { Remarks } from './stores';

const ICONS = { good: CircleCheck, busy: LoaderCircle, warn: CircleAlert, bad: CircleAlert, none: FileSearch };

export function SearchOverview({ instance: i, space, range }: SearchTabProps) {
  const query = useStats(space, i.id), s = query.data;
  usePolling(`ai-search-stats-${space}-${i.id}`, !!(s?.queued || s?.running), 8000, query.refetch);
  return (
    <div className="stack">
      <Async query={query} bare needs={NEEDS} rows={4}>
        {(stats) => <State instance={i} space={space} stats={stats} state={health(i, stats)} />}
      </Async>
      <Searches id={i.id} space={space} rangeId={range} fresh={!!s && health(i, s).files === 0} />
      <Connect id={i.id} space={space} />
    </div>
  );
}

function State({ instance: i, space, stats: s, state }: Pick<SearchTabProps, 'instance' | 'space'> & { stats: Stats; state: Health }) {
  const save = useSave(space, i.id), Icon = ICONS[state.tone], kinds = errorKinds(s);
  const at = s.last_activity ?? i.last_activity;
  return (
    <div className="stack">
      <section className={`card am-state ${state.tone}`}>
        <Icon size={20} className={state.tone === 'busy' ? 'spin' : undefined} />
        <div className="grow"><h2>{state.title}</h2><p>{state.text}</p></div>
        {!!s.error && <Button onClick={() => open(space, i.id, 'files', 'error')}>Show failed files</Button>}
        {i.paused && <Button busy={save.isPending} onClick={() => save.mutate({ change: { paused: false }, seen: i, done: 'New files are picked up again' })}>Go on</Button>}
        {state.files === 0 && !hasSource(i) && <Button kind="primary" onClick={() => open(space, i.id, 'files')}>Add files</Button>}
      </section>
      {!!state.files && (
        <div className="tiles">
          <Tile label="Can be found" value={num(s.completed ?? 0)} note={`of ${num(state.files)} files`} />
          <Tile label="Waiting" value={num((s.queued ?? 0) + (s.running ?? 0) + (s.outdated ?? 0))} note={s.outdated ? `${num(s.outdated)} of them out of date` : 'To be indexed'} />
          <Tile label="Failed" value={num(s.error ?? 0)} note={s.skipped ? `${num(s.skipped)} more left out` : 'None left out'} />
          <Tile label="Pieces" value={s.engine?.vectorize ? num(s.engine.vectorize.vectorsCount) : dash} note="Each can be found by itself" />
          <Tile label="Stored" value={s.engine?.r2 ? bytes(s.engine.r2.payloadSizeBytes + s.engine.r2.metadataSizeBytes) : dash} note={at ? `Last change ${ago(at)}` : 'No change yet'} />
        </div>
      )}
      {!!s.error && kinds.length > 0 && <Card title="Why files failed" pad><ul className="am-list">{kinds.map((k) => <li key={k.name}>{k.name}{k.count !== null && `: ${num(k.count)}`}</li>)}</ul></Card>}
    </div>
  );
}

interface Group { count: number; dimensions: { time: string; namespaceId: string } }
/** Two namespaces can have an instance with the same name. If Cloudflare names none of them as the app does, everything counts. */
const mine = <T extends { dimensions: { namespaceId: string } }>(rows: T[], space: string) => (rows.some((r) => r.dimensions.namespaceId === space) ? rows.filter((r) => r.dimensions.namespaceId === space) : rows);

function Searches({ id, space, rangeId, fresh }: { id: string; space: string; rangeId: RangeId; /** Without files, so that there may be nothing to draw. */ fresh: boolean }) {
  const account = useAccount();
  const query = useApi(['ai-search-figures', account.id, space, id, rangeId], async () => {
    const range = rangeOf(rangeId), filter = 'instanceId: $id, datetime_geq: $since, datetime_leq: $until', rest = `limit: 5000, filter: { ${filter} }, orderBy: [${range.field}_ASC]`, dimensions = `dimensions { time: ${range.field} namespaceId }`;
    const data = await figures<{ meaning: Group[]; words: Group[]; tokens: (Group & { sum: { tokens: number } })[] }>(account.id, `query AiSearchInstance($account: string!, $id: string!, $since: Time!, $until: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        meaning: aiSearchSemanticQueriesAdaptiveGroups(${rest}) { count ${dimensions} }
        words: aiSearchFulltextQueriesAdaptiveGroups(${rest}) { count ${dimensions} }
        tokens: aiSearchIngestionTokensAdaptiveGroups(${rest}) { sum { tokens } ${dimensions} }
      } }
    }`, { id, since: range.since, until: range.until });
    return { range, meaning: mine(data?.meaning ?? [], space), words: mine(data?.words ?? [], space), tokens: mine(data?.tokens ?? [], space) };
  }, { keep: true });
  return (
    <Figures query={query} what="how often it is searched" needs={ANALYTICS}>
      {({ range, meaning, words, tokens }) => {
        const points = pointNames(range), of = (rows: Group[]) => course(range, rows, (g) => g.dimensions.time, (g) => g.count, 'sum');
        const a = of(meaning), b = of(words), read = course(range, tokens, (g) => g.dimensions.time, (g) => g.sum.tokens, 'sum');
        return fresh && !total(a) && !total(b) && !total(read) ? null : (
          <div className="stack tight">
            <Trends>
              <Trend title="Searches" icon={Search} value={num(total(a) + total(b))} note={total(a) + total(b) ? `In the last ${range.label}` : `Nobody searched in the last ${range.label}`} bars points={points} lines={[{ name: 'By meaning', values: a }, { name: 'By words', values: b }]} />
              <Trend title="Tokens indexed" icon={FileSearch} value={num(total(read))} note={`In the last ${range.label}`} bars points={points} lines={[{ name: 'Tokens', values: read }]} />
            </Trends>
            <Remarks>{pointNote(range)} Cloudflare estimates these figures, and counts a search that is repeated by itself more than once.</Remarks>
          </div>
        );
      }}
    </Figures>
  );
}

/** The code for an app. */
function Connect({ id, space }: { id: string; space: string }) {
  const account = useAccount(), [kind, setKind] = useState<'worker' | 'http'>('worker');
  const code = kind === 'worker'
    ? `// Binding in wrangler.jsonc:\n// "ai_search_namespaces": [{ "binding": "AI_SEARCH", "namespace": "${space}" }]\nconst found = await env.AI_SEARCH.get('${id}').search({\n  messages: [{ role: 'user', content: 'How do I reset my password?' }],\n});`
    : `curl https://api.cloudflare.com/client/v4/accounts/${account.id}/ai-search/namespaces/${space}/instances/${id}/search \\\n  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\\n  --header "Content-Type: application/json" \\\n  --data '{ "query": "How do I reset my password?" }'`;
  return (
    <Card title="Use it in an app" pad actions={<Segmented label="Language" value={kind} onChange={setKind} options={[['worker', 'Worker'], ['http', 'cURL']]} />}>
      <div className="stack tight">
        <CodeBlock label={kind === 'worker' ? 'Worker' : 'cURL'} code={code} />
        <p className="small muted">{kind === 'http' ? 'The API token needs the permission AI Search Run.' : 'A Worker needs no token.'} For an answer instead of a list, use {kind === 'http' ? 'chat/completions' : 'chatCompletions()'}. Websites can use the <button type="button" className="link go" onClick={() => open(space, id, 'public')}>public address</button>.</p>
      </div>
    </Card>
  );
}
