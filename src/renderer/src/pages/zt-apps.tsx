import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, useAction, useApi, type CfError } from '../lib/api';
import { ANALYTICS } from '../lib/data-metrics';
import { bytes, dash, num } from '../lib/format';
import { rangeOf, type RangeId } from '../lib/ranges';
import { go } from '../lib/route';
import { reviewBody, reviewOf, REVIEWS, scoreOf, type Review, type Reviews } from '../lib/zt-gateway';
import { loadApps, MOST_APPS } from '../lib/zt-figures';
import { Figures, RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Button, Card, Empty, SearchBox, Segmented } from '../ui/kit';
import { RANGES } from './access-figures';
import { NEEDS, useKnownApps } from './zt-gateway-parts';

interface LibraryApp { id: number; name?: string; hostnames?: string[]; application_type?: string; application_confidence_score?: number; gen_ai_score?: number; review_status?: Review }
const reviewKey = (account: string) => ['gateway-reviews', account];
const useReviews = () => { const account = useAccount(); return useApi(reviewKey(account.id), async () => (await get<Reviews | null>(`/accounts/${account.id}/gateway/apps/review_status`)) ?? {}); };

/** Your decision about one app. All decisions are written at once, so they are read again right before. */
function Decide({ id, name, value }: { id: number; name: string; value?: Review }) {
  const account = useAccount(), path = `/accounts/${account.id}/gateway/apps/review_status`, reviews = useReviews(), now = reviews.data ? reviewOf(reviews.data, id) : value;
  const save = useAction(async (to: Review) => call({ method: 'PUT', path, body: reviewBody((await get<Reviews | null>(path)) ?? {}, id, to) }), { success: (to) => `${name}: ${REVIEWS.find(([r]) => r === to)![1].toLowerCase()}`, refresh: [reviewKey(account.id), ['gateway-library', account.id]], needs: NEEDS });
  if (!now) return <>{dash}</>;
  return <select aria-label={`Your decision about ${name}`} value={save.isPending ? save.variables : now} disabled={save.isPending} onChange={async (e) => { const to = e.target.value as Review; if (to === 'approved' || now !== 'approved' || (await ask({ title: `Take back your approval of ${name}?`, body: 'Policies that look at your decision, such as one that blocks everything that is not approved, then count for it within an hour.', action: 'Save' }))) save.mutate(to); }}>{REVIEWS.map(([r, label]) => <option key={r} value={r}>{label}</option>)}</select>;
}

type View = 'used' | 'all';
/** Which services people use, whether somebody has agreed to them, and all that Cloudflare knows. */
export function GatewayApps({ id }: { id?: string }) {
  const view: View = id === 'all' ? 'all' : 'used', [chosen, setRange] = useRange('gateway', '7d'), range: RangeId = RANGES.includes(chosen) ? chosen : '7d';
  return (
    <div className="stack">
      <div className="row wrap between"><Segmented<View> label="Apps" value={view} onChange={(v) => go('gateway', 'apps', v)} options={[['used', 'Used by your people'], ['all', 'All known apps']]} />{view === 'used' && <RangePicker value={range} onChange={setRange} options={RANGES} />}</div>
      {view === 'used' ? <Used range={range} /> : <Library />}
      <p className="small muted">Your decision blocks nothing by itself. A web policy can look at it, for example one that blocks all apps that are not approved.</p>
    </div>
  );
}

