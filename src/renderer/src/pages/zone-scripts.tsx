import { ArrowUpRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { bridge, CfError, enc, get, useApi } from '../lib/api';
import { stretch } from '../lib/compute-figures';
import { ago, dash, dateTime, num } from '../lib/format';
import type { Resource, Row } from '../lib/resource';
import type { Zone } from '../lib/types';
import { Async, Badge, Button, Card, CopyButton, Dialog, Empty, Segmented } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';

const NEEDS = 'Page Shield';
type Kind = 'scripts' | 'connections' | 'cookies';
const seen = [{ label: 'First seen', path: 'first_seen_at', as: 'date' as const }, { label: 'Last seen', path: 'last_seen_at', as: 'date' as const }];
const CONNECTIONS: Resource = {
  id: 'connections', title: 'Connections from your pages', noun: 'connection', about: 'Cloudflare has not seen a connection to another address yet.', scope: 'zone', path: 'page_shield/connections', query: { prioritize_malicious: true }, perPage: 100, max: 500, key: 'id', name: 'url', needs: NEEDS, opens: true,
  columns: [{ label: 'Address', path: 'url', as: 'mono' }, { label: 'Reported malicious', path: 'url_reported_malicious', as: 'yesno', alarm: 'Malicious' }, ...seen],
};
const COOKIES: Resource = {
  id: 'cookies', title: 'Cookies of your pages', noun: 'cookie', about: 'Cloudflare has not seen a cookie yet.', scope: 'zone', path: 'page_shield/cookies', perPage: 100, max: 500, key: 'id', name: 'name', needs: NEEDS, opens: true,
  columns: [{ label: 'Name', path: 'name', as: 'mono' }, { label: 'Host', path: 'host' }, { label: 'Set by', path: 'type', labels: { first_party: 'Your site', unknown: 'Not known' } }, ...seen],
};

/** What visitors load, where it connects to, and which cookies it sets. A click says on which pages it was found. */
export function PageResources({ zone, scripts }: { zone: Zone; scripts: Resource }) {
  const [kind, setKind] = useState<Kind>('scripts'), def = kind === 'scripts' ? { ...scripts, opens: true as const } : kind === 'connections' ? CONNECTIONS : COOKIES, [open, setOpen] = useState<string>();
  const { query } = useResource(def, zone), refused = kind !== 'scripts' && !query.data && query.error instanceof CfError && query.error.status >= 400 && query.error.status < 500 && query.error.status !== 429;
  return (
    <>
      <Segmented label="What pages load" value={kind} onChange={(k) => { setOpen(undefined); setKind(k); }} options={[['scripts', 'Scripts'], ['connections', 'Connections'], ['cookies', 'Cookies']]} />
      {refused ? (
        <Card title={def.title}><Empty title="Needs the Business plan" action={<Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/security/page-shield`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>Cloudflare watches {kind} on the Business plan and higher. If the domain has such a plan, your API token may lack the permission for client-side security. Cloudflare answered: {query.error!.message}</Empty></Card>
      ) : <ResourceCard key={kind} def={def} zone={zone} onOpen={setOpen} />}
      {open && <Details zone={zone} kind={kind} id={open} row={query.data?.rows.find((r) => r.id === open)} onClose={() => setOpen(undefined)} />}
    </>
  );
}

/** Scores go from 1, surely bad, to 99, surely good. Without the paid add-on there are none. */
const SCORES: [string, string][] = [['js_integrity_score', 'All together'], ['magecart_score', 'Steals payment data'], ['malware_score', 'Harms the computer'], ['cryptomining_score', 'Uses it to mine coins']];
const verdict = (n: number): [string, string] => (n < 10 ? ['critical', 'Likely'] : n < 50 ? ['pending', 'Possible'] : ['active', 'No sign']);

function Details({ zone, kind, id, row, onClose }: { zone: Zone; kind: Kind; id: string; row?: Row; onClose: () => void }) {
  const query = useApi(['page-resource', zone.id, kind, id], () => get<Row>(`/zones/${zone.id}/page_shield/${kind}/${enc(id)}`)), name = row?.url ?? row?.name ?? 'Details';
  const fact = (label: string, value: ReactNode) => <><dt>{label}</dt><dd>{value}</dd></>;
  return (
    <Dialog wide title={kind === 'cookies' ? `Cookie ${name}` : kind === 'scripts' ? 'Script' : 'Connection'} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <Async query={query} bare needs={NEEDS}>
        {(d) => {
          const pages = (d.page_urls as string[] | undefined) ?? [], scores = SCORES.filter(([k]) => typeof d[k] === 'number'), versions = (d.versions as Row[] | null | undefined) ?? [];
          return (
            <div className="stack">
              <dl className="kv-list">
                {kind !== 'cookies' && fact('Address', <span className="row" style={{ gap: 4 }}><span className="mono break">{d.url}</span><CopyButton text={String(d.url)} label="Copy address" /></span>)}
                {fact('Host', d.host ?? dash)}
                {kind !== 'cookies' && fact('Known as harmful', d.url_reported_malicious || d.domain_reported_malicious ? <Badge status="critical" label={[...(d.malicious_url_categories ?? []), ...(d.malicious_domain_categories ?? [])].join(', ') || 'Yes'} /> : 'No')}
                {kind === 'cookies' && <>{fact('Set by', d.type === 'first_party' ? 'Your site' : 'Not known')}{fact('Domain and path', [d.domain_attribute, d.path_attribute].filter(Boolean).join(' ') || dash)}{fact('Only over HTTPS', d.secure_attribute === undefined ? dash : d.secure_attribute ? 'Yes' : 'No')}{fact('Hidden from scripts', d.http_only_attribute === undefined ? dash : d.http_only_attribute ? 'Yes' : 'No')}{fact('SameSite', d.same_site_attribute ?? dash)}{fact('Ends', d.max_age_attribute ? `After ${stretch(d.max_age_attribute * 1000)}` : d.expires_attribute ? dateTime(d.expires_attribute) : 'With the browser')}</>}
                {fact('First seen', <>{dateTime(d.first_seen_at)}{d.first_page_url && <span className="muted">, on {d.first_page_url}</span>}</>)}
                {fact('Last seen', <>{dateTime(d.last_seen_at)} <span className="muted">({ago(d.last_seen_at)})</span></>)}
                {versions.length > 1 && fact('Changed', `${num(versions.length)} versions, the newest from ${dateTime(versions[0].fetched_at)}`)}
              </dl>
              {scores.length > 0 && <div><h3>What its code looks like</h3><dl className="kv-list" style={{ marginTop: 8 }}>{scores.map(([k, label]) => { const [status, text] = verdict(d[k]); return <div key={k} style={{ display: 'contents' }}><dt>{label}</dt><dd><Badge status={status} label={k === 'js_integrity_score' ? { Likely: 'Likely harmful', Possible: 'Suspicious', 'No sign': 'Looks clean' }[text] : text} /> <span className="muted">Score {d[k]} of 99</span></dd></div>; })}</dl></div>}
              <div>
                <h3>Pages where it was found</h3>
                {pages.length ? <ul className="mv-lines" style={{ margin: '4px 0 0' }}>{pages.slice(0, 50).map((p) => <li key={p}><span className="what mono">{p}</span></li>)}</ul> : <p className="muted" style={{ marginTop: 6 }}>{/^(Free|Pro)/.test(zone.plan.name) ? 'Cloudflare names the pages on the Business plan and higher.' : 'Cloudflare names no page.'}</p>}
              </div>
            </div>
          );
        }}
      </Async>
    </Dialog>
  );
}
