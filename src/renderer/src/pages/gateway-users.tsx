import { Coins, Info } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, graphql, useApi } from '../lib/api';
import { dash, dateTime, num } from '../lib/format';
import { FIT, insights, providerName, took, usd, usersOf, type User, type UserDay } from '../lib/gateway';
import { course, pct, pointNames, rangeOf, share } from '../lib/ranges';
import { BarList } from '../ui/chart';
import { Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, SearchBox } from '../ui/kit';
import { Trend } from '../ui/trend';
import { FIGURES_NEED, useSettings, type GatewayTabProps } from './gateway-data';

const LABELS = 'https://developers.cloudflare.com/ai-gateway/observability/custom-metadata/';
const ACCESS = 'https://developers.cloudflare.com/ai-gateway/configuration/cloudflare-access/';
const MOST = 10_000;
const FIRST = 50;

/** Cloudflare counts users by day in UTC. */
function days(id: string) {
  const range = rangeOf('30d'), count = id === '7d' ? 7 : 30;
  return { range, first: new Date(range.points[30 - count]).toISOString().slice(0, 10), last: range.lastDay, count };
}

/** Who spends how much, and whether the models fit the work. */
export function GatewayUsers({ gateway, range: id }: GatewayTabProps) {
  const account = useAccount();
  const [text, setText] = useState('');
  const [only, setOnly] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<User | null>(null);
  const query = useApi(['ai-gateway-users', account.id, gateway.id, id], async () => {
    const { first, last, count } = days(id);
    const data = await graphql<{ viewer: { accounts: { users: UserDay[] }[] } }>(
      `query GatewayUsers($account: string!, $gateway: string!, $first: Date!, $last: Date!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            users: aiGatewaySpendUserDailyAdaptiveGroups(limit: ${MOST}, filter: { gateway: $gateway, date_geq: $first, date_leq: $last }, orderBy: [sum_spend_DESC]) {
              sum { spend requests sessions totalTokens abnormalSessionCount }
              dimensions { userId commonName date topModel topProvider flagAbnormalCost }
            }
          }
        }
      }`,
      { account: account.id, gateway: gateway.id, first, last },
    );
    const rows = data.viewer.accounts[0]?.users ?? [], users = usersOf(rows);
    return { count, cut: rows.length >= MOST, users, ...insights(users, rows) };
  }, { keep: true });
  return (
    <>
      <Async query={query} bare needs={FIGURES_NEED} rows={8}>
        {({ count, cut, users, requests, spend, medianSpend, medianTokens, coverage, busiest, review }) => {
          if (!requests) return <Card><Empty title={`No requests in the last ${count} days`}>Figures by user appear here about a day after the first requests.</Empty></Card>;
          const words = text.trim().toLowerCase();
          const shown = users.filter((u) => (!only || review.has(u.id)) && (!words || `${u.name} ${u.id} ${u.model}`.toLowerCase().includes(words)));
          return (
            <div className="stack">
              <div className="tiles">
                <Tile label="Users" value={num(users.length)} note={`with requests in ${count} days`} />
                <Tile label="Requests" value={num(requests)} note={`${pct(coverage)} belong to a known user`} />
                <Tile label="Median cost" value={usd(medianSpend)} note={`per user, ${num(medianTokens)} tokens`} />
                <Tile label="Busiest tenth" value={pct(busiest)} note="of the requests of known users" />
                <Tile label="To review" value={num(review.size)} note="twice the median cost, or unusual" />
              </div>
              {users.length > 0 && (coverage ?? 100) < 99.95 && <Unknown text={`${pct(100 - coverage!)} of the requests do not say who sent them.`} />}
              <Card title={<><h2>Users</h2>{users.length > 0 && <span className="count">{num(users.length)}</span>}</>} actions={users.length > 0 && <>{users.length > 5 && <SearchBox value={text} onChange={setText} placeholder="Filter users" />}{review.size > 0 && <Button aria-pressed={only} onClick={() => setOnly(!only)}>{only ? 'Show all' : 'Only to review'}</Button>}</>}>
                {!users.length ? (
                  <Empty title="No request says who sent it" action={<div className="row wrap gw-center"><Button onClick={() => bridge.openExternal(LABELS)}>How to add a user ID</Button><Button onClick={() => bridge.openExternal(ACCESS)}>Use Cloudflare Access</Button></div>}>
                    {num(requests)} requests cost {usd(spend)}, but they cannot be told apart. Send a user ID as metadata with each request, or put Cloudflare Access in front of the gateway.
                  </Empty>
                ) : !shown.length ? <Empty title="No user matches" action={<Button onClick={() => { setText(''); setOnly(false); }}>Show all users</Button>} /> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>User</th><th className="num">Cost</th><th className="num">Share</th><th className="num">Requests</th><th className="num">Sessions</th><th className="num">Tokens</th><th>Top model</th><th className="num">Last day</th></tr></thead>
                      <tbody>
                        {shown.slice(0, all ? undefined : FIRST).map((u) => (
                          <tr key={u.id}>
                            <td><div className="row"><div className="cell"><button type="button" className="link" title={u.name} onClick={() => setOpen(u)}>{u.name}</button></div>{review.has(u.id) && <Badge status="pending" label="Review" />}</div></td>
                            <td className="num">{usd(u.spend)}</td><td className="num">{pct(share(u.spend, spend))}</td><td className="num">{num(u.requests)}</td><td className="num">{num(u.sessions)}</td><td className="num">{num(u.tokens)}</td>
                            <td><div className="cell gw-model" title={u.model}>{u.model || dash}</div></td><td className="num">{dayName(u.last)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {!all && shown.length > FIRST && <div className="table-foot"><span>Showing {FIRST} of {num(shown.length)}.</span><Button onClick={() => setAll(true)}>Show all</Button></div>}
              </Card>
              <Fit gateway={gateway} range={id} />
              <p className="small muted">Days are counted in UTC, and today can still be missing. Cloudflare works these figures out from a sample, and costs from public prices, so they are estimates.{cut && ' There are more entries than Cloudflare gives at once, so the smallest are missing.'}</p>
            </div>
          );
        }}
      </Async>
      {open && <OneUser gateway={gateway.id} user={open} range={id} onClose={() => setOpen(null)} />}
    </>
  );
}

const dayName = (day: string) => (day ? new Date(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }) : dash);

const Unknown = ({ text }: { text: string }) => (
  <div className="note-box"><Info size={16} /><div>{text} To see them by user, send a user ID as metadata with each request. <button type="button" className="link go" onClick={() => bridge.openExternal(LABELS)}>Show how</button></div></div>
);

/* ---------- One user ---------- */

interface Session {
  sum: { cost: number; requestCount: number; abnormalCostSessions: number };
  max: { costMultiplier: number; durationMs: number; sessionStart: string };
  dimensions: { sessionId: string; primaryModel: string };
}
interface OneUserData {
  days: { sum: { spend: number; requests: number; premiumModelSpend: number }; dimensions: { date: string } }[];
  models: { sum: { spend: number }; dimensions: { topModel: string } }[];
  sessions: Session[];
}

function OneUser({ gateway, user, range: id, onClose }: { gateway: string; user: User; range: string; onClose: () => void }) {
  const account = useAccount();
  const query = useApi(['ai-gateway-user', account.id, gateway, user.id, id], async () => {
    const { first, last, range, count } = days(id), filter = `gateway: $gateway, ${user.named ? 'commonName' : 'userId'}: $user, date_geq: $first, date_leq: $last`;
    const data = await graphql<{ viewer: { accounts: OneUserData[] } }>(
      `query GatewayUser($account: string!, $gateway: string!, $user: string!, $first: Date!, $last: Date!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            days: aiGatewaySpendUserDailyAdaptiveGroups(limit: 100, filter: { ${filter} }, orderBy: [date_ASC]) { sum { spend requests premiumModelSpend } dimensions { date } }
            models: aiGatewaySpendUserDailyAdaptiveGroups(limit: 100, filter: { ${filter} }, orderBy: [sum_spend_DESC]) { sum { spend } dimensions { topModel } }
            sessions: aiGatewaySpendSessionsAdaptiveGroups(limit: 50, filter: { ${filter} }, orderBy: [sum_cost_DESC]) {
              sum { cost requestCount abnormalCostSessions } max { costMultiplier durationMs sessionStart } dimensions { sessionId primaryModel }
            }
          }
        }
      }`,
      { account: account.id, gateway, user: user.id, first, last },
    );
    return { range, count, ...data.viewer.accounts[0] };
  });
  return (
    <Dialog wide title={user.name} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <dl className="kv-list">
        {user.id !== user.name && <><dt>User ID</dt><dd className="mono">{user.id}</dd></>}
        <dt>Requests</dt><dd>{num(user.requests)} on {num(user.days)} day{user.days === 1 ? '' : 's'}, in {num(user.sessions)} session{user.sessions === 1 ? '' : 's'}</dd>
        <dt>Tokens</dt><dd>{num(user.tokens)}</dd>
        {user.model && <><dt>Top model</dt><dd>{user.model} from {providerName(user.provider)}</dd></>}
      </dl>
      <Async query={query} bare needs={FIGURES_NEED} rows={6}>
        {({ range, count, days: spent, models, sessions }) => {
          const from = 30 - count, values = course(range, spent, (d) => d.dimensions.date, (d) => d.sum.spend, 'sum').slice(from), premium = spent.reduce((n, d) => n + d.sum.premiumModelSpend, 0);
          return (
            <div className="stack gw-user">
              <Trend title="Cost per day" icon={Coins} value={usd(user.spend)} note={premium ? `${usd(premium)} of it for expensive models` : ''} bars points={pointNames(range).slice(from)} format={usd} lines={[{ name: 'Cost', values }]} />
              {models.length > 1 && <BarList title="Cost by the top model of each day" items={models.filter((m) => m.dimensions.topModel).map((m) => ({ label: m.dimensions.topModel, value: m.sum.spend }))} format={usd} empty="" />}
              {sessions.length > 0 && (
                <div className="stack tight">
                  <h3>Most expensive sessions</h3>
                  <div className="table-wrap"><table>
                    <thead><tr><th>Started</th><th>Model</th><th className="num">Requests</th><th className="num">Took</th><th className="num">Cost</th></tr></thead>
                    <tbody>{sessions.slice(0, 10).map((s) => (
                      <tr key={s.dimensions.sessionId || s.max.sessionStart}>
                        <td title={s.dimensions.sessionId}>{dateTime(s.max.sessionStart)}</td><td><div className="cell gw-model" title={s.dimensions.primaryModel}>{s.dimensions.primaryModel || dash}</div></td><td className="num">{num(s.sum.requestCount)}</td><td className="num">{took(s.max.durationMs)}</td>
                        <td className="num"><span className="row gw-end">{s.sum.abnormalCostSessions > 0 && <Badge status="pending" label={s.max.costMultiplier > 1 ? `${num(s.max.costMultiplier)} times the usual` : 'Unusual'} />}{usd(s.sum.cost)}</span></td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </div>
              )}
            </div>
          );
        }}
      </Async>
    </Dialog>
  );
}

/* ---------- Tasks ---------- */

interface Task {
  sum: { costEstimate: number; savingEstimate: number };
  uniq: { conversationId: number };
  dimensions: { taskLabel: string; servedModel: string; verdict: string };
}

/** What people use the models for, and where a cheaper one would do. Cloudflare reads the stored texts for it, so it is off until somebody turns it on. */
function Fit({ gateway, range: id }: GatewayTabProps) {
  const account = useAccount();
  const on = !!gateway.log_classification && gateway.collect_logs;
  const save = useSettings(gateway.id);
  const query = useApi(['ai-gateway-tasks', account.id, gateway.id, id], async () => {
    const { first, last } = days(id);
    const data = await graphql<{ viewer: { accounts: { tasks: Task[] }[] } }>(
      `query GatewayTasks($account: string!, $gateway: string!, $first: Date!, $last: Date!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            tasks: aiGatewayConversationAnalysesAdaptiveGroups(limit: 1000, filter: { gatewayId: $gateway, outcome: "ok", date_geq: $first, date_leq: $last }, orderBy: [sum_costEstimate_DESC]) {
              sum { costEstimate savingEstimate } uniq { conversationId } dimensions { taskLabel servedModel verdict }
            }
          }
        }
      }`,
      { account: account.id, gateway: gateway.id, first, last },
    );
    return data.viewer.accounts[0]?.tasks ?? [];
  }, { keep: true, enabled: on });
  const turnOn = async () => {
    if (await ask({ title: 'Sort conversations by task?', body: `Cloudflare then reads the stored prompts and answers of new requests, to say what they are about and whether the model fits.${gateway.collect_logs ? '' : ' For this, logs are turned on as well: prompts and answers are stored from now on.'}`, action: 'Turn on', safe: true })) save.mutate({ change: { log_classification: true, collect_logs: true }, done: 'New conversations are sorted by task' });
  };
  return (
    <Card title="Tasks and models">
      {!on ? (
        <Empty title="See where a cheaper model would do" action={<Button busy={save.isPending} onClick={turnOn}>Turn on</Button>}>Cloudflare can sort conversations by task and judge whether the model fits. For this it reads the stored prompts and answers.</Empty>
      ) : (
        <Async query={query} needs={FIGURES_NEED}>
          {(tasks) => {
            const saving = tasks.filter((t) => t.dimensions.verdict === 'overkill').reduce((n, t) => n + Math.max(0, t.sum.savingEstimate), 0);
            return !tasks.length ? <Empty title="Nothing is sorted yet">Cloudflare looks at conversations some time after they ended. Only those from the time in which this was on are counted.</Empty> : (
              <>
                {saving > 0 && <p className="gw-lead">A cheaper model could have saved about <b>{usd(saving)}</b> in this period.</p>}
                <div className="table-wrap"><table>
                  <thead><tr><th>Task</th><th>Model</th><th>Strength</th><th className="num">Conversations</th><th className="num">Cost</th><th className="num">Possible saving</th></tr></thead>
                  <tbody>{tasks.slice(0, 50).map((t, i) => (
                    <tr key={i}>
                      <td><div className="cell">{(t.dimensions.taskLabel || 'Other').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</div></td><td><div className="cell gw-model" title={t.dimensions.servedModel}>{t.dimensions.servedModel || dash}</div></td>
                      <td><Badge status={FIT[t.dimensions.verdict]?.status ?? 'unknown'} label={FIT[t.dimensions.verdict]?.label ?? FIT.skip.label} /></td>
                      <td className="num">{num(t.uniq.conversationId)}</td><td className="num">{usd(t.sum.costEstimate)}</td><td className="num">{t.dimensions.verdict === 'overkill' && t.sum.savingEstimate > 0 ? usd(t.sum.savingEstimate) : dash}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
                {tasks.length > 50 && <div className="table-foot"><span>Showing the 50 most expensive of {num(tasks.length)}.</span></div>}
              </>
            );
          }}
        </Async>
      )}
    </Card>
  );
}
