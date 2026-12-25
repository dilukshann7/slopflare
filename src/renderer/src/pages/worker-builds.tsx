import { useQueryClient } from '@tanstack/react-query';
import { FileText, Rocket, RotateCcw, Square } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, copy, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { permissionName } from '../lib/token';
import { buildState, buildTime, isBuilding, logLines, type Build, type BuildTrigger } from '../lib/worker';
import { ask, Async, Badge, Button, Card, Dialog, Empty, IconButton } from '../ui/kit';

/** As the API names it. */
const NEEDS = 'Workers CI';

/** Runs something once when a state ends, for example when the last build has finished. */
export function useEnded(active: boolean, then: () => void) {
  const was = useRef(active);
  useEffect(() => {
    if (was.current && !active) then();
    was.current = active;
  }, [active]);
}

/** A build log. It opens at its end, where a failed build says why, and follows new lines until the reader scrolls up. */
export function LogText({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (follow.current) ref.current!.scrollTop = ref.current!.scrollHeight;
  }, [text]);
  return <pre ref={ref} className="inset wk-build-log" tabIndex={0} aria-label="Build log" onScroll={({ currentTarget: e }) => { follow.current = e.scrollHeight - e.scrollTop - e.clientHeight < 24; }}>{text}</pre>;
}

/** How a Worker is connected to Git. The Builds API knows Workers by their tag and not by their name. */
export function useTriggers(tag?: string) {
  const account = useAccount();
  return useApi(['worker-triggers', account.id, tag], () =>
    get<BuildTrigger[] | null>(`/accounts/${account.id}/builds/workers/${enc(tag!)}/triggers`).then(
      (list) => (list ?? []).filter((t) => !t.deleted_on),
      (e: CfError) => {
        if (e.status === 404) return [];
        throw e;
      },
    ), { enabled: !!tag });
}

/** One quiet line, because most Workers are not built from Git at all. */
export function NoBuilds({ error }: { error: CfError }) {
  return (
    <p className="small muted break">
      {/invalid (access |api )?token/i.test(error.message) ? 'Builds from Git are not shown. Cloudflare shows them only to an API token of a user, not to one of the account.'
        : error.denied ? <>Builds from Git are not shown. Add the permission <b>{permissionName(NEEDS, 'Read')}</b> to your API token to see them.</>
        : `Builds from Git could not be loaded. ${error.message}`}
    </p>
  );
}

const subject = (b: Build) => b.build_trigger_metadata?.commit_message?.split('\n')[0] || 'Build without a commit message';

