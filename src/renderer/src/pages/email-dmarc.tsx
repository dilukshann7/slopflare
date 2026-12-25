import { ArrowUpRight, CircleCheck, CircleX, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, getAll, graphql, useAction, useApi } from '../lib/api';
import { alsoBelow, checkedByDay, dmarcElsewhere, groupRecords, isStricter, lastDays, MAX_LOOKUPS, POLICIES, policyOf, readDmarc, recordsFor, reportProblem, reportsSay, sources, spfFindings, spfParts, spfResult, spfWho, unquote, WATCH_ONLY, withPolicy, type AuthKind, type AuthRecord, type AuthRecords, type Policy, type SourceRow, type Spf } from '../lib/email';
import { num, percent } from '../lib/format';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { DnsRecord, Zone } from '../lib/types';
import { LineChart } from '../ui/chart';
import { Figures, Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, FormError, Segmented, Switch } from '../ui/kit';
import { Warning } from './email-parts';

interface Reports {
  /** Not there: the app may not read it. */
  enabled?: boolean;
  rua_prefix?: string;
  status?: string;
  records?: AuthRecords;
}
interface Props { zone: Zone; data: Reports }
/** Another DNS provider answers for the domain, so records at Cloudflare do not count. */
const isPartial = (zone: Zone) => zone.type === 'partial';

const useRefresh = (zone: Zone) => [['email', zone.id, 'dmarc'], ['dns', zone.id]];
const openDns = (zone: Zone) => go('zones', zone.id, 'dns');
const EditInDns = ({ zone, name }: { zone: Zone; name?: string }) => <button className="link go" aria-label={name && `Edit ${name} in DNS`} onClick={() => openDns(zone)}>Edit in DNS</button>;

export function DmarcAndSpf({ zone }: { zone: Zone }) {
  const query = useApi(['email', zone.id, 'dmarc', 'reports'], () => get<Reports>(`/zones/${zone.id}/email/auth/dmarc-reports`));
  const refused = query.data === undefined && !!query.error;
  // The policy and the records are in DNS as well, which another permission covers.
  const dns = useApi(['dns', zone.id, 'auth'], async (): Promise<Reports> => ({ records: groupRecords((await Promise.all(['TXT', 'CNAME'].map((type) => getAll<DnsRecord>(`/zones/${zone.id}/dns_records`, { type }, 100)))).flat()) }), { enabled: refused });
  if (refused) {
    return (
      <div className="stack">
        <h2 className="part-title">Reports and SPF check</h2>
        <ErrorBox error={query.error!} retry={() => query.refetch()} bare needs="Zone Settings Read" />
        <Async query={dns} bare needs="DNS Read">{(data) => <div className="stack"><PolicyCard zone={zone} data={data} /><RecordsCard zone={zone} data={data} /></div>}</Async>
      </div>
    );
  }
  return (
    <Async query={query} bare needs="Zone Settings Read">
      {(data) => (
        <div className="stack">
          <div className="zone-columns"><PolicyCard zone={zone} data={data} /><ReportsCard zone={zone} data={data} /></div>
          {data.enabled && <SenderFigures zone={zone} />}
          <SpfCard zone={zone} data={data} />
          <RecordsCard zone={zone} data={data} />
        </div>
      )}
    </Async>
  );
}

/* ---------- Policy ---------- */

