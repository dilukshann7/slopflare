import { ChartNoAxesColumn, Gauge, Layers, Trash2 } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, useAction, useApi } from '../lib/api';
import { ANALYTICS, figures, ms } from '../lib/data-metrics';
import { ago, dash, dateTime, num } from '../lib/format';
import { usd } from '../lib/gateway';
import { leave } from '../lib/leave';
import { course, finest, pointNames, pointNote, rangeOf, total, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { FREE_VECTORS, keptNow, makersFor, metricName, METRICS, PAID_VECTORS, seenUpTo, summary, vectorCost, type Metric } from '../lib/vectorize';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Button, Card, Empty, Page, Segmented, Tabs } from '../ui/kit';
import { useResource, type MoreColumn } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { CodeBlock } from './ai-code';
import { Line } from './gateway-parts';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';
import { NEEDS, open, useIndex, useInfo, useMonth, type VectorTabProps } from './vectorize-data';
import { VectorFilters } from './vectorize-filters';
import { VectorTry } from './vectorize-try';
import { Vectors } from './vectorize-vectors';
import './ai.css';
import './gateway.css';
import './gateway-rules.css';
import './ai-more.css';

/* ---------- The list ---------- */

const LIST = SECTIONS.vectorize[0];

export function VectorMonth() {
  const query = useMonth(), list = useResource(LIST).query.data, names = list && !list.more ? list.rows.map((r) => String(r.name)) : undefined;
  return (
    <Figures query={query} what="what Vectorize used this month" needs={ANALYTICS}>
      {({ searches, stored }) => {
        const searched = total([...searches.values()].map((s) => s.dimensions)), kept = keptNow(stored, names);
        if (!searched && !kept) return null;
        const cost = vectorCost(searched, kept);
        return (
          <div className="stack tight">
            <div className="tiles">
              <Allowance label="Dimensions searched" value={searched} free={FREE_VECTORS.searched} per="a month" />
              <Allowance label="Dimensions stored" value={kept} free={FREE_VECTORS.stored} per="in total" />
            </div>
            <Remarks>
              Searches since the first of the month, for all indexes. Workers Paid includes {num(PAID_VECTORS.searched)} searched and {num(PAID_VECTORS.stored)} stored{cost ? `, and what is beyond costs about ${usd(cost)} so far` : ''}. A vector of 768 numbers has 768 dimensions. Cloudflare estimates these figures.
            </Remarks>
          </div>
        );
      }}
    </Figures>
  );
}
const Stored = ({ row }: { row: Row }) => { const { data } = useMonth(); return <>{num(data?.stored.get(String(row.name))?.vectorCount)}</>; };
const Searched = ({ row }: { row: Row }) => { const { data } = useMonth(); return <>{data ? num(data.searches.get(String(row.name))?.count ?? 0) : dash}</>; };
export const VECTOR_COLUMNS: MoreColumn[] = [{ label: 'Vectors', cell: Stored }, { label: 'Requests this month', cell: Searched }];

/* ---------- One index ---------- */

type TabId = 'overview' | 'try' | 'vectors' | 'filters';
const TABS: { id: TabId; label: string; body: ComponentType<VectorTabProps> }[] = [
  { id: 'overview', label: 'Overview', body: Overview },
  { id: 'try', label: 'Try it', body: VectorTry },
  { id: 'vectors', label: 'Vectors', body: Vectors },
  { id: 'filters', label: 'Filters', body: VectorFilters },
];

export function VectorIndexPage({ id: name, tab }: ItemProps) {
  const { query } = useIndex(name), [range, setRange] = useRange('vectorize', '30d');
  const now = TABS.find((t) => t.id === tab) ?? TABS[0], Body = now.body, index = query.data;
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={name} back={{ label: 'Vectorize', onClick: () => go('vectorize') }} part={now.id === 'overview' ? undefined : now.label}
      sub={index && !gone ? [index.description, summary(index)].filter(Boolean).join('. ') : undefined}
      actions={index && !gone && now.id === 'overview' && <RangePicker value={range} onChange={setRange} options={['24h', '7d', '30d']} />}
    >
      {gone ? <Card><Empty title="This index no longer exists" action={<Button onClick={() => go('vectorize')}>Show all indexes</Button>}>It may have been deleted elsewhere.</Empty></Card> : (
        <>
          <Tabs tabs={TABS.map((t): [string, string] => [t.id, t.label])} value={now.id} onChange={(next) => open(name, next)} />
          <Async query={query} bare needs={NEEDS} rows={8}>{(i) => <Body key={now.id} index={i} />}</Async>
        </>
      )}
    </Page>
  );
}

