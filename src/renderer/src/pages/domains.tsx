import { useQueries } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, graphql, useAction } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { usePins } from '../lib/pins';
import { toCsv } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { Sparkline } from '../ui/chart';
import { Async, Badge, Button, Card, Dialog, Empty, Field, Page, SearchBox, Segmented } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import './zone.css';

/** Cloudflare allows ten domains per analytics query. */
const GROUP = 10;
const SHOWN = 50;
const DAYS = 7;

const statusOf = (z: Zone) => (z.status === 'active' && z.paused ? 'paused' : z.status);
const planOf = (z: Zone) => z.plan.name.replace(/ (Website|Plan)$/, '');

async function loadTraffic(ids: string[]): Promise<Record<string, number[]>> {
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const data = await graphql<{ viewer: { zones: { zoneTag: string; days: { dimensions: { date: string }; sum: { requests: number } }[] }[] } }>(
    `query DomainsTraffic($zones: [String!], $since: Date) {
      viewer { zones(filter: { zoneTag_in: $zones }) {
        zoneTag
        days: httpRequests1dGroups(limit: ${DAYS}, orderBy: [date_ASC], filter: { date_geq: $since }) { dimensions { date } sum { requests } }
      } }
    }`,
    { zones: ids, since: days[0] },
  );
  return Object.fromEntries(data.viewer.zones.map((z) => {
    const found = new Map(z.days.map((d) => [d.dimensions.date, d.sum.requests]));
    return [z.zoneTag, z.days.length ? days.map((d) => found.get(d) ?? 0) : []];
  }));
}

export function Domains() {
  const account = useAccount();
  const pins = usePins(account.id);
  const zones = useZones();
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(SHOWN);
  const [adding, setAdding] = useState(false);

  const all = zones.data ?? [];
  const words = text.trim().toLowerCase();
  const list = all.filter((z) => z.name.includes(words) && (!status || statusOf(z) === status));
  const shown = list.slice(0, limit);
  // Fixed groups, so that filtering does not ask for the same numbers again.
  const groups = Array.from({ length: Math.ceil(all.length / GROUP) }, (_, i) => all.slice(i * GROUP, (i + 1) * GROUP));
  const visible = new Set(shown.map((z) => z.id));
  const traffic = useQueries({
    queries: groups.map((group) => {
      const ids = group.map((z) => z.id);
      return { queryKey: ['domains-traffic', ids], queryFn: () => loadTraffic(ids), enabled: ids.some((id) => visible.has(id)), staleTime: 300_000 };
    }),
  });
  const trafficOf = (z: Zone) => traffic[Math.floor(all.indexOf(z) / GROUP)];

  const statuses = [...new Set(all.map(statusOf))];
  const exportCsv = async () => {
    const res = await bridge.saveText(toCsv([['Domain', 'Status', 'Plan', 'Added', 'Nameservers', 'Zone ID'], ...list.map((z) => [z.name, statusOf(z), planOf(z), z.created_on, z.name_servers?.join(' '), z.id])]), 'domains.csv');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };

  return (
    <Page title="Domains" actions={<Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add domain</Button>}>
      <Card
        title={<><h2>Your domains</h2>{all.length > 0 && <span className="count">{num(all.length)}</span>}</>}
        actions={all.length > 0 && (
          <>
            {(statuses.length > 1 || status) && <Segmented label="Status" value={status} onChange={setStatus} options={[['', 'All'], ...statuses.map((s): [string, string] => [s, s.charAt(0).toUpperCase() + s.slice(1)])]} />}
            <SearchBox value={text} onChange={(v) => { setText(v); setLimit(SHOWN); }} placeholder="Filter domains" />
            <Button onClick={exportCsv} disabled={!list.length}><Download size={14} /> Export CSV</Button>
          </>
        )}
      >
        <Async query={zones} rows={6} needs="Zone Read">
          {() => {
            if (!all.length) return <Empty title="No domains yet" action={<Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add domain</Button>}>Add a domain to manage its DNS, caching and security.</Empty>;
            if (!list.length) return <Empty title="No domain matches" action={<Button onClick={() => { setText(''); setStatus(''); }}>Clear filter</Button>}>Change the filter to see other domains.</Empty>;
            return (
              <>
                <div className="table-wrap">
                  <table className="domains">
                    <thead><tr><th>Domain</th><th>Status</th><th>Plan</th><th colSpan={2}>Requests, last {DAYS} days</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
                    <tbody>
                      {shown.map((z) => {
                        const query = trafficOf(z);
                        const days = query?.data?.[z.id];
                        return (
                          <tr key={z.id}>
                            <td><button className="link" onClick={() => go('zones', z.id)}>{z.name}</button></td>
                            <td><Badge status={statusOf(z)} /></td>
                            <td className="muted">{planOf(z)}</td>
                            <td className="trend">{days && days.length > 1 && <Sparkline values={days} label={`Requests per day for ${z.name}: ${days.map(num).join(', ')}`} />}</td>
                            <td className="num" title={query?.error?.message}>{days?.length ? num(days.reduce((a, b) => a + b, 0)) : <span className="faint">{query?.isPending ? '' : days ? 'None' : dash}</span>}</td>
                            <td className="muted" title={dateTime(z.created_on)}>{ago(z.created_on)}</td>
                            <td className="end"><RowPin pin={{ name: z.name, to: ['zones', z.id] }} pins={pins} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {list.length > limit && <div className="table-foot"><span>{num(limit)} of {num(list.length)} domains</span><Button onClick={() => setLimit(limit + SHOWN)}>Show more</Button></div>}
              </>
            );
          }}
        </Async>
      </Card>
      {adding && <AddDomain accountId={account.id} onClose={() => setAdding(false)} />}
    </Page>
  );
}

function AddDomain({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const domain = name.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/.]+$/, '');
  const add = useAction(
    async () => {
      const res = await call<Zone>({ method: 'POST', path: '/zones', body: { name: domain, type: 'full', account: { id: accountId } } });
      go('zones', res.result!.id, 'dns');
    },
    { success: 'Domain added', refresh: [['zones']], onDone: onClose, needs: 'Zone' },
  );
  return (
    <Dialog
      title="Add a domain"
      stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }}
      onSubmit={() => add.mutate()}
      footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!/^[^\s/]+\.[^\s/.]+$/.test(domain)}>Add domain</Button></>}
    >
      <Field label="Domain" hint="You must own it. It keeps working as before until you change its nameservers.">
        <input value={name} placeholder="example.com" spellCheck={false} onChange={(e) => setName(e.target.value)} />
      </Field>
      <ol className="steps">
        <li>Cloudflare creates the domain and assigns two nameservers.</li>
        <li>You check that DNS lists all your records.</li>
        <li>You enter the nameservers at your registrar.</li>
      </ol>
    </Dialog>
  );
}