export function Builds({ tag, triggers, refresh }: { tag: string; triggers: BuildTrigger[]; /** What a finished build may have changed. */ refresh: string[][] }) {
  const account = useAccount();
  const client = useQueryClient();
  const base = `/accounts/${account.id}/builds`;
  const key = ['worker-builds', account.id, tag];
  const [size, setSize] = useState(10);
  const [clicked, setLog] = useState<Build | null>(null);
  const query = useApi([...key, size], async () => {
    const res = await call<Build[]>({ path: `${base}/workers/${enc(tag)}/builds`, query: { page: 1, per_page: size } });
    return { items: res.result ?? [], total: res.resultInfo?.total_count ?? 0 };
  }, { keep: true });
  const busy = !!query.data?.items.some(isBuilding);
  // Keeps a running build up to date without polling the rest of the time.
  useApi([...key, 'poll'], async () => { await query.refetch(); return true; }, { enabled: busy, poll: 5000 });
  useEnded(busy, () => { for (const queryKey of refresh) void client.invalidateQueries({ queryKey }); });
  const log = clicked && (query.data?.items.find((b) => b.build_uuid === clicked.build_uuid) ?? clicked);

  const options = { refresh: [key], needs: NEEDS };
  const main = triggers.find((t) => t.branch_includes?.length === 1 && !t.branch_includes[0].includes('*'));
  const branch = main?.branch_includes?.[0];
  const start = useAction(() => call({ method: 'POST', path: `${base}/triggers/${enc(main!.trigger_uuid)}/builds`, body: { branch } }), { success: 'Build started', ...options });
  const again = useAction((b: Build) => call({ method: 'POST', path: `${base}/workers/${enc(tag)}/builds/${enc(b.build_uuid)}/retry` }), { success: 'Build started again', ...options });
  const cancel = useAction((b: Build) => call({ method: 'PUT', path: `${base}/builds/${enc(b.build_uuid)}/cancel` }), { success: 'Build cancelled', ...options });
  const then = (command?: string) => command && <> If the build succeeds, Cloudflare runs <span className="mono">{command}</span>.{/\bwrangler deploy\b/.test(command) && ' This replaces the code that is live.'}</>;

  return (
    <Card title={<><h2>Builds from Git</h2>{!!query.data?.total && <span className="count">{num(query.data.total)}</span>}</>} actions={main && (
      <Button busy={start.isPending} onClick={async () => {
        if (await ask({ title: `Build ${branch} now?`, body: <>The newest commit of <span className="mono">{branch}</span> is built.{then(main.deploy_command)}</>, action: 'Build now', safe: true })) start.mutate();
      }}><Rocket size={14} /> Build now</Button>
    )}>
      <Async query={query} rows={4} needs={`${NEEDS} Read`}>
        {({ items, total }) => !items.length ? <Empty title="No builds yet">A push to the connected repository starts one. Cloudflare keeps builds for 90 days.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Status</th><th>Commit</th><th>By</th><th>Created</th><th>Took</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {items.map((b) => {
                    const meta = b.build_trigger_metadata;
                    return (
                      <tr key={b.build_uuid}>
                        <td><Badge status={buildState(b)} /></td>
                        <td><div className="cell" title={meta?.commit_message}>{subject(b)}</div><div className="mono faint cell">{[meta?.branch, meta?.commit_hash?.slice(0, 7)].filter(Boolean).join(' at ')}</div></td>
                        <td className="muted"><div className="cell" title={meta?.author}>{meta?.author ?? dash}</div></td>
                        <td className="muted" title={dateTime(b.created_on)}>{ago(b.created_on)}</td>
                        <td className="muted">{buildTime(b) ?? dash}</td>
                        <td className="end">
                          <IconButton label="View build log" onClick={() => setLog(b)}><FileText size={14} /></IconButton>
                          {isBuilding(b) ? <IconButton label="Cancel build" danger disabled={cancel.isPending} onClick={async () => {
                            if (await ask({ title: 'Cancel this build?', body: <><b className="break">{subject(b)}</b> is not built. What is live now stays live.</>, action: 'Cancel build' })) cancel.mutate(b);
                          }}><Square size={13} /></IconButton> : <IconButton label="Build again" disabled={again.isPending} onClick={async () => {
                            if (await ask({ title: 'Build this commit again?', body: <><b className="break">{subject(b)}</b> is built once more, even if there are newer commits.{then(meta?.deploy_command)}</>, action: 'Build again', safe: true })) again.mutate(b);
                          }}><RotateCcw size={14} /></IconButton>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {items.length < total && size < 200 && <div className="table-foot"><span>{num(items.length)} of {num(total)} builds</span><Button onClick={() => setSize(size < 50 ? 50 : 200)}>Show more</Button></div>}
          </>
        )}
      </Async>
      {log && <BuildLog path={`${base}/builds/${enc(log.build_uuid)}/logs`} build={log} onClose={() => setLog(null)} />}
    </Card>
  );
}

/** Cloudflare hands out a log in parts. A log never needs this many. */
const MAX_PARTS = 50;

async function loadLog(path: string): Promise<string[]> {
  const lines: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PARTS; i++) {
    const part = await get<{ cursor?: string; lines?: unknown[] }>(path, { cursor });
    lines.push(...logLines(part.lines ?? []));
    if (!part.lines?.length || !part.cursor || part.cursor === cursor) break;
    cursor = part.cursor;
  }
  return lines;
}

function BuildLog({ path, build, onClose }: { path: string; build: Build; onClose: () => void }) {
  const active = isBuilding(build);
  const query = useApi(['worker-build-log', path], () => loadLog(path), { poll: active ? 4000 : undefined });
  // The last lines arrive when the build is over.
  useEnded(active, () => void query.refetch());
  const text = query.data?.join('\n') ?? '';
  const meta = build.build_trigger_metadata;
  return (
    <Dialog wide title="Build log" onClose={onClose} footer={<Button disabled={!text} onClick={() => copy(text, 'Log copied')}>Copy log</Button>}>
      <dl className="kv-list">
        <dt>Commit</dt><dd>{subject(build)}</dd>
        {meta?.branch && <><dt>Branch</dt><dd className="mono">{meta.branch}</dd></>}
        <dt>Status</dt><dd><Badge status={buildState(build)} /></dd>
      </dl>
      <Async query={query} rows={8} bare needs={`${NEEDS} Read`}>
        {() => text ? <LogText text={text} /> : <Empty title={active ? 'No output yet' : 'The log is empty'}>{active ? 'This page looks for new lines every few seconds.' : undefined}</Empty>}
      </Async>
    </Dialog>
  );
}
