import { FlaskConical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import type { Pool } from '../lib/balancing';
import { differences, patch, useOpened } from '../lib/careful';
import { ago, dash, dateTime } from '../lib/format';
import { leave } from '../lib/leave';
import { listed } from '../lib/members';
import { go } from '../lib/route';
import { checkProblem, goodText, monitorBody, monitorForm, monitorName, newMonitor, readTime, reasonOf, requestText, seconds, showHeaders, type CheckForm, type Monitor } from '../lib/server-checks';
import { ask, Async, Badge, Button, Card, Empty, Field, FormError, Page } from '../ui/kit';
import { useResource } from '../ui/resource';
import { MONITORS, PoolLink, POOLS_NEED as NEEDS, StateBadge, stateIn, useHealth, usePools } from './balancing-parts';
import { ChangeDialog } from './compute-forms';
import type { ItemProps } from './registry';
import { CheckFields } from './server-check-form';

export const openMonitor = (id?: string) => go('load-balancing', MONITORS.id, ...(id ? [id] : []));
export function useMonitors() {
  const { query, key } = useResource(MONITORS);
  /** Why there is nothing to choose from yet. An empty list would look as if there was no monitor. */
  const missing = query.data ? undefined : query.error ? `Could not load the choices: ${query.error.message}` : 'Loading the monitors.';
  return { query, key, missing, monitors: (query.data?.rows ?? []) as Monitor[] };
}

export function AddMonitor() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add monitor</Button>{open && <MonitorDialog onClose={() => setOpen(false)} />}</>;
}