function PolicyCard({ zone, data }: Props) {
  const [changing, setChanging] = useState(false);
  const { own, aliases } = recordsFor(data.records, 'dmarc', zone.name), elsewhere = dmarcElsewhere(data, zone.name);
  const name = `_dmarc.${ascii(zone.name)}`, path = `/zones/${zone.id}/dns_records`;
  const add = useAction(async () => {
    const there = await getAll<DnsRecord>(path, { 'name.exact': name }, 100);
    if (there.length) throw new Error(`There is a record at ${name} already, so nothing was added. Refresh to see it.`);
    return call({ method: 'POST', path, body: { type: 'TXT', name, content: WATCH_ONLY, ttl: 1 } });
  }, { success: 'DMARC record added', refresh: useRefresh(zone), needs: 'DNS' });
  const start = async () => {
    if (await ask({ title: 'Add a DMARC record that only watches?', body: <><p>The app adds this record to your DNS. It asks other mail servers to change nothing, so no mail is lost.</p><p className="mono break" style={{ marginTop: 10 }}>TXT {name} {unquote(WATCH_ONLY)}</p></>, action: 'Add DMARC record', safe: true })) add.mutate();
  };
  const one = own.length === 1 && !aliases.length ? own[0] : undefined;
  const dmarc = readDmarc((one ?? own[0])?.content ?? aliases[0]?.resolved?.find((t) => readDmarc(t).valid) ?? elsewhere?.content ?? '');
  const policy = policyOf(dmarc.policy);
  const count = own.length + aliases.length;
  /** Nobody asks Cloudflare for these records. */
  const idle = isPartial(zone) && count > 0;
  return (
    <Card title={<><h2>Mail that fails the check</h2>{((count === 1 && !idle) || (elsewhere && !elsewhere.several)) && dmarc.valid && <Badge status={dmarc.policy === 'none' ? 'warning' : 'active'} label={policy!.title} />}</>} actions={one && !idle && dmarc.valid && <Button onClick={() => setChanging(true)}>Change policy</Button>}>
      <div className="card-body stack tight">
        <p className="muted">DMARC tells other mail servers what to do with messages that say they come from {zone.name} but do not pass the check of SPF or DKIM.</p>
        {idle ? (
          <Warning title="The DMARC record at Cloudflare does not count"><p>Another DNS provider answers for {zone.name}, and only its records count. Look there for a TXT record with the name {name}.</p></Warning>
        ) : elsewhere?.several ? (
          <Warning title="There is more than one DMARC record"><p>Mail servers then ignore all of them. They are not in this DNS. Keep one and delete the others {isPartial(zone) ? `at the DNS provider of ${zone.name}` : `where ${name} is managed`}.</p></Warning>
        ) : elsewhere ? (
          <>
            {dmarc.valid && <p><strong>p={dmarc.policy}.</strong> {policy!.text}</p>}
            {elsewhere.content && <p className="mono break">{unquote(elsewhere.content)}</p>}
            <p>There is a DMARC record for {zone.name}, but not in this DNS. Change it {isPartial(zone) ? 'at your other DNS provider' : `where ${name} is managed, for example at a DMARC service`}.</p>
          </>
        ) : !count && isPartial(zone) ? (
          <Warning title={data.enabled === undefined ? 'The app cannot see the DMARC record' : 'There is no DMARC record'}><p>Another DNS provider answers for {zone.name}, and only its records count. {data.enabled === undefined ? 'Look there for' : 'To start, add'} a TXT record with the name {name}{data.enabled !== undefined && <> and the value <span className="mono">{unquote(WATCH_ONLY)}</span></>}.</p></Warning>
        ) : !count ? (
          <>
            <Warning title="There is no DMARC record"><p>Anybody can send mail that looks like yours, and you do not learn about it. Start with a record that only watches.</p></Warning>
            <div><Button kind="primary" busy={add.isPending} onClick={start}>Add DMARC record</Button></div>
          </>
        ) : count > 1 ? (
          <Warning title="There is more than one DMARC record"><p>Mail servers then ignore all of them. Keep one and delete the others. <EditInDns zone={zone} name={name} /></p></Warning>
        ) : !one && !aliases[0].resolved ? (
          <p>The DMARC record is a CNAME, so the policy is set where {aliases[0].content || 'its target'} is managed.</p>
        ) : !dmarc.valid ? (
          <Warning title="The DMARC record is not valid"><p>Mail servers ignore it, so your domain is not protected. It has to start with “v=DMARC1; p=”. <EditInDns zone={zone} name={name} /></p></Warning>
        ) : (
          <>
            <p><strong>p={dmarc.policy}.</strong> {policy!.text} {policy!.next}</p>
            {dmarc.share < 100 && <p className="small muted">The record has pct={dmarc.share}, so it asks for this only for {dmarc.share}% of the messages that fail.</p>}
            {dmarc.below && dmarc.below !== dmarc.policy && <p className="small muted">Names below {zone.name} have a policy of their own: sp={dmarc.below}.</p>}
            {!one && <p className="small muted">The record is a CNAME, so the policy is changed where {aliases[0]?.content || 'its target'} is managed.</p>}
          </>
        )}
      </div>
      {changing && one && <PolicyDialog zone={zone} record={one} reports={data.enabled} onClose={() => setChanging(false)} />}
    </Card>
  );
}

