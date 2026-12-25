import { Plus, RefreshCw } from 'lucide-react';
import type { ComponentType } from 'react';
import { useAccount } from '../lib/account';
import { DEFAULT_SPACE, FREE_SEARCH, gbMonths, hasSource, monthStart, searchCost, summary } from '../lib/ai-search';
import { CfError, useApi } from '../lib/api';
import { ANALYTICS, figures } from '../lib/data-metrics';
import { num } from '../lib/format';
import { usd } from '../lib/gateway';
import { go, useRoute } from '../lib/route';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { Async, Button, Card, Empty, Page, Tabs } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { backTo, instancesOf, NEEDS, open, SPACES, useIndexNow, useInstance, type SearchTabProps } from './ai-search-data';
import { SearchFiles } from './ai-search-files';
import { SearchOverview } from './ai-search-overview';
import { SearchPublic } from './ai-search-public';
import { SearchRuns } from './ai-search-runs';
import { SearchSettings } from './ai-search-settings';
import { SearchTry } from './ai-search-try';
import type { ItemProps } from './registry';
import { Allowance, Remarks } from './stores';
import './gateway.css';
import './gateway-rules.css';
import './ai-more.css';

/* ---------- The product ---------- */

interface Month {
  tokens: { sum: { tokens: number } }[];
  images: { sum: { tokens: number } }[];
  storage: { sum: { byteHours: number } }[];
  semantic: { count: number }[];
  words: { count: number }[];
}

/** What all instances used since the first of the month, against what is free. */
export function SearchMonth() {
  const account = useAccount(), first = monthStart();
  const query = useApi(['ai-search-month', account.id, first], () => figures<Month>(account.id, `query AiSearchMonth($account: string!, $first: Date!) {
    viewer { accounts(filter: { accountTag: $account }) {
      tokens: aiSearchIngestionTokensAdaptiveGroups(limit: 1, filter: { date_geq: $first }) { sum { tokens } }
      images: aiSearchImageProcessingTokensAdaptiveGroups(limit: 1, filter: { date_geq: $first }) { sum { tokens } }
      storage: aiSearchStorageAdaptiveGroups(limit: 1, filter: { date_geq: $first }) { sum { byteHours } }
      semantic: aiSearchSemanticQueriesAdaptiveGroups(limit: 1, filter: { date_geq: $first }) { count }
      words: aiSearchFulltextQueriesAdaptiveGroups(limit: 1, filter: { date_geq: $first }) { count }
    } }
  }`, { first }));
  return (
    <Figures query={query} what="what AI Search used this month" needs={ANALYTICS}>
      {(data) => {
        const used = { tokens: data?.tokens[0]?.sum.tokens ?? 0, images: data?.images[0]?.sum.tokens ?? 0, storage: gbMonths(data?.storage[0]?.sum.byteHours ?? 0), semantic: data?.semantic[0]?.count ?? 0, words: data?.words[0]?.count ?? 0 };
        if (!Object.values(used).some(Boolean)) return null;
        const cost = searchCost(used), gb = (n: number) => `${num(n)} GB`;
        return (
          <div className="stack tight">
            <div className="tiles">
              <Allowance label="Searches by meaning" value={used.semantic} free={FREE_SEARCH.semantic} per="a month" plan="Free:" />
              <Allowance label="Searches by words" value={used.words} free={FREE_SEARCH.words} per="a month" plan="Free:" />
              <Allowance label="Tokens indexed" value={used.tokens + used.images} free={FREE_SEARCH.tokens} per="a month" plan="Free:" />
              <Allowance label="Stored" value={used.storage} free={FREE_SEARCH.storage} per="over the whole month" plan="Free:" format={gb} />
            </div>
            <Remarks>Since the first of the month, for all instances. {cost ? `What is beyond the free part costs about ${usd(cost)} so far.` : 'All of it is within the free part.'} Answers of models are billed on top. Cloudflare estimates these figures.</Remarks>
          </div>
        );
      }}
    </Figures>
  );
}

