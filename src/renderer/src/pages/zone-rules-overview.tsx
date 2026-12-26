import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { PHASES } from '../data/phases';
import { cloudConnector } from '../data/network';
import { CfError, get, useApi } from '../lib/api';
import { num } from '../lib/format';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { connectorLines, kindsOf, matching, pageRuleLines, phaseLines, routeLines, snippetLines, type RuleLine } from '../lib/rule-overview';
import type { Rule } from '../lib/rules';
import { useRulesets } from '../lib/rulesets';
import type { Zone } from '../lib/types';
import { Badge, Button, Card, Empty, ErrorBox, SearchBox } from '../ui/kit';
import { useResource } from '../ui/resource';
import { loadRules } from '../ui/rule-editor';
import './rules.css';

const nothing = <T,>(answer: Promise<T>) => answer.catch((error) => {
  // Cloudflare answers so while nothing is set up.
  if (error instanceof CfError && error.status === 404) return null;
  throw error;
});

/** Asks for the rules of every kind that this domain uses. The parts of the tab ask for the same, so each of them is there at once. */
export function useAllRules(zone: Zone, tell: (setting: never) => string) {
  const sets = useRulesets(zone), used = new Set(sets.data?.filter((s) => s.kind === 'zone').map((s) => s.phase));
  const phases = PHASES.filter((p) => used.has(p.phase));
  const found = useQueries({ queries: phases.map((p) => ({ queryKey: ['rules', zone.id, p.phase], queryFn: () => loadRules(zone.id, p.phase) })) });
  const pages = useApi(['pagerules', zone.id], () => get<Row[]>(`/zones/${zone.id}/pagerules`, { order: 'priority', direction: 'desc' })), routes = useApi(['routes', zone.id], () => get<Row[]>(`/zones/${zone.id}/workers/routes`));
  const snippets = useApi(['snippets', zone.id, 'rules'], () => nothing(get<Row[] | null>(`/zones/${zone.id}/snippets/snippet_rules`))), connector = useResource(cloudConnector, zone).query;
  const lines: RuleLine[] = [
    ...phases.flatMap((p, i) => phaseLines(p.phase, (found[i].data?.rules ?? []) as Rule[])),
    ...pageRuleLines(pages.data ?? [], tell as (s: Row) => string), ...routeLines(routes.data ?? []), ...snippetLines(snippets.data ?? []), ...connectorLines(connector.data?.rows ?? []),
  ];
  const parts = [...phases.map((p, i) => ({ name: p.title, query: found[i] })), { name: 'Page rules', query: pages }, { name: 'Worker routes', query: routes }, { name: 'Snippets', query: snippets }, { name: 'Cloud Connector rules', query: connector }];
  return { sets, lines, loading: sets.isLoading || parts.some(({ query }) => query.isLoading), failed: parts.filter(({ query }) => query.error && query.data === undefined).map(({ name }) => name) };
}

export function RulesOverview({ zone, all: { sets, lines, loading, failed } }: { zone: Zone; all: ReturnType<typeof useAllRules> }) {
  const [text, setText] = useState(''), [kind, setKind] = useState('');
  const kinds = kindsOf(lines), numbers = new Map(kinds), found = matching(lines, text, kind), off = lines.filter((l) => !l.on).length;
  if (sets.error && !sets.data && !lines.length && !loading) return <ErrorBox error={sets.error} needs="Zone WAF" retry={() => sets.refetch()} />;
  return (
    <Card title={<><h2>All rules</h2>{lines.length > 0 && <span className="count">{num(lines.length)}{off > 0 && `, ${num(off)} off`}</span>}</>} actions={lines.length > 0 && (
      <>
        <SearchBox value={text} onChange={setText} placeholder="Search in all rules" />
        <select aria-label="Kind of rule" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{kinds.map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}</select>
      </>
    )}>
      {!lines.length ? (loading ? <div className="loading" role="status" aria-label="Loading"><i style={{ width: '70%' }} /><i style={{ width: '85%' }} /><i style={{ width: '60%' }} /></div> : <Empty title="No rules yet" action={<Button onClick={() => go('zones', zone.id, 'rules', 'redirects')}>Open redirects</Button>}>Rules change what happens with some requests: send visitors elsewhere, cache a page longer, or change a header. Choose a kind above to add the first one.</Empty>)
        : !found.length ? <Empty title="No rule matches">Change the search or the kind to see other rules.</Empty> : (
          <div className="table-wrap">
            <table className="rule-table overview">
              <thead><tr><th>Kind</th><th>Rule</th><th>What it does</th></tr></thead>
              <tbody>
                {found.map((l) => (
                  <tr key={l.key} data-off={!l.on || undefined}>
                    <td className="muted">{l.kind}{numbers.get(l.kind)! > 1 && <div className="small faint">No. {l.place} of {numbers.get(l.kind)}</div>}</td>
                    <td>
                      <button type="button" className="link break" onClick={() => go('zones', zone.id, ...l.to)}>{l.name}</button> {!l.on && <Badge status="off" />}
                      <div className={`rule-when small muted ${l.code && l.when ? 'mono' : ''}`} title={l.when}>{l.when}</div>
                    </td>
                    <td><div className="rule-when" title={l.does}>{l.does}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {!loading && failed.length > 0 && <div className="table-foot"><span>Not in this list, because Cloudflare did not answer for them: {failed.join(', ')}. Open them above to see why.</span></div>}
    </Card>
  );
}