function PolicyDialog({ zone, record: opened, reports, onClose }: { zone: Zone; record: AuthRecord; reports?: boolean; onClose: () => void }) {
  // The list may load again meanwhile, and what was read here is what gets changed.
  const [record] = useState(opened);
  const now = readDmarc(record.content!).policy!;
  const [policy, setPolicy] = useState<Policy>(now);
  const [sure, setSure] = useState(false);
  const stricter = isStricter(now, policy), next = policyOf(policy)!;
  const figures = useSenders(zone, '30', !!reports), below = alsoBelow(record, zone.name);
  const save = useAction(async () => {
    const path = `/zones/${zone.id}/dns_records/${enc(record.id)}`;
    const current = await get<DnsRecord>(path);
    if (unquote(current.content ?? '') !== unquote(record.content!)) throw new Error('The record was changed elsewhere after you opened this window, so nothing was saved. Close the window and look at it again.');
    return call({ method: 'PATCH', path, body: { content: withPolicy(current.content!, policy) } });
  }, { success: 'Policy changed', refresh: useRefresh(zone), needs: 'DNS', inline: true, onDone: onClose });
  const ready = policy !== now && (!stricter || sure);
  return (
    <Dialog title="Change policy" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ready && !save.isPending && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ready}>Change policy</Button></>}>
      <fieldset className="em-policies">
        <legend>What other mail servers do with messages from @{zone.name} that fail the check</legend>
        {POLICIES.map((p) => (
          <label key={p.id}>
            <input type="radio" name="policy" checked={policy === p.id} onChange={() => { setPolicy(p.id); setSure(false); }} />
            <span><b>{p.title}</b> <span className="tag plain">p={p.id}</span>{p.id === now && <span className="small muted"> Used now</span>}<span className="small muted em-block">{p.text}</span></span>
          </label>
        ))}
      </fieldset>
      {policy !== now && (
        <>
          <Warning title={stricter ? 'Your own mail can get lost' : 'This protects your name less'}>
            <p>{next.before}</p>
            {below && <p>{below}</p>}
            {stricter && <p>{reportsSay(reports, figures)}</p>}
            {now === 'none' && policy === 'reject' && <p>Use “Move to spam” for a few weeks before you refuse mail.</p>}
          </Warning>
          {stricter && <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I know every service that sends as {zone.name}{below && ' or as a name below it'}, and its mail passes the check</label>}
          <p className="small muted break">New record: <span className="mono">{preview(record.content!, policy)}</span></p>
        </>
      )}
      <FormError error={save.error} />
    </Dialog>
  );
}
const preview = (content: string, policy: Policy) => { try { return unquote(withPolicy(content, policy)); } catch (e) { return (e as Error).message; } };

/* ---------- Reports ---------- */

