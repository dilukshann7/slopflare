import { useInfiniteQuery, keepPreviousData } from '@tanstack/react-query';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, type CfError } from '../lib/api';
import { containerQuery } from '../lib/compute-figures';
import { dateTime, num } from '../lib/format';
import { EVENT_PAGE, flat, type TelemetryEvent } from '../lib/observability';
import { toStored, type StoredEvent } from '../lib/worker';
import { Async, Button, Card, Empty, IconButton, Segmented } from '../ui/kit';
import { DetailsDialog } from './compute-forms';
import { OwnSpan, Words } from './observability-events';
import { Export, LimitNote, READ, SpanPicker, telemetry, useForget, useFrame, useView } from './observability-parts';

const time = (t: number, long: boolean) => new Date(t).toLocaleString('en-GB', { ...(long && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** What the programs of a container wrote to their output, the newest first. */
export function ContainerLogs({ id, name, on, keep }: { id: string; name: string; /** Whether the container itself keeps logs. Its Worker can do it for all of its containers. */ on: boolean; keep: ReactNode }) {
  const account = useAccount(), [view, change] = useView(`container ${id}`), [whose, setWhose] = useState<'one' | 'all'>('one');
  const [frame, refresh] = useFrame(view.span), { words, errors } = view.look, long = frame.to - frame.from > 86_400_000;
  useForget('telemetry', account.id, `container ${id}`);
  const query = useInfiniteQuery<{ events: TelemetryEvent[]; count: number }, CfError, { events: TelemetryEvent[]; count: number }[], unknown[], string | undefined>({
    queryKey: ['telemetry', account.id, `container ${id}`, frame, words, errors, whose],
    queryFn: async ({ pageParam }) => {
      const { result } = await call<{ events?: { count?: number; events?: TelemetryEvent[] } }>({ method: 'POST', path: `${telemetry(account.id)}/telemetry/query`, body: containerQuery(frame, { words, errors, id: whose === 'one' ? id : undefined }, pageParam) });
      return { events: result?.events?.events ?? [], count: result?.events?.count ?? 0 };
    },
    initialPageParam: undefined,
    getNextPageParam: ({ events }) => (events.length < EVENT_PAGE ? undefined : events.at(-1)!.$metadata.id),
    select: ({ pages }) => pages,
    // The range does not move, so what was found in it stays right.
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const events = query.data?.flatMap((p) => p.events) ?? [], count = Math.max(query.data?.[0]?.count ?? 0, events.length);
  const set = (next: { words?: string; errors?: boolean }) => change({ look: { ...view.look, ...next } });
  const all = <Button onClick={() => setWhose('all')}>Show all containers</Button>;
  return (
    <div className="stack">
      <LimitNote />
      <div className="ob-bar">
        <Words value={words} onChange={(text) => set({ words: text })} placeholder="Search in messages" />
        <Segmented label="Lines" value={errors ? 'errors' : 'all'} onChange={(v) => set({ errors: v === 'errors' })} options={[['all', 'All'], ['errors', 'Errors only']]} />
        <SpanPicker view={view} change={change} />
        <OwnSpan view={view} change={change} />
        <span className="ob-tools">
          <IconButton label="Load the newest lines" onClick={refresh}><RefreshCw size={15} className={query.isFetching && !query.isFetchingNextPage ? 'spin' : ''} /></IconButton>
          <Export name={name} entries={events.map((e) => toStored(e as StoredEvent))} />
        </span>
      </div>
      <Card title={<><h2>Lines</h2>{count > 0 && <span className="count">{num(count)}</span>}</>} actions={<Segmented label="Of which containers" value={whose} onChange={setWhose} options={[['one', 'This container'], ['all', 'All containers']]} />}>
        <Async query={query} rows={8} needs={READ}>
          {() => events.length ? <Lines events={events} long={long} />
            : words || errors ? <Empty title={errors && !words ? 'No errors in this period' : 'Nothing matches'}>Try a longer period{words ? ', or other words. Capital and small letters count' : ''}.</Empty>
            : !on ? <Empty title="No logs were found" action={keep}>This container does not keep its logs. Cloudflare can store what its programs write to their output for 7 days, so that you can search it here.</Empty>
            : <Empty title="No lines in this period" action={whose === 'one' && all}>{whose === 'one' ? 'New lines appear about a minute after they were written. Cloudflare finds them by the ID of the container. If you miss some, look through those of all containers.' : 'New lines appear about a minute after they were written.'}</Empty>}
        </Async>
        {query.isFetchNextPageError && <p className="wk-bad wk-in-card" role="alert">{query.error?.message}</p>}
        {events.length > 0 && <div className="table-foot"><span>{num(events.length)} of {num(count)} line{count === 1 ? '' : 's'}. Cloudflare keeps them for 7 days.</span>{query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}</div>}
      </Card>
    </div>
  );
}

function Lines({ events, long }: { events: TelemetryEvent[]; long: boolean }) {
  const [open, setOpen] = useState<string | null>(null), [raw, setRaw] = useState<TelemetryEvent | null>(null);
  return (
    <div className={`cx-log ${long ? 'long' : ''}`}>
      {events.map((event) => {
        const id = event.$metadata.id, { lines: [line], exceptions: [crash] } = toStored(event as StoredEvent), level = crash ? 'error' : line?.level ?? '', text = crash ? `${crash.name}: ${crash.message}` : line?.text ?? '';
        return (
          <div key={id}>
            <button type="button" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
              <ChevronRight size={14} /><time title={dateTime(event.timestamp)}>{time(event.timestamp, long)}</time><span className={`level ${level}`}>{level}</span><span className="text">{text}</span>
            </button>
            {open === id && (
              <div className="wk-log-open">
                <pre>{crash?.stack ? `${text}\n${crash.stack}` : text}</pre>
                <dl className="ob-facts">{flat((event as { $containers?: object }).$containers ?? {}).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
                <div className="row"><Button onClick={() => setRaw(event)}>All fields</Button></div>
              </div>
            )}
          </div>
        );
      })}
      {raw && <DetailsDialog title="All fields" value={raw} onClose={() => setRaw(null)} />}
    </div>
  );
}
