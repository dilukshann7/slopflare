import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Info, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, get, type CfError } from '../lib/api';
import { country, dash, num, visible } from '../lib/format';
import { parentOf, readAsn, readDomain, readHistory, readHostnames, readIp, readSubnets, readTarget, readWhois, verdictOf, type Hostname, type Network, type Target } from '../lib/lookup';
import { go } from '../lib/route';
import { Async, Button, Card, Empty, Field, FormError, Page } from '../ui/kit';
import { Tile } from '../ui/figures';
import { OpenInCloudflare } from './compute-parts';
import './tools.css';
import './lookup.css';

const NEEDS = 'Intel Read';

/** Every question counts towards a small number per month, so nothing is asked twice while the app is open. */
const ONCE = { staleTime: Infinity, gcTime: Infinity, retry: false } as const;

function useIntel<T>(what: string, value: string, read: (answer: unknown) => T, query?: Record<string, string>, enabled = true) {
  const account = useAccount();
  return useQuery<T, CfError>({ queryKey: ['intel', account.id, what, value], queryFn: async () => read(await get(`/accounts/${account.id}/intel/${what}`, query)), enabled, ...ONCE });
}

const day = (date?: string) => (date && !Number.isNaN(Date.parse(date)) ? new Date(date).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' }) : dash);
const place = (code?: string) => code && (/^[A-Z]{2}$/.test(code) ? country(code) : code);

/** Leads from another page to what is known about a domain, an IP address or an AS number. */
export const LookupLink = ({ value }: { value: string }) => <button type="button" className="link mono" title={`Look up ${visible(value)}`} onClick={() => go('lookup', value)}>{visible(value)}</button>;

const ABOUT: Record<Target['kind'], string> = { domain: 'What Cloudflare knows about this domain', ip4: 'What Cloudflare knows about this IP address', ip6: 'What Cloudflare knows about this IP address', asn: 'What Cloudflare knows about this network' };

export function Lookup({ item }: { item?: string }) {
  const target = item === undefined ? undefined : readTarget(item);
  return (
    <Page
      title={target ? ('problem' in target ? 'Nothing to look up' : target.value) : 'Domain and IP lookup'} sub={target ? ('problem' in target ? undefined : ABOUT[target.kind]) : 'See who is behind a domain, an IP address or a network.'}
      back={target && { label: 'Domain and IP lookup', onClick: () => go('lookup') }} actions={<OpenInCloudflare path="security-center/investigate" />}
    >
      <Ask start={target && !('problem' in target) ? target.value : (item ?? '')} />
      {!target ? <Card><Empty title="Nothing looked up yet">A domain shows its registration, categories and risk. An IP address shows its network and the names that lead to it. An AS number shows how large that network is.</Empty></Card>
        : 'problem' in target ? <Card><Empty title={target.problem} /></Card>
        : target.kind === 'domain' ? <DomainParts domain={target.value} />
        : target.kind === 'asn' ? <NetworkParts asn={target.value} />
        : <IpParts ip={target.value} v6={target.kind === 'ip6'} />}
    </Page>
  );
}

function Ask({ start }: { start: string }) {
  const [text, setText] = useState(start);
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const submit = () => {
    const target = readTarget(text);
    setAttempt(attempt + 1);
    setProblem('problem' in target ? target.problem : undefined);
    if (!('problem' in target)) go('lookup', target.value);
  };
  return (
    <section className="card pad">
      <form className="stack tight" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="tools-scan">
          <Field label="Domain, IP address or AS number" hint="All of this is Cloudflare’s own data. One lookup takes up to 3 of the questions that your account has per month: 100 on Free, Pro and Business. Investigate and Brand Protection in the dashboard use the same ones."><input value={text} placeholder="example.com, 192.0.2.1 or AS64500" spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
          <Button type="submit" kind="primary" disabled={!text.trim()}><Search size={15} /> Look up</Button>
        </div>
        <FormError error={problem} attempt={attempt} />
      </form>
    </section>
  );
}

interface Loaded<T> { data: T | undefined; error: CfError | null; refetch: () => unknown }

/** One answer. A second refusal for the same reason needs no second explanation. */
function Part<T>({ query, after, rows, bare, children }: { query: Loaded<T>; after?: Loaded<unknown>; rows?: number; /** It is not inside of a card. */ bare?: boolean; children: (data: T) => ReactNode }) {
  if (query.error?.denied && after?.error?.denied && query.data === undefined) return bare ? null : <p className="tools-sub">Cloudflare refused this for the same reason.</p>;
  return <Async query={query} rows={rows} bare={bare} needs={NEEDS}>{children}</Async>;
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="kv-list lookup-facts">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;

function Verdict({ risks, score, what }: { risks: string[]; score?: number; what: string }) {
  const verdict = verdictOf(risks, score);
  const [Icon, title, text] = verdict === 'malicious' ? [CircleAlert, 'Cloudflare sees a risk', risks.join(', ')]
    : verdict === 'none' ? [Info, 'Look at the risk score', `Cloudflare has no ${what} on its lists of risks, but the score below is in the upper half of its scale.`]
    : [CircleCheck, 'No risk known', `Cloudflare has no ${what} on its lists of risks. That is no promise that it is safe.`];
  return <div className="tools-verdict" data-verdict={verdict}><Icon size={20} /><div className="grow"><strong>{title}</strong><p>{text}</p></div></div>;
}

/* ---------- Domains ---------- */

/** The rank goes to 100,000 and the score only to 1, so both are written in full. */
const exact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function DomainParts({ domain }: { domain: string }) {
  const [past, setPast] = useState(false);
  const about = useIntel('domain', domain, readDomain, { domain });
  const whois = useIntel('whois', domain, readWhois, { domain });
  const history = useIntel('domain-history', domain, readHistory, { domain }, past);
  const parent = parentOf(domain);
  return (
    <div className="stack">
      <Part query={about} bare>
        {(d) => (
          <div className="stack">
            <Verdict risks={d.risks} score={d.score} what="entry for this domain" />
            <div className="tiles">
              <Tile label="Risk score" value={d.score === undefined ? dash : exact.format(d.score)} note="From 0, the lowest risk, to 1" />
              <Tile label="Popularity" value={d.rank ? exact.format(d.rank) : dash} note={d.rank ? 'Place among the 100,000 most popular domains in the last 30 days' : 'Not among the 100,000 most popular domains'} />
            </div>
            <Card title="Kind of site" pad>
              <Facts rows={[
                ['Categories', d.categories.join(', ') || 'None known'], ['Taken from', d.from && <LookupLink value={d.from} />], ['Belongs to', d.application],
                ['Leads to', d.pointsTo.length > 0 && <span className="lookup-list">{d.pointsTo.map((ip) => <LookupLink key={ip} value={ip} />)}</span>],
              ]} />
            </Card>
          </div>
        )}
      </Part>
      <Card title="Registration (WHOIS)">
        <Part query={whois} after={about}>
          {(w) => !w.found ? <Empty title="No registration was found" action={parent && <Button onClick={() => go('lookup', parent)}>Look up {parent}</Button>}>{parent ? 'Only whole domains are registered, not the names below them. If this is a whole domain, it may be free.' : 'The domain may be free, or its registry does not publish this.'}</Empty> : (
            <div className="card-body"><Facts rows={[
              ['Registrar', w.registrar], ['Registered', w.created && day(w.created)], ['Runs until', w.expires && <>{day(w.expires)}{Date.parse(w.expires) < Date.now() && <span className="lookup-late"> Expired</span>}</>], ['Last changed', w.updated && day(w.updated)],
              ['Owner', w.owner], ['Country of the owner', place(w.country)], ['Nameservers', w.nameservers.length > 0 && <span className="lookup-lines mono">{w.nameservers.map((n) => <span key={n}>{n}</span>)}</span>],
              ['State', w.states.length > 0 && <span className="lookup-lines">{w.states.map((s) => <span key={s}>{s}</span>)}</span>], ['DNSSEC', w.dnssec === undefined ? undefined : w.dnssec ? 'On' : 'Off'],
            ]} /></div>
          )}
        </Part>
      </Card>
      <Card title="Earlier categories">
        {!past && !history.data ? <div className="card-body row wrap between"><p className="muted">How Cloudflare sorted this domain over time.</p><Button onClick={() => setPast(true)}>Show earlier categories</Button></div> : (
          <Part query={history} after={about} rows={3}>
            {(periods) => !periods.length ? <Empty title="No categories are known for this domain" /> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Categories</th><th>From</th><th>Until</th></tr></thead>
                <tbody>{periods.map((p, i) => <tr key={i}><td>{p.categories.join(', ')}</td><td>{day(p.from)}</td><td>{p.to ? day(p.to) : 'Today'}</td></tr>)}</tbody>
              </table></div>
            )}
          </Part>
        )}
      </Card>
    </div>
  );
}

/* ---------- IP addresses ---------- */

const networkRows = (n: Network): [string, ReactNode][] => [['Name', n.name], ['Kind', n.kind], ['Country', place(n.country)]];

function IpParts({ ip, v6 }: { ip: string; v6: boolean }) {
  const about = useIntel('ip', ip, readIp, v6 ? { ipv6: ip } : { ipv4: ip });
  return (
    <div className="stack">
      <Part query={about} bare>
        {(d) => (
          <div className="stack">
            <Verdict risks={d.risks} what="entry for this address" />
            <Card title="Network" pad>
              {!d.network && !d.names.length ? <p className="muted">Cloudflare knows no network for this address.</p> : <Facts rows={[...(d.network ? [['AS number', d.network.asn && <LookupLink value={d.network.asn} />] as [string, ReactNode], ...networkRows(d.network)] : []), ['Name of the address', d.names.length > 0 && <span className="lookup-lines mono">{d.names.map((n) => <span key={n}>{n}</span>)}</span>]]} />}
            </Card>
          </div>
        )}
      </Part>
      <Card title={v6 ? 'Names that lead here' : <><h2>Names that lead here</h2><span className="count">Last 30 days</span></>}>
        {v6 ? <Empty title="Not known for IPv6">Cloudflare keeps this list only for IPv4 addresses.</Empty> : <Names ip={ip} after={about} />}
      </Card>
    </div>
  );
}

const PER_PAGE = 50;

function Names({ ip, after }: { ip: string; after: Loaded<unknown> }) {
  const account = useAccount();
  const query = useInfiniteQuery<Hostname[], CfError, Hostname[], unknown[], number>({
    queryKey: ['intel', account.id, 'dns', ip],
    queryFn: async ({ pageParam }) => readHostnames((await call({ path: `/accounts/${account.id}/intel/dns`, query: { ipv4: ip, page: pageParam, per_page: PER_PAGE } })).result),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.length < PER_PAGE ? undefined : pages.length + 1),
    select: (data) => data.pages.flat(),
    ...ONCE,
  });
  return (
    <Part query={query} after={after}>
      {(names) => !names.length ? <Empty title="No name was seen">In the last 30 days, Cloudflare saw no domain that leads to this address.</Empty> : (
        <>
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>First seen</th><th>Last seen</th></tr></thead>
            <tbody>{names.map((n, i) => <tr key={`${n.name} ${i}`}><td><div className="cell"><LookupLink value={n.name} /></div></td><td>{day(n.first)}</td><td>{day(n.last)}</td></tr>)}</tbody>
          </table></div>
          {query.isFetchNextPageError && <p className="form-error lookup-more" role="alert">{query.error.message}</p>}
          {query.hasNextPage && <div className="table-foot"><span>{num(names.length)} names. Each further page counts as one more question.</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Show more</Button></div>}
        </>
      )}
    </Part>
  );
}