function Overview({ index: i }: VectorTabProps) {
  const info = useInfo(i.name), [range] = useRange('vectorize', '30d'), metric = METRICS[i.config.metric as Metric];
  return (
    <div className="stack">
      <Async query={info} bare needs={NEEDS} rows={3}>
        {(d) => {
          const upTo = seenUpTo(d);
          return (
            <div className="stack">
              <div className="tiles">
                <Tile label="Vectors" value={num(d.vectorCount)} note={d.vectorCount ? 'Can be found' : 'None yet'} />
                <Tile label="Dimensions" value={num(d.dimensions ?? i.config.dimensions)} note="Numbers in each vector" />
                <Tile label="Compared by" value={metricName(i.config.metric) || dash} note={metric?.about} />
                <Tile label="Up to date" value={upTo ? ago(upTo) : dash} note={upTo ? 'Last change that was worked in' : 'No change yet'} />
              </div>
              {d.vectorCount === 0 && (
                <Card>
                  <Empty title="Nothing to find yet" action={<div className="row"><Button onClick={() => open(i.name, 'filters')}>Set up filters</Button><Button kind="primary" onClick={() => bridge.openExternal('https://developers.cloudflare.com/vectorize/best-practices/insert-vectors/')}>How to add vectors</Button></div>}>
                    A Worker or Wrangler puts vectors in. If you want to filter by a field, set it up first: vectors that are already in the index are not covered.
                  </Empty>
                </Card>
              )}
            </div>
          );
        }}
      </Async>
      {info.data?.vectorCount !== 0 && <Activity name={i.name} rangeId={range} />}
      <Connect name={i.name} dimensions={i.config.dimensions} />
      <Remove index={i} vectors={info.data?.vectorCount} />
    </div>
  );
}

interface Searches { count: number; quantiles: { requestDurationMsP50: number; requestDurationMsP95: number }; dimensions: { time: string } }
interface Kept { max: { vectorCount: number }; dimensions: { time: string } }
function Activity({ name, rangeId }: { name: string; rangeId: RangeId }) {
  const account = useAccount();
  const query = useApi(['vectorize-figures', account.id, name, rangeId], async () => {
    const range = rangeOf(rangeId), vars = { name, since: range.since, until: range.until };
    const data = await figures<{ all: (Omit<Searches, 'dimensions'> & { sum: { queriedVectorDimensions: number } })[]; searches: Searches[]; failed: { count: number }[]; stored: Kept[] }>(account.id, `query VectorizeIndex($account: string!, $name: string!, $since: Time!, $until: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        all: vectorizeV2QueriesAdaptiveGroups(limit: 1, filter: { indexName: $name, datetime_geq: $since, datetime_leq: $until }) { count sum { queriedVectorDimensions } quantiles { requestDurationMsP50 requestDurationMsP95 } }
        searches: vectorizeV2QueriesAdaptiveGroups(limit: 5000, filter: { indexName: $name, datetime_geq: $since, datetime_leq: $until }, orderBy: [${range.field}_ASC]) { count quantiles { requestDurationMsP50 requestDurationMsP95 } dimensions { time: ${range.field} } }
        failed: vectorizeV2QueriesAdaptiveGroups(limit: 1, filter: { indexName: $name, requestStatus_neq: "2xx", datetime_geq: $since, datetime_leq: $until }) { count }
        stored: vectorizeV2StorageAdaptiveGroups(limit: 5000, filter: { indexName: $name, datetime_geq: $since, datetime_leq: $until }, orderBy: [${range.field}_ASC]) { max { vectorCount } dimensions { time: ${range.field} } }
      } }
    }`, vars);
    return { range, all: data?.all[0], searches: data?.searches ?? [], failed: data?.failed[0]?.count ?? 0, stored: data?.stored ?? [] };
  }, { keep: true });
  return (
    <Figures query={query} what="how often it is searched" needs={ANALYTICS}>
      {({ range, all, searches, failed, stored }) => {
        const points = pointNames(range), each = finest(range), time = (g: { dimensions: { time: string } }) => g.dimensions.time;
        const counts = course(range, searches, time, (g) => g.count, 'sum');
        return (
          <div className="stack tight">
            <Trends>
              <Trend title="Requests" icon={ChartNoAxesColumn} value={num(all?.count ?? 0)} note={all?.count ? `${num(all.sum.queriedVectorDimensions)} dimensions searched, ${failed ? num(failed) : 'none'} failed` : `Nobody asked in the last ${range.label}`} bars points={points} lines={[{ name: 'Requests', values: counts }]} />
              <Trend title="Time for an answer" icon={Gauge} value={all?.count ? ms(all.quantiles.requestDurationMsP50) : dash} note={all?.count ? `19 of 20 within ${ms(all.quantiles.requestDurationMsP95)}` : 'Half are quicker than this'} format={ms} points={pointNames(each)} lines={[{ name: 'Half within', values: course(each, searches, time, (g) => g.quantiles.requestDurationMsP50, 'max') }, { name: '19 of 20 within', values: course(each, searches, time, (g) => g.quantiles.requestDurationMsP95, 'max') }]} />
              <Trend title="Vectors stored" icon={Layers} value={stored.length ? num(stored.at(-1)!.max.vectorCount) : dash} note={`Over the last ${range.label}`} points={points} lines={[{ name: 'Vectors', values: course(range, stored, time, (g) => g.max.vectorCount, 'last') }]} />
            </Trends>
            <Remarks>{pointNote(range, true)} Cloudflare estimates these figures.</Remarks>
          </div>
        );
      }}
    </Figures>
  );
}

