import { useZones } from '../lib/account';
import { CHECK_REGIONS, goodText, isWeb, requestText, seconds, TYPES, type CheckForm } from '../lib/server-checks';
import { Field } from '../ui/kit';
import { Toggle } from './zone-ssl';
import './balancing.css';

/** Cloudflare sends health checks of a domain only over these. */
const FOR_HEALTH = new Set(['https', 'http', 'tcp']);

/** Everything that says how a server is tested. A monitor belongs to pools, a health check to one server. */
export function CheckFields({ form: f, set, kind, fresh }: { form: CheckForm; set: (change: Partial<CheckForm>) => void; kind: 'monitor' | 'health'; /** A new one, of which most people need only the first fields. */ fresh?: boolean }) {
  const zones = useZones().data ?? [], web = isWeb(f.type), health = kind === 'health';
  const number = (key: 'interval' | 'timeout' | 'retries' | 'down' | 'up', label: string, hint?: string) => <Field label={label} hint={hint}><input inputMode="numeric" value={f[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>;
  return (
    <>
      <div className="domain-fields">
        <Field label="Name" hint={health ? 'Letters, numbers, hyphens and underscores.' : undefined}><input value={f.name} spellCheck={false} placeholder={health ? 'web-server' : 'Home page'} onChange={(e) => set({ name: e.target.value })} /></Field>
        {health && <Field label="Server" hint="Its own address. A proxied hostname would test Cloudflare."><input className="mono" value={f.address} spellCheck={false} placeholder="203.0.113.10" onChange={(e) => set({ address: e.target.value })} /></Field>}
        <Field label="Type">
          <select value={f.type} onChange={(e) => set({ type: e.target.value })}>
            {!TYPES.some(([id]) => id === f.type) && <option value={f.type}>{f.type}</option>}
            {TYPES.filter(([id]) => !health || FOR_HEALTH.has(id)).map(([id, name]) => <option key={id} value={id}>{name}{['icmp_ping', 'udp_icmp', 'smtp'].includes(id) ? ', Enterprise only' : ''}</option>)}
          </select>
        </Field>
        {web && <Field label="Path"><input className="mono" value={f.path} spellCheck={false} placeholder="/health" onChange={(e) => set({ path: e.target.value })} /></Field>}
        {f.type !== 'icmp_ping' && <Field label={web ? 'Port (optional)' : 'Port'} hint={web ? `Empty means ${f.type === 'https' ? 443 : 80}.` : undefined}><input inputMode="numeric" value={f.port} onChange={(e) => set({ port: e.target.value })} /></Field>}
        {web && <Field label="Expected status codes" hint="Such as 200, or 2xx for all from 200 to 299."><input className="mono" value={f.codes} spellCheck={false} onChange={(e) => set({ codes: e.target.value })} /></Field>}
        {number('interval', 'Seconds between two checks', health ? undefined : 'At least 60 on Pro, 15 on Business and 10 on Enterprise.')}
      </div>
      <details className="mv-more" open={!fresh}>
        <summary>More settings</summary>
        <div className="lb-more">
          {web && (
            <>
              <div className="domain-fields">
                <Field label="Text in the answer (optional)" hint="Has to stand in its first 10 kB."><input value={f.body} spellCheck={false} placeholder="ok" onChange={(e) => set({ body: e.target.value })} /></Field>
                <Field label="Method">{health ? <select value={f.method} onChange={(e) => set({ method: e.target.value })}><option>GET</option><option>HEAD</option></select> : <input className="mono" value={f.method} spellCheck={false} onChange={(e) => set({ method: e.target.value.toUpperCase() })} />}</Field>
              </div>
              <Field label="Headers to send (optional)" hint="One per line. Many servers need the header Host to know which site is meant."><textarea rows={2} value={f.headers} spellCheck={false} placeholder="Host: www.example.com" onChange={(e) => set({ headers: e.target.value })} /></Field>
              <Toggle label="Follow redirects" hint="Tests the page that a redirect leads to. Otherwise a redirect counts as another status code." checked={f.follow} onChange={(follow) => set({ follow })} />
              {f.type === 'https' && <Toggle label="Accept every certificate" hint="For servers with a certificate that they made themselves." checked={f.insecure} onChange={(insecure) => set({ insecure })} />}
            </>
          )}
          <div className="domain-fields">
            {number('timeout', 'Seconds to wait for an answer')}
            {number('retries', 'Retries after no answer', 'They follow at once.')}
            {number('down', 'Failed checks until it counts as down')}
            {number('up', 'Good checks until it is healthy again')}
          </div>
          {web && !health && (
            <Field label="Behave like a domain (optional)" hint="Uses the settings of this domain on the way to the server, such as authenticated origin pulls.">
              <select value={f.zone} onChange={(e) => set({ zone: e.target.value })}>
                <option value="">No</option>
                {f.zone && !zones.some((z) => z.name === f.zone) && <option>{f.zone}</option>}
                {zones.map((z) => <option key={z.id}>{z.name}</option>)}
              </select>
            </Field>
          )}
          {health && (
            <>
              <Regions value={f.regions} onChange={(regions) => set({ regions })} options={CHECK_REGIONS} none="Without a choice, Cloudflare picks a region." />
              <Field label="Note (optional)"><input value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
            </>
          )}
        </div>
      </details>
      <p className="small muted break">{requestText(f)}, every {seconds(Number(f.interval) || 0)}. {goodText(f)}</p>
    </>
  );
}

export function Regions({ value, onChange, options, none }: { value: string[]; onChange: (regions: string[]) => void; options: [string, string][]; none: string }) {
  const odd = value.filter((r) => !options.some(([id]) => id === r)), all: [string, string][] = [...options, ...odd.map((r): [string, string] => [r, r === 'ALL_REGIONS' ? 'All regions' : r])];
  return (
    <div className="field" role="group" aria-label="Test from">
      <span>Test from</span>
      <div className="lb-regions">{all.map(([id, name]) => <label key={id} className="check"><input type="checkbox" checked={value.includes(id)} onChange={() => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])} /> {name}</label>)}</div>
      <span className="hint">{none} Each region sends its own checks, so many regions mean more requests to your servers.</span>
    </div>
  );
}