/* ---------- Networks ---------- */

const STEP = 90;

function NetworkParts({ asn }: { asn: string }) {
  const id = asn.slice(2);
  const [max, setMax] = useState(STEP);
  const about = useIntel(`asn/${id}`, asn, readAsn);
  const ranges = useIntel(`asn/${id}/subnets`, asn, readSubnets);
  return (
    <div className="stack">
      <Card title="Network" pad><Part query={about} rows={2} bare>{(n) => (n.name || n.kind || n.country ? <Facts rows={networkRows(n)} /> : <p className="muted">Cloudflare knows only the number of this network.</p>)}</Part></Card>
      <Part query={ranges} after={about} bare>
        {(s) => (
          <div className="stack">
            <div className="tiles"><Tile label="IP addresses" value={num(s.addresses)} /><Tile label="Ranges" value={num(s.count)} /></div>
            <Card title="Ranges of this network">
              {!s.list.length ? <Empty title="No range is known" /> : (
                <>
                  <div className="card-body lookup-ranges mono">{s.list.slice(0, max).map((r) => <span key={r}>{r}</span>)}</div>
                  {s.list.length > max ? <div className="table-foot"><span>{num(max)} of {num(s.list.length)}</span><Button onClick={() => setMax(max + STEP * 2)}>Show more</Button></div> : (s.count ?? 0) > s.list.length && <p className="table-foot"><span className="row"><Info size={14} /> Cloudflare sent {num(s.list.length)} of {num(s.count)}.</span></p>}
                </>
              )}
            </Card>
          </div>
        )}
      </Part>
    </div>
  );
}