function Connect({ name, dimensions }: { name: string; dimensions?: number }) {
  const account = useAccount(), [kind, setKind] = useState<'worker' | 'http'>('worker'), maker = makersFor(dimensions)[0]?.[0];
  const made = maker ? `const { data } = await env.AI.run('${maker}', { text: ['red running shoes'] });\nconst found = await env.VECTORS.query(data[0], { topK: 5, returnMetadata: 'all' });` : `// \`numbers\` has ${dimensions ?? 'as many'} numbers, from the model that also made the vectors in the index.\nconst found = await env.VECTORS.query(numbers, { topK: 5, returnMetadata: 'all' });`;
  const code = kind === 'worker'
    ? `// Bindings in wrangler.jsonc:\n// "vectorize": [{ "binding": "VECTORS", "index_name": "${name}" }]${maker ? ',\n// "ai": { "binding": "AI" }' : ''}\n${made}`
    : `curl https://api.cloudflare.com/client/v4/accounts/${account.id}/vectorize/v2/indexes/${name}/query \\\n  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \\\n  --header "Content-Type: application/json" \\\n  --data '{ "vector": [0.012, -0.034, …], "topK": 5, "returnMetadata": "all" }'`;
  return (
    <Card title="Use it in an app" pad actions={<Segmented label="Language" value={kind} onChange={setKind} options={[['worker', 'Worker'], ['http', 'cURL']]} />}>
      <div className="stack tight">
        <CodeBlock label={kind === 'worker' ? 'Worker' : 'cURL'} code={code} />
        <p className="small muted">{kind === 'http' ? `The API token needs the permission Vectorize Read. The list has to have ${num(dimensions)} numbers.` : 'A Worker needs no token.'} Always use the same model for searching and for storing.</p>
      </div>
    </Card>
  );
}

function Remove({ index: i, vectors }: VectorTabProps & { vectors?: number }) {
  const { path, listKey } = useIndex(i.name);
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: `${i.name} deleted`, refresh: [listKey], needs: NEEDS, onDone: () => leave(['vectorize', 'vectorize', i.name], 'vectorize') });
  const start = async () => {
    if (await ask({ title: `Delete ${i.name}?`, body: `${vectors ? `All ${num(vectors)} vectors in it are deleted.` : 'The index is deleted.'} Workers that search here get errors. This cannot be undone.`, action: 'Delete index', typeToConfirm: i.name })) remove.mutate(undefined);
  };
  return <Card><Line title="Delete this index" control={<Button kind="danger" busy={remove.isPending} onClick={start}><Trash2 size={14} /> Delete index</Button>}>{i.created_on ? `Created ${dateTime(i.created_on)}. ` : ''}Workers that search here stop working.</Line></Card>;
}
