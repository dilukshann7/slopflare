import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { bridge, call, CfError, get, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { changedSince } from '../lib/resource';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, CopyButton, Field } from '../ui/kit';
import { ChangeDialog } from './compute-forms';
import { Toggle } from './zone-ssl';

const NEEDS = 'Zaraz', READS = 'Zaraz Read';
interface Config { enabled?: boolean; endpoint?: string; measurementId?: string; setUpTag?: boolean | null; forwardClientIpHeaders?: boolean; hideOriginalIp?: boolean }

/** Cloudflare may answer 404 until it has been set up. */
const load = async (path: string): Promise<Config> => { try { return (await get<Config | null>(path)) ?? {}; } catch (error) { if (error instanceof CfError && error.status === 404) return {}; throw error; } };
/** Replaces the settings, unless they are not the ones any more that the person saw. */
const save = async (path: string, seen: Config, change: Config, again: string) => {
  const now = await load(path);
  if (changedSince({ ...seen }, { ...now }, sent(now), { keep: ['enabled'] }) || changedSince({ ...seen }, { ...now }, sent(seen), {})) throw new Error(`The gateway was changed elsewhere after you opened it, so nothing was saved. ${again}`);
  return call({ method: 'PUT', path, body: { ...sent(now), ...change } });
};

/** Loads Google's tag from the own domain instead of from Google. Does not need Zaraz, but belongs beside it. */
export function GoogleTag({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/settings/google-tag-gateway/config`, key = ['google-tag', zone.id], query = useApi(key, () => load(path)), [open, setOpen] = useState(false);
  const off = useAction((seen: Config) => save(path, seen, { enabled: false }, 'The page shows it as it is now.'), { success: 'Google tag gateway turned off', refresh: [key], needs: NEEDS });
  return (
    <Card title={<><h2>Google tag gateway</h2>{query.data && <Badge status={query.data.enabled ? 'on' : 'off'} />}</>} actions={query.data && <><Button onClick={() => bridge.openExternal('https://developers.cloudflare.com/google-tag-gateway/')}><ExternalLink size={14} /> About it</Button>{query.data.enabled && <Button kind="danger" busy={off.isPending} onClick={async () => { if (await ask({ title: 'Turn off the Google tag gateway?', body: `${query.data!.setUpTag ? 'Cloudflare no longer puts the tag into your pages. If it stands nowhere else, Google Analytics and Google Ads get no data any more.' : `Requests to ${query.data!.endpoint} go to your server. If your pages load the tag from there, Google gets no data any more.`}`, action: 'Turn off gateway' })) off.mutate(query.data!); }}>Turn off</Button>}<Button kind="primary" onClick={() => setOpen(true)}>{query.data.enabled ? 'Change' : 'Set up'}</Button></>}>
      <p className="zf-lead">Browsers load the tag of Google Analytics, Google Ads or Tag Manager from {zone.name}, and send their data there. Cloudflare passes it on to Google. Fewer visitors are lost to blockers that only know the addresses of Google. It is free, and works without Zaraz.</p>
      <Async query={query} rows={2} needs={READS}>
        {(c) => c.measurementId ? (
          <div className="domain-facts"><dl className="kv-list">
            <dt>Google tag ID</dt><dd className="mono">{c.measurementId}</dd>
            <dt>Path on your site</dt><dd><span className="row" style={{ gap: 4 }}><span className="mono break">https://{zone.name}{c.endpoint}</span><CopyButton text={`https://${zone.name}${c.endpoint}`} label="Copy address" /></span></dd>
            <dt>Tag in your pages</dt><dd>{c.setUpTag ? 'Cloudflare puts it in, and replaces one that is there already' : 'You put it in yourself'}</dd>
            <dt>Addresses of visitors</dt><dd>{c.forwardClientIpHeaders ? 'Passed on to Google' : 'Not passed on to Google'}</dd>
          </dl></div>
        ) : <p className="zf-lead">Not set up yet.</p>}
      </Async>
      {open && query.data && <GatewayDialog zone={zone} path={path} now={query.data} refresh={[key]} onClose={() => setOpen(false)} />}
    </Card>
  );
}
/** `hideOriginalIp` has no effect any more, and Cloudflare keeps what it has. */
const sent = ({ endpoint, measurementId, setUpTag, forwardClientIpHeaders }: Config) => ({ endpoint, measurementId, ...(setUpTag !== undefined && { setUpTag }), ...(forwardClientIpHeaders !== undefined && { forwardClientIpHeaders }) });

function GatewayDialog({ zone, path, now: live, refresh, onClose }: { zone: Zone; path: string; now: Config; refresh: unknown[][]; onClose: () => void }) {
  const now = useOpened(live), start = { id: now.measurementId ?? '', endpoint: now.endpoint || '/metrics', tag: now.setUpTag ?? !now.measurementId, ip: !!now.forwardClientIpHeaders }, [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c }));
  const problem = () => (!/^(GTM|G|GT|AW|DC)-[A-Z0-9-]{4,}$/i.test(f.id.trim()) ? 'Enter the ID of your tag, such as G-ABC1234567 or GTM-ABC1234.' : /^\/[a-z0-9]+$/i.test(f.endpoint.trim()) ? null : 'The path has one part of letters and numbers after the slash, such as /metrics.');
  return (
    <ChangeDialog title="Google tag gateway" action={now.enabled ? 'Save gateway' : 'Turn on gateway'} success={now.enabled ? 'Gateway saved' : 'Google tag gateway turned on'} needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} same={() => !!now.enabled && JSON.stringify(f) === JSON.stringify(start)}
      sure={() => ask({ title: `Use ${f.endpoint.trim()} for Google?`, body: `Cloudflare answers every address below https://${zone.name}${f.endpoint.trim()}/ from then on, on all hostnames of the domain. Pages of your own there cannot be opened any more.${f.tag ? ' It also puts the tag into your pages, where it starts to count visitors. If your visitors have to agree first, take care of that in the tag.' : ''}`, action: now.enabled ? 'Save gateway' : 'Turn on gateway', safe: true })}
      send={() => save(path, now, { enabled: true, measurementId: f.id.trim(), endpoint: f.endpoint.trim(), setUpTag: f.tag, forwardClientIpHeaders: f.ip }, 'Close this window and open it again, so that the other change is not lost.')}>
      <Field label="Google tag ID" hint="It stands in Google Analytics, Google Ads or Tag Manager."><input className="mono" value={f.id} spellCheck={false} placeholder="G-ABC1234567" onChange={(e) => set({ id: e.target.value })} /></Field>
      <Field label="Path on your site" hint="Has to be free: no page of yours may start with it."><input className="mono" value={f.endpoint} spellCheck={false} onChange={(e) => set({ endpoint: e.target.value })} /></Field>
      <Toggle label="Put the tag into my pages" hint="Replaces a Google tag that is there already. Turn it off if you load the tag from this path yourself." checked={f.tag} onChange={(tag) => set({ tag })} />
      <Toggle label="Pass on the IP address of visitors" hint="Google can then tell the place better. Your privacy policy has to say so." checked={f.ip} onChange={(ip) => set({ ip })} />
    </ChangeDialog>
  );
}