function ReportsCard({ zone, data }: Props) {
  const own = `${data.rua_prefix}@`;
  const { own: records, aliases } = recordsFor(data.records, 'dmarc', zone.name), elsewhere = dmarcElsewhere(data, zone.name);
  const to = [...new Set([...records.map((r) => r.content ?? ''), ...aliases.flatMap((r) => r.resolved ?? []), elsewhere?.content ?? ''].flatMap((content) => readDmarc(content).reports))];
  const has = records.length + aliases.length > 0;
  const change = useAction((enabled: boolean) => call({ method: 'PATCH', path: `/zones/${zone.id}/email/auth/dmarc-reports`, body: { enabled } }), { success: (on) => (on ? 'DMARC reports turned on' : 'DMARC reports turned off'), refresh: useRefresh(zone), needs: 'Zone Settings' });
  const toggle = async (on: boolean) => {
    const yes = await ask(on
      ? { title: `Turn on DMARC reports for ${zone.name}?`, body: <><p>{aliases.length ? 'Your DMARC record is a CNAME. Look at its target afterwards: the address of Cloudflare has to be there.' : elsewhere ? 'Your DMARC record is not in this DNS. Look at it afterwards: the address of Cloudflare has to be there.' : isPartial(zone) ? `Another DNS provider answers for ${zone.name}. The address of Cloudflare has to be in the DMARC record there, so add it afterwards.` : has ? 'Cloudflare adds its own address to your DMARC record, beside the addresses that are there.' : 'Cloudflare adds a DMARC record with its own address to your DNS. Look at its policy afterwards: “p=none” is a safe start.'} Other mail servers then send their reports about {zone.name} to Cloudflare.</p><p style={{ marginTop: 10 }}>The first figures can take up to 24 hours.</p></>, action: 'Turn on reports', safe: true }
      : { title: `Turn off DMARC reports for ${zone.name}?`, body: 'Cloudflare stops reading the reports, so you no longer see who sends as this domain. The policy stays. Look in DNS whether the address of Cloudflare is still in the DMARC record.', action: 'Turn off reports' });
    if (yes) change.mutate(on);
  };
  const problem = data.enabled && reportProblem(data.status);
  return (
    <Card>
      <div className="setting">
        <div className="grow"><h3>DMARC reports <Badge status={data.enabled ? 'on' : 'off'} /></h3><p>Other mail servers report every day who sent mail as {zone.name}. Cloudflare reads the reports and shows here which mail passes.</p></div>
        <Switch label="DMARC reports" checked={change.isPending ? change.variables : !!data.enabled} disabled={change.isPending} onChange={toggle} />
      </div>
      <div className="em-below stack tight">
        {problem && <Warning title="The reports do not arrive correctly"><p>{problem}</p></Warning>}
        {to.length > 0 ? (
          <>
            <h3 className="em-title">Addresses that get the reports</h3>
            <ul className="em-list">{to.map((a) => <li key={a}><span className="mono break">{a}</span>{data.rua_prefix && a.startsWith(own) && <span className="small muted">Cloudflare</span>}</li>)}</ul>
            <p className="small muted">They stand behind “rua” in the DMARC record. {!elsewhere && <EditInDns zone={zone} name={`_dmarc.${zone.name}`} />}</p>
          </>
        ) : <p className="small muted">{elsewhere && !elsewhere.content ? 'The DMARC record is not in this DNS, so the app cannot show who gets the reports.' : has || elsewhere ? 'The DMARC record names no address, so nobody gets reports now.' : 'Without a DMARC record, nobody gets reports.'}</p>}
      </div>
    </Card>
  );
}

const FIELDS = 'sum { totalMatchingMessages dmarc spfPass dkimPass }';
async function loadReports(zone: Zone, span: string, fields: string) {
  const days = lastDays(Number(span));
  const data = await graphql<{ viewer: { zones: { rows: SourceRow[] }[] } }>(
    `query DmarcReports($zone: string!, $since: Date!, $until: Date!) { viewer { zones(filter: { zoneTag: $zone }) { rows: dmarcReportsSourcesAdaptiveGroups(filter: { date_geq: $since, date_leq: $until }, ${fields} } } }`,
    { zone: zone.id, since: days[0], until: days.at(-1) },
  );
  return { rows: data.viewer.zones[0]?.rows ?? [], days };
}
type Span = '7' | '30';
const useSenders = (zone: Zone, span: Span, enabled = true) => useApi(['email', zone.id, 'dmarc', 'senders', span], async () => sources((await loadReports(zone, span, `limit: 1000, orderBy: [sum_totalMatchingMessages_DESC]) { ${FIELDS} uniq { ipCount } dimensions { sourceOrgName } }`)).rows), { enabled, keep: true });