/** Each namespace is a request, so an account with very many of them does not ask for all. */
const SHOWN = 8;
/** Most accounts have one namespace, so the instances come first and the namespaces second. */
export function SearchHome() {
  const { query } = useResource(SPACES);
  return (
    <div className="stack">
      <SearchMonth />
      <Async query={query} needs={NEEDS} bare rows={6}>
        {({ rows }) => {
          // Every account has this one, even if the list does not say so.
          const names = [DEFAULT_SPACE, ...rows.map((r) => String(r.name)).filter((n) => n !== DEFAULT_SPACE)];
          return (
            <>
              {names.slice(0, SHOWN).map((name) => <SpaceCard key={name} space={name} titled={names.length > 1} />)}
              {names.length > SHOWN && <p className="small muted">{num(names.length - SHOWN)} more namespaces are not shown here. <button type="button" className="link go" onClick={() => go('ai-search', 'ai-search')}>Show all namespaces</button></p>}
            </>
          );
        }}
      </Async>
    </div>
  );
}
function SpaceCard({ space, titled }: { space: string; titled: boolean }) {
  const def = instancesOf(space);
  return <ResourceCard def={titled ? { ...def, title: space === DEFAULT_SPACE ? 'Instances' : space } : { ...def, title: 'Instances' }} parent={{ name: space }} place={['ai-search', 'ai-search', space]} />;
}

/* ---------- A namespace, or an instance in it ---------- */

export function AiSearchPage({ id: space, tab: instance, sub: tab }: ItemProps) {
  // One part more than an item gets: the filter of the files.
  const more = useRoute()[5];
  return instance ? <InstancePage key={instance} space={space} id={instance} tab={tab} more={more} /> : <SpacePage space={space} />;
}

function SpacePage({ space }: { space: string }) {
  const { query } = useResource(SPACES), row = query.data?.rows.find((r) => r.name === space);
  return (
    <Page title={space} sub={row?.description || 'A namespace keeps instances apart, for example by customer.'} back={{ label: 'Namespaces', onClick: () => go('ai-search', 'ai-search') }}>
      <ResourceCard def={instancesOf(space)} parent={{ name: space }} place={['ai-search', 'ai-search', space]} />
    </Page>
  );
}

type TabId = 'overview' | 'files' | 'try' | 'runs' | 'public' | 'settings';
const TABS: { id: TabId; label: string; body: ComponentType<SearchTabProps> }[] = [
  { id: 'overview', label: 'Overview', body: SearchOverview },
  { id: 'try', label: 'Try it', body: SearchTry },
  { id: 'files', label: 'Files', body: SearchFiles },
  { id: 'runs', label: 'Indexing', body: SearchRuns },
  { id: 'public', label: 'Public address', body: SearchPublic },
  { id: 'settings', label: 'Settings', body: SearchSettings },
];

function InstancePage({ space, id, tab, more }: { space: string; id: string; tab?: string; more?: string }) {
  const { query } = useInstance(space, id), run = useIndexNow(space, id);
  const [range, setRange] = useRange('ai-search', '30d');
  const now = TABS.find((t) => t.id === tab) ?? TABS[0], Body = now.body, i = query.data;
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={id} back={backTo(space)} part={now.id === 'overview' ? undefined : now.label} sub={i && !gone ? summary(i) : undefined}
      actions={i && !gone && (
        <>
          {now.id === 'overview' && <RangePicker value={range} onChange={setRange} options={['7d', '30d']} />}
          {hasSource(i) && ['overview', 'runs'].includes(now.id) && <Button busy={run.busy} onClick={run.start}>{!run.busy && <RefreshCw size={14} />} Index now</Button>}
          {!hasSource(i) && now.id === 'overview' && <Button onClick={() => open(space, id, 'files')}><Plus size={14} /> Add files</Button>}
        </>
      )}
    >
      {gone ? <Card><Empty title="This instance no longer exists" action={<Button onClick={backTo(space).onClick}>Show all instances</Button>}>It may have been deleted elsewhere.</Empty></Card> : (
        <>
          <Tabs tabs={TABS.map((t): [string, string] => [t.id, t.label])} value={now.id} onChange={(next) => open(space, id, next)} />
          <Async query={query} bare needs={NEEDS} rows={8}>{(instance) => <Body key={now.id} instance={instance} space={space} range={range} open={more} />}</Async>
        </>
      )}
    </Page>
  );
}