function Used({ range }: { range: RangeId }) {
  const account = useAccount(), known = useKnownApps(), reviews = useReviews().data, query = useApi(['gateway-app-use', account.id, range], () => loadApps(account.id, rangeOf(range)), { keep: true });
  const nameOf = (id: number) => known.data?.find((a) => a.id === id && a.application_type_id !== undefined)?.name ?? `App ${id}`, kindOf = (id: number) => known.data?.find((a) => a.id === id && a.application_type_id === undefined)?.name;
  return (
    <Async query={query} bare needs={ANALYTICS} rows={6}>
      {(all) => {
        const apps = all.filter((a) => a.dimensions.applicationId);
        if (!apps.length) return <Card><Empty title="No apps were seen in this period" action={<Button onClick={() => go('gateway', 'settings')}>Open the settings</Button>}>Gateway recognizes apps in the web traffic of your devices. The Cloudflare client has to send their traffic through Gateway, and HTTPS has to be inspected.</Empty></Card>;
        // More may be in use than were asked for.
        const cut = all.length >= MOST_APPS ? '+' : '', count = (n?: number | false) => (typeof n === 'number' ? `${num(n)}${cut}` : dash);
        const open = reviews && apps.filter((a) => reviewOf(reviews, a.dimensions.applicationId) === 'unreviewed').length, bad = reviews && apps.filter((a) => reviewOf(reviews, a.dimensions.applicationId) === 'unapproved').length;
        return (
          <div className="stack">
            <Figures query={query} what="the apps">{() => <div className="tiles"><Tile label="Apps in use" value={count(apps.length)} note={cut ? 'Only the busiest are listed' : 'Recognized by Cloudflare'} /><Tile label="Not looked at" value={count(open)} note="Nobody has decided about them" /><Tile label="Not approved" value={count(bad)} note="And used all the same" /></div>}</Figures>
            <Card title={<><h2>Used by your people</h2><span className="count">{count(apps.length)}</span></>}>
              <div className="table-wrap"><table>
                <thead><tr><th>App</th><th className="num">People</th><th className="num">Requests</th><th className="num">Sent</th><th className="num">Received</th><th>Your decision</th></tr></thead>
                <tbody>{apps.map((a) => { const name = nameOf(a.dimensions.applicationId); return <tr key={a.dimensions.applicationId}><td><div className="cell">{name}</div><div className="small faint">{kindOf(a.dimensions.applicationTypeId)}</div></td><td className="num">{num(a.uniq.users)}</td><td className="num">{num(a.sum.requests)}</td><td className="num">{bytes(a.sum.bodyBytesSent)}</td><td className="num">{bytes(a.sum.bodyBytesRcvd)}</td><td><Decide id={a.dimensions.applicationId} name={name} /></td></tr>; })}</tbody>
              </table></div>
            </Card>
          </div>
        );
      }}
    </Async>
  );
}

const PAGE = 50;
function Library() {
  const account = useAccount(), path = `/accounts/${account.id}/resource-library/applications`, [text, setText] = useState(''), [words, setWords] = useState('');
  useEffect(() => { const timer = setTimeout(() => setWords(text.trim()), 400); return () => clearTimeout(timer); }, [text]);
  const search = words.length >= 2 ? words : '';
  const query = useInfiniteQuery<{ rows: LibraryApp[]; cursor?: string; total?: number }, CfError>({
    queryKey: ['gateway-library', account.id, search], initialPageParam: undefined, getNextPageParam: (last) => last.cursor, placeholderData: (old) => old,
    queryFn: async ({ pageParam }) => { const res = await call<LibraryApp[] | null>({ path, query: { limit: PAGE, ...(search ? { search } : { order_by: 'name:asc' }), ...(pageParam ? { cursor: String(pageParam) } : {}) } }); return { rows: res.result ?? [], cursor: res.resultInfo?.cursor || undefined, total: res.resultInfo?.total_count }; },
  });
  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [], total = query.data?.pages[0].total;
  return (
    <Card title={<><h2>All known apps</h2>{total !== undefined && <span className="count">{num(total)}</span>}</>} actions={<SearchBox value={text} onChange={setText} placeholder="Search apps and domains" />}>
      <Async query={query} needs={NEEDS} rows={8}>
        {() => !rows.length ? <Empty title={`Nothing matches “${search}”`} action={<Button onClick={() => setText('')}>Clear search</Button>}>Apps of your own can be added in Cloudflare.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>App</th><th>Kind</th><th className="num" title="How safe Cloudflare thinks the company behind it is, from 0 to 5">Safety, of 5</th><th className="num" title="How it uses what people enter, from 0 to 5">AI, of 5</th><th>Your decision</th></tr></thead>
            <tbody>{rows.map((a) => <tr key={a.id}><td><div className="cell">{a.name || `App ${a.id}`}</div><div className="small faint cell" title={a.hostnames?.join('\n')}>{a.hostnames?.slice(0, 2).join(', ')}{(a.hostnames?.length ?? 0) > 2 && ` and ${a.hostnames!.length - 2} more`}</div></td><td>{a.application_type || dash}</td><td className="num">{scoreOf(a.application_confidence_score)}</td><td className="num">{scoreOf(a.gen_ai_score)}</td><td><Decide id={a.id} name={a.name || `App ${a.id}`} value={a.review_status} /></td></tr>)}</tbody>
          </table></div>
        )}
      </Async>
      {rows.length > 0 && query.hasNextPage && <div className="table-foot"><span>Showing {num(rows.length)}{total !== undefined && ` of ${num(total)}`}.</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button></div>}
    </Card>
  );
}