function SenderFigures({ zone }: { zone: Zone }) {
  const account = useAccount();
  const [span, setSpan] = useState<Span>('30');
  const query = useSenders(zone, span);
  const daily = useApi(['email', zone.id, 'dmarc', 'days', span], () => loadReports(zone, span, `limit: 100) { ${FIELDS} dimensions { date } }`), { keep: true });
  return (
    <Figures query={query} what="who sends as this domain" needs="Analytics Read">
      {(list) => {
        const total = list.reduce((n, s) => n + s.total, 0), passed = list.reduce((n, s) => n + s.dmarc, 0);
        const chart = daily.data && checkedByDay(daily.data.rows, daily.data.days);
        const share = (n: number, s: { total: number }) => <span className={n < s.total * 0.9 ? 'em-low' : undefined}>{percent(n, s.total)}</span>;
        return (
          <div className="stack">
            <div className="row between wrap"><h2 className="part-title">Who sends as this domain</h2><Segmented label="Time" value={span} onChange={setSpan} options={[['7', '7 days'], ['30', '30 days']]} /></div>
            {!total ? <Card><Empty title="No reports in this time">The first report can take up to 24 hours. A domain that sends little mail gets few reports.</Empty></Card> : (
              <>
                <div className="tiles">
                  <Tile label="Messages in reports" value={num(total)} />
                  <Tile label="Passed" value={percent(passed, total)} note={`${num(passed)} messages`} />
                  <Tile label="Not passed" value={num(total - passed)} note="Yours, or sent by somebody else in your name" />
                  <Tile label="Senders" value={num(list.length)} />
                </div>
                {chart && <LineChart title="Messages per day" labels={chart.days.map((d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))} series={[{ name: 'Passed', values: chart.passed }, { name: 'Not passed', values: chart.failed }]} />}
                <Card title="Senders" actions={<Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/${zone.name}`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Sender</th><th className="num">Messages</th><th className="num">DMARC passed</th><th className="num">SPF passed</th><th className="num">DKIM passed</th><th className="num">IP addresses</th></tr></thead>
                      <tbody>{list.slice(0, 50).map((s) => <tr key={s.name}><td className="break">{s.name}</td><td className="num">{num(s.total)}</td><td className="num">{share(s.dmarc, s)}</td><td className="num">{share(s.spf, s)}</td><td className="num">{share(s.dkim, s)}</td><td className="num">{num(s.ips)}</td></tr>)}</tbody>
                    </table>
                  </div>
                  <p className="table-foot">Find the services that you use, such as your mail provider or newsletter. If their mail does not pass, set up SPF or DKIM there. A sender that you do not know may be somebody who misuses your name.{list.length > 50 && ' Only the 50 largest are listed.'}</p>
                </Card>
              </>
            )}
          </div>
        );
      }}
    </Figures>
  );
}

/* ---------- SPF ---------- */

const ICON = { good: <CircleCheck size={16} className="em-good" />, warn: <TriangleAlert size={16} className="em-warn" />, bad: <CircleX size={16} className="em-bad" /> };

function SpfCard({ zone, data }: Props) {
  const [all, setAll] = useState(false);
  const { own, aliases } = recordsFor(data.records, 'spf', zone.name);
  const record = own[0];
  const query = useApi(['email', zone.id, 'dmarc', 'spf', record?.id, record?.content], () => get<Spf>(`/zones/${zone.id}/email/auth/spf/inspect`, { id: record!.id }), { enabled: !!record });
  return (
    <Card title="SPF check" actions={record && <Button busy={query.isFetching} onClick={() => query.refetch()}>Check again</Button>}>
      <div className="card-body stack tight">
        <p className="muted">SPF lists the servers that may send mail as {zone.name}. Other mail servers read it for every message.</p>
        {!record && aliases[0] ? (
          <><p className="mono break">{unquote(aliases[0].resolved!.find((t) => /v=spf1/i.test(t))!)}</p><p>This record comes from {aliases[0].content || 'the target of a CNAME'}. It is checked and changed there.</p></>
        ) : !record && isPartial(zone) ? (
          <p>Another DNS provider answers for {zone.name}, so the app cannot see the SPF record. Look for it there.</p>
        ) : !record ? (
          <Warning title="There is no SPF record"><p>Mail servers cannot tell which servers are yours. If you send mail, ask your mail provider for the record and add it in DNS as TXT. If this domain never sends mail, add “v=spf1 -all”, which allows nobody. <EditInDns zone={zone} name={`the SPF record of ${zone.name}`} /></p></Warning>
        ) : (
          <>
            <p className="mono break">{unquote(record.content ?? '')}</p>
            {own.length > 1 && <Warning title="There is more than one SPF record"><p>Only one is allowed, so mail servers count SPF as failed. Put all services into one record and delete the others. The check below is about the first one. <EditInDns zone={zone} name={`the SPF records of ${zone.name}`} /></p></Warning>}
            <Async query={query} rows={3} bare needs="Zone Settings Read">
              {(spf) => (
                <div className="stack tight">
                  <ul className="em-findings">{spfFindings(spf).map((f) => <li key={f.text}>{ICON[f.level]}<span>{f.text}</span></li>)}</ul>
                  <div><button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Hide the parts of the record' : 'Show every part of the record'}</button></div>
                  {all && (
                    <div className="inset flush"><div className="table-wrap">
                      <table className="plain">
                        <thead><tr><th>Who</th><th>Result</th><th className="num">Lookups</th></tr></thead>
                        <tbody>{spfParts(spf).map((p, i) => <tr key={i}><td className="break"><div style={{ paddingLeft: p.depth * 18 }}>{spfWho(p, p.domain || zone.name)}</div></td><td>{spfResult(p.result)}</td><td className="num">{p.lookup_count ? num(p.lookup_count) : ''}</td></tr>)}</tbody>
                      </table>
                    </div></div>
                  )}
                  {all && <p className="small muted">A lookup is a question to DNS. Mail servers ask at most {MAX_LOOKUPS} for one message.</p>}
                </div>
              )}
            </Async>
          </>
        )}
      </div>
    </Card>
  );
}

/* ---------- Records ---------- */

const KINDS: [AuthKind, string, string][] = [['dmarc', 'DMARC', 'What to do with mail that fails'], ['spf', 'SPF', 'Which servers may send'], ['dkim', 'DKIM', 'Keys that check signatures']];

function RecordsCard({ zone, data }: Props) {
  const elsewhere = dmarcElsewhere(data, zone.name);
  const rows = KINDS.flatMap(([kind, title, text]) => { const { own, aliases, below } = recordsFor(data.records, kind, zone.name), list = [...own, ...aliases, ...below]; return (list.length ? list : [undefined]).map((r, i) => ({ kind, title, text, r, first: !i })); });
  return (
    <Card title="Records" actions={<Button onClick={() => openDns(zone)}>Open DNS</Button>}>
      <div className="table-wrap">
        <table className="em-records">
          <thead><tr><th>For</th><th>Name</th><th>Value</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>
            {rows.map(({ kind, title, text, r, first }, i) => (
              <tr key={r?.id ?? `${kind} ${i}`}>
                <td>{first && <><b>{title}</b><div className="small muted">{text}</div></>}</td>
                {r ? <><td className="mono break">{r.name}</td><td className="mono break"><span className="em-long" title={unquote(r.content ?? '')}>{r.type === 'CNAME' && <span className="faint">CNAME </span>}{unquote(r.content ?? '')}</span></td><td className="end"><EditInDns zone={zone} name={r.name} /></td></> : <td colSpan={3} className="muted">{isPartial(zone) || (kind === 'dmarc' && elsewhere) ? 'None in this DNS' : kind === 'dkim' ? 'None. The service that sends your mail tells you which record to add.' : 'None'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
