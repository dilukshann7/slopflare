import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { PHASES } from '../data/phases';
import { call, get, useAction, useApi } from '../lib/api';
import { guardOf, hostProblem, mtlsExpression, MTLS_RULE, type Guard } from '../lib/mtls';
import { go } from '../lib/route';
import { ascii } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton } from '../ui/kit';
import { addRule, useRules } from '../ui/rule-editor';
import { ChangeDialog } from './compute-forms';

const NEEDS = 'SSL and Certificates', PHASE = PHASES.find((p) => p.phase === 'http_request_firewall_custom')!;

const GUARDS: Record<Guard, [status: string, label: string]> = { blocked: ['active', 'Blocked'], passed: ['pending', 'Not always blocked'], some: ['pending', 'Depends on the request'], open: ['pending', 'Still let in'] };

/** Client certificates have no effect before a host asks for them, and nobody is kept out before a rule does it. */
export function CertificateHosts({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/certificate_authorities/hostname_associations`, key = ['mtls-hosts', zone.id], load = async () => ((await get<{ hostnames?: string[] | null } | null>(path))?.hostnames ?? []).map(ascii).sort(), query = useApi(key, load), rules = useRules(zone, PHASE.phase), [adding, setAdding] = useState(false);
  const hosts = query.data ?? [], guard = (host: string) => guardOf(rules.data?.rules, host), open = hosts.filter((h) => ['some', 'open'].includes(guard(h)));
  // The request replaces the whole list, so it starts from the one that is at Cloudflare now.
  const write = async (change: (now: string[]) => string[]) => call({ method: 'PUT', path, body: { hostnames: change(await load()) } });
  const remove = useAction((host: string) => write((now) => now.filter((h) => h !== host)), { success: (host) => `${host} no longer asks for a certificate`, refresh: [key], needs: NEEDS });
  const block = useAction((list: string[]) => addRule(zone.id, PHASE.phase, { action: 'block', expression: mtlsExpression(list), description: MTLS_RULE, enabled: true }), { success: 'Rule added', refresh: [['rules', zone.id, PHASE.phase]], needs: PHASE.needs });
  const askGuard = async () => { if (await ask({ title: `Block everybody without a certificate?`, body: <><p>{open.join(', ')} can then only be opened with one of the certificates below. Everybody else is blocked within seconds. Check first that all of your apps and devices have theirs. Requests that skip your custom rules still get in.</p><p style={{ marginTop: 10 }}>This adds the custom rule “{MTLS_RULE}”, which counts towards the custom rules of your plan. You can turn it off there again.</p></>, action: 'Block everybody else' })) block.mutate(open); };
  const removal = (host: string) => (rules.data === undefined ? `The app could not read your custom rules. If one of them blocks requests without a certificate, nobody can open ${host} any more.` : guard(host) === 'open' ? 'Your apps can still open it, but nobody checks their certificates.' : `The rule that blocks requests without a certificate stays. As ${host} no longer asks for one, ${guard(host) === 'blocked' ? 'nobody can open it any more' : 'more requests than now can be blocked'}. Change the rule first.`);
  return (
    <Card title={<><h2>Hosts that ask for a certificate</h2>{hosts.length > 0 && <span className="count">{hosts.length}</span>}</>} actions={query.data && <Button onClick={() => setAdding(true)}><Plus size={14} /> Add host</Button>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {() => !hosts.length ? <Empty title="No host asks for a certificate yet">The certificates below have no effect until you add a host here. Browsers without a certificate can still open it, until you block them too.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Host</th><th>Without a certificate</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{hosts.map((h) => <tr key={h}><td><div className="cell">{h}</div></td><td>{rules.data === undefined ? <span className="faint">{'\u2013'}</span> : <Badge status={GUARDS[guard(h)][0]} label={GUARDS[guard(h)][1]} />}</td><td className="end"><IconButton danger label={`Remove ${h}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Stop asking for certificates on ${h}?`, body: removal(h), action: 'Remove host', typeToConfirm: guard(h) === 'open' ? undefined : h })) remove.mutate(h); }}><Trash2 size={15} /></IconButton></td></tr>)}</tbody>
              </table>
            </div>
            <div className="table-foot"><span>{rules.error && !rules.data ? 'The app could not read your custom rules, so it does not know who is blocked.' : open.length ? 'A certificate is only asked for. To keep out everybody without one, a rule has to block them.' : hosts.some((h) => guard(h) === 'passed') ? 'A rule above the one that blocks can let requests past it.' : 'Custom rules block everybody without a certificate, apart from addresses that an IP access rule allows.'}</span>{rules.data !== undefined && (open.length ? <Button busy={block.isPending} onClick={askGuard}>{!block.isPending && <ShieldCheck size={14} />} Block everybody else</Button> : <Button onClick={() => go('zones', zone.id, 'security', PHASE.id)}>Open custom rules</Button>)}</div>
          </>
        )}
      </Async>
      {adding && <HostDialog zone={zone} hosts={hosts} send={(host) => write((now) => [...new Set([...now, host])])} refresh={[key]} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function HostDialog({ zone, hosts, send, refresh, onClose }: { zone: Zone; hosts: string[]; send: (host: string) => Promise<unknown>; refresh: unknown[][]; onClose: () => void }) {
  const [text, setText] = useState(''), host = ascii(text.includes('.') || !text.trim() ? text : `${text.trim()}.${zone.name}`);
  return (
    <ChangeDialog title="Add host" action="Add host" success="Host added" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => hostProblem(host, zone.name, hosts)} send={() => send(host)}>
      <Field label="Hostname" hint="Browsers then ask visitors for a certificate when they open this host, and go on without one if there is none. It has to be proxied."><input className="mono" value={text} spellCheck={false} placeholder={`api.${zone.name}`} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}
