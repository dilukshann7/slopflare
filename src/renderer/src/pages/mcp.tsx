import { CircleAlert, CircleCheck } from 'lucide-react';
import { SERVER_STATES } from '../data/mcp';
import { num } from '../lib/format';
import { troubleOf } from '../lib/mcp';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { BarList } from '../ui/chart';
import { Badge, Button, Card, Empty } from '../ui/kit';
import type { MoreColumn } from '../ui/resource';
import { Calls, useCallCount, useCallCounts, useDays, usePortals, useServers, type Scope } from './mcp-parts';
import { Remarks } from './stores';

/** Each item is one request, so a long list does not ask for all of them. */
const ASKED = 40;
const cell = (scopeOf: (id: string) => Scope, useRows: () => { rows?: { id: string }[] }) => function CallsCell({ row }: { row: Row }) {
  const at = useRows().rows?.findIndex((r) => r.id === row.id) ?? -1, { data } = useCallCount(scopeOf(row.id), 30, at >= 0 && at < ASKED);
  return <>{data === undefined ? <span className="faint">–</span> : num(data)}</>;
};
export const PORTAL_COLUMNS: MoreColumn[] = [{ label: 'Calls, 30 days', cell: cell((portal) => ({ portal }), usePortals) }];
export const SERVER_COLUMNS: MoreColumn[] = [{ label: 'Calls, 30 days', cell: cell((server) => ({ server }), useServers) }];

/** Above the portals: how much the tools are used, and which servers do not work. */
export function McpOverview() {
  const { rows: servers } = useServers(), { rows: portals } = usePortals();
  if (!servers?.length && !portals?.length) return null;
  const ill = servers?.filter((s) => troubleOf(s)) ?? [];
  return (
    <div className="mcp-top">
      <Calls scope={null} days={30} wide={false} title="Tool calls, last 30 days" />
      <Card title="Servers" actions={<Button onClick={() => go('mcp', 'servers')}>Show all</Button>}>
        {!servers?.length ? <Empty title="No servers yet">A portal needs servers that give it tools.</Empty> : !ill.length ? <p className="mcp-lead row"><CircleCheck size={16} className="mcp-ok" /> {servers.length === 1 ? 'Your server is ready.' : `All ${num(servers.length)} servers are ready.`}</p> : (
          <ul className="mcp-ill">{ill.slice(0, 5).map((s) => <li key={s.id}><button type="button" onClick={() => go('mcp', 'servers', s.id)}><CircleAlert size={15} /><span className="grow"><b>{s.name}</b><small>{troubleOf(s)!.title}</small></span><Badge status={s.status === 'error' ? 'error' : 'pending'} label={SERVER_STATES[s.status!]} /></button></li>)}</ul>
        )}
        {ill.length > 0 && <p className="mcp-lead small muted">{num(servers!.length - ill.length)} of {num(servers!.length)} work.{ill.length > 5 && ` ${ill.length - 5} more need a look.`}</p>}
      </Card>
    </div>
  );
}

/** All tool calls of the account, and which servers and portals they went to. */
export function ToolCalls() {
  const [days, picker] = useDays(), { rows: servers } = useServers(), { rows: portals } = usePortals();
  return (
    <div className="stack">
      <Calls scope={null} days={days} actions={picker} />
      <div className="ac-half">
        <Ranking title="Servers" rows={servers} scopeOf={(server) => ({ server })} days={days} page="servers" />
        <Ranking title="Portals" rows={portals} scopeOf={(portal) => ({ portal })} days={days} page="portals" />
      </div>
      <Remarks>Every call counts, also those that failed or were answered from the cache. For each single call, send the log “MCP portal requests” somewhere with <button type="button" className="link go" onClick={() => go('logpush')}>Logpush</button></Remarks>
    </div>
  );
}

const RANKED = 20;
function Ranking({ title, rows = [], scopeOf, days, page }: { title: string; rows?: { id: string; name: string }[]; scopeOf: (id: string) => Scope; days: number; page: string }) {
  const some = rows.slice(0, RANKED), found = useCallCounts(some.map((r) => scopeOf(r.id)), days), items = some.flatMap((r, i) => (found[i] ? [{ id: r.id, label: r.name, value: found[i]! }] : [])).sort((a, b) => b.value - a.value);
  return (
    <div className="stack tight">
      <BarList title={title} items={items} empty="No calls in this time." pickLabel="Open" onPick={(i) => go('mcp', page, i.id!)} />
      {rows.length > RANKED && <p className="small muted">Only the first {RANKED} of {num(rows.length)} are compared.</p>}
    </div>
  );
}