export function MonitorPage({ id }: ItemProps) {
  const account = useAccount(), { query, monitors, key } = useMonitors(), { pools, query: list } = usePools(), m = monitors.find((x) => x.id === id), using = pools.filter((p) => p.monitor === id), health = useHealth(using, 60_000);
  const [editing, setEditing] = useState(false);
  const remove = useAction(() => call({ method: 'DELETE', path: `/accounts/${account.id}/load_balancers/monitors/${enc(id)}` }), { success: 'Monitor deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['load-balancing', MONITORS.id, id], 'load-balancing', MONITORS.id) });
  const askRemove = async () => { if (await ask({ title: `Delete the monitor ${monitorName(m!)}?`, body: 'No pool uses it.', action: 'Delete monitor' })) remove.mutate(); };
  return (
    <Page title={m ? monitorName(m) : query.data ? id : undefined} back={{ label: 'Monitors', onClick: () => openMonitor() }} sub={m && `Every ${seconds(m.interval ?? 60)}, for ${using.length} ${using.length === 1 ? 'pool' : 'pools'}`} actions={m && <Button onClick={() => setEditing(true)}><Pencil size={14} /> Change or try</Button>}>
      <Async query={query} bare needs={NEEDS}>
        {() => !m ? <Card><Empty title="This monitor no longer exists" action={<Button onClick={() => openMonitor()}>Show all monitors</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            <Facts monitor={m} />
            <Card title={<><h2>Pools that use it</h2>{using.length > 0 && <span className="count">{using.length}</span>}</>}>
              <Async query={list} needs={NEEDS}>
                {() => !using.length ? <Empty title="No pool uses this monitor yet">A monitor only tests servers of pools that use it. Choose it in the settings of a pool.</Empty> : (
                  <div className="table-wrap"><table><thead><tr><th>Pool</th><th>State</th></tr></thead><tbody>{using.map((p) => <tr key={p.id}><td><PoolLink id={p.id} name={p.name} /></td><td><StateBadge state={stateIn(health)(p.id)} /></td></tr>)}</tbody></table></div>
                )}
              </Async>
            </Card>
            <Card>
              <div className="setting">
                <div className="grow"><h3>Delete this monitor</h3><p>{using.length ? `Cloudflare keeps a monitor while a pool uses it: ${listed(using.map((p) => p.name))}. Choose another one there first.` : 'No pool uses it, so nothing changes for visitors.'}</p></div>
                <Button kind="danger" busy={remove.isPending} disabled={!list.data || using.length > 0} onClick={askRemove}><Trash2 size={14} /> Delete monitor</Button>
              </div>
            </Card>
            {editing && <MonitorDialog monitor={m} pools={using} onClose={() => setEditing(false)} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

function Facts({ monitor: m }: { monitor: Monitor }) {
  const f = monitorForm(m), headers = showHeaders(m.header);
  return (
    <Card title="How it tests a server" pad>
      <dl className="kv-list">
        <dt>Sends</dt><dd className="mono">{requestText(f, 'server')}</dd>
        {headers && <><dt>Headers</dt><dd className="mono" style={{ whiteSpace: 'pre-line' }}>{headers}</dd></>}
        <dt>Healthy if</dt><dd>{goodText(f)}{m.type === 'https' && ` ${m.allow_insecure ? 'Every certificate is accepted.' : 'The certificate has to be valid.'}`}</dd>
        <dt>How often</dt><dd>Every {seconds(m.interval ?? 60)}, from each region that a pool chooses</dd>
        <dt>Counts as down</dt><dd>{(m.consecutive_down ?? 0) > 1 ? `After ${m.consecutive_down} failed checks in a row` : 'After the first failed check'}{m.retries ? `, each with ${m.retries} ${m.retries === 1 ? 'retry' : 'retries'} when no answer comes` : ''}</dd>
        <dt>Healthy again</dt><dd>{(m.consecutive_up ?? 0) > 1 ? `After ${m.consecutive_up} good checks in a row` : 'After the first good check'}</dd>
        {m.probe_zone && <><dt>Behaves like</dt><dd>{m.probe_zone}</dd></>}
        <dt>Changed</dt><dd title={dateTime(m.modified_on)}>{m.modified_on ? ago(m.modified_on) : dash}</dd>
      </dl>
    </Card>
  );
}

/* ---------- The form ---------- */

function MonitorDialog({ monitor: now, pools: using = [], onClose }: { monitor?: Monitor; pools?: Pool[]; onClose: () => void }) {
  const monitor = useOpened(now), account = useAccount(), { key } = useMonitors(), base = `/accounts/${account.id}/load_balancers/monitors`, [start] = useState(() => monitorForm(monitor)), [form, setForm] = useState(start);
  const change = monitor ? differences(monitorBody(start), monitorBody(form)) : {};
  const sure = async () => !using.length || ask({ title: 'Test servers in this way from now on?', body: `${listed(using.map((p) => p.name))} ${using.length === 1 ? 'uses' : 'use'} this monitor. If their servers do not pass the new check, they count as down, and load balancers stop sending visitors there. Try it on a pool first if you are not sure.`, action: 'Save monitor' });
  return (
    <ChangeDialog
      wide title={monitor ? `Change ${monitorName(monitor)}` : 'Add monitor'} action={monitor ? 'Save monitor' : 'Add monitor'} success={monitor ? 'Monitor saved' : 'Monitor added. Choose it in the settings of a pool.'} needs={NEEDS} onClose={onClose}
      refresh={[key, ['pool-health', account.id]]} problem={() => (!monitor && !form.name.trim() ? 'Give the monitor a name, so that you find it in the settings of a pool.' : checkProblem(form, 'monitor'))} same={monitor && (() => !Object.keys(change).length)} sure={monitor && sure}
      send={() => (monitor ? patch(`${base}/${enc(monitor.id)}`, monitor, change, 'monitor') : call({ method: 'POST', path: base, body: newMonitor(form) }))}
    >
      <CheckFields form={form} set={(c) => setForm((f) => ({ ...f, ...c }))} kind="monitor" fresh={!monitor} />
      <Try form={form} first={using[0]?.id} />
    </ChangeDialog>
  );
}

type Tried = Record<string, { healthy?: boolean; origins?: Record<string, { healthy?: boolean; failure_reason?: string; response_code?: number; rtt?: string }>[] }>;
/** Tests the servers of a pool once with what stands in the form, before anything is saved. */
function Try({ form, first = '' }: { form: CheckForm; first?: string }) {
  const account = useAccount(), { pools } = usePools(), [pool, setPool] = useState(first), [wrong, setWrong] = useState(''), base = `/accounts/${account.id}/load_balancers`;
  const [run, setRun] = useState<{ id: string; pool: string; form: string; until: number }>();
  const start = useAction(async () => {
    const { result } = await call<{ preview_id: string }>({ method: 'POST', path: `${base}/pools/${enc(pool)}/preview`, body: newMonitor(form) });
    // A server that does not answer takes all of its retries.
    setRun({ id: result!.preview_id, pool, form: JSON.stringify(form), until: Date.now() + ((Number(form.retries) + 1) * Number(form.timeout) + 25) * 1000 });
  }, { needs: NEEDS, inline: true });
  const answer = useApi(['lb-preview', account.id, run?.id], () => get<Tried | null>(`${base}/preview/${enc(run!.id)}`).then((r) => r ?? {}), { enabled: !!run });
  const servers = Object.values(answer.data ?? {}).flatMap((p) => p.origins ?? []).flatMap((o) => Object.entries(o)), waiting = !!run && !servers.length && Date.now() < run.until;
  const refetch = useRef(answer.refetch);
  refetch.current = answer.refetch;
  useEffect(() => {
    if (!waiting || answer.isFetching) return;
    const timer = setTimeout(() => void refetch.current(), 2000);
    return () => clearTimeout(timer);
  }, [waiting, answer.isFetching, answer.dataUpdatedAt]);
  if (!pools.length) return null;
  return (
    <div className="inset lb-try">
      <div className="row wrap">
        <div className="grow" style={{ minWidth: 200 }}><Field label="Try it on a pool" hint="Cloudflare tests its servers once. Nothing is saved."><select value={pool} onChange={(e) => setPool(e.target.value)}><option value="">Choose a pool</option>{pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></div>
        <Button disabled={!pool} busy={start.isPending || waiting} onClick={() => { const problem = checkProblem(form, 'monitor'); setWrong(problem ?? ''); if (!problem) start.mutate(); }}>{!start.isPending && !waiting && <FlaskConical size={14} />} Try now</Button>
      </div>
      <FormError error={wrong || start.error || (run && !servers.length ? answer.error : null)} />
      {run && !answer.error && (servers.length ? (
        <>
          {run.form !== JSON.stringify(form) && <p className="small muted">You changed the form after this try.</p>}
          {servers.map(([address, s]) => {
            const reason = s.healthy ? null : reasonOf(s.failure_reason), server = pools.find((p) => p.id === run.pool)?.origins?.find((o) => o.address === address), time = readTime(s.rtt);
            return <div key={address} className="lb-state"><Badge status={s.healthy ? 'healthy' : 'critical'} label={s.healthy ? 'Passed' : 'Failed'} /><span className="break">{server?.name ?? address}{!!s.response_code && `, status ${s.response_code}`}{time !== null && `, ${Math.round(time)} ms`}{reason && `. ${reason.text}. ${reason.help}`}</span></div>;
          })}
        </>
      ) : !waiting && <p className="small muted">No result came back in time. The servers may not answer at all, or Cloudflare is slow today.</p>)}
    </div>
  );
}

