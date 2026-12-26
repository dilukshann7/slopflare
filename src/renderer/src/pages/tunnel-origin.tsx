import { X } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useOrganization } from '../lib/organization';
import { accessProblem, changed, groupsFor, GROUPS, inherited, ORIGIN, originProblem, teamOf, toAccess, toOriginForm, toRequest, unknownKeys, withAccess, type AccessCheck, type OriginField, type OriginForm, type OriginGroup, type Request } from '../lib/origin';
import type { Row } from '../lib/resource';
import type { ServiceType } from '../lib/tunnel';
import { ask, Segmented, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { EditDialog } from './media-parts';
import './rules.css';
import './security.css';

const APPS = SECTIONS.access.find((r) => r.id === 'apps')!;
const ON: Record<string, string> = { on: 'on', off: 'off' };

/**
 * How cloudflared reaches one service, or all services that have no settings of their own.
 * `save` gets the new settings, and refuses if somebody changed the tunnel after this window was opened.
 */
export function OriginDialog({ title, type, own, tunnel, refresh, needs, save, onClose }: {
  title: string;
  /** Of the service. Left out for the defaults of the tunnel. */
  type?: ServiceType;
  own?: Request;
  /** The defaults of the tunnel, for a hostname. */
  tunnel?: Request;
  refresh: unknown[][];
  needs: string;
  save: (request: Request) => Promise<unknown>;
  onClose: () => void;
}) {
  // As it was when the window opened. The configuration is loaded again meanwhile.
  const [old] = useState(own), [before] = useState(() => toOriginForm(old)), [form, setForm] = useState<OriginForm>(before);
  const [was] = useState(() => toAccess(old)), [access, setAccess] = useState<AccessCheck>(was);
  const groups = groupsFor(type), tabs = [...GROUPS.filter(([id]) => groups.includes(id)), ...(groups.includes('http') ? [['access', 'Access'] as const] : [])] as [OriginGroup | 'access', string][];
  const [tab, setTab] = useState(tabs[0][0]);
  const all = !type, team = teamOf(useOrganization().data?.auth_domain), kept = unknownKeys(old);
  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));
  return (
    <EditDialog<Request>
      wide title={title} action="Save settings" success="Settings saved" needs={needs} refresh={refresh} onClose={onClose}
      problem={() => originProblem(form, before) ?? accessProblem(access, was, team, old)}
      body={() => (changed(form, before, access, was) ? withAccess(toRequest(form, before, old), access, was, team) : null)}
      sure={async () => {
        if (form.noTLSVerify === 'on' && before.noTLSVerify !== 'on' && !(await ask({ title: 'Accept every certificate?', body: `cloudflared then no longer notices if another program answers in place of ${all ? 'your services' : 'this service'}. Between two computers, enter the name in the certificate instead.`, action: 'Accept every certificate' }))) return false;
        if (was.state === 'on' && access.state !== 'on') return ask({ title: 'Stop checking sign-ins here?', body: 'cloudflared then passes on requests without a sign-in through Access. Whether somebody has to sign in is up to the application in Access alone.', action: 'Stop checking' });
        return true;
      }}
      save={save}
    >
      {all && <p className="muted">These apply to every public hostname of this tunnel that has no setting of its own.</p>}
      <Segmented label="Kind of settings" value={tab} onChange={setTab} options={tabs} />
      {tab === 'access' ? <AccessPart value={access} onChange={setAccess} all={all} inheritedOn={toAccess(tunnel).state === 'on'} team={team} /> : (
        <div className="tn-settings">{ORIGIN.filter((f) => f.group === tab).map((f) => <Setting key={f.key} field={f} value={form[f.key]} given={inherited(f, tunnel)} all={all} wasOff={before[f.key] === 'off'} onChange={(v) => set(f.key, v)} />)}</div>
      )}
      {kept.length > 0 && <p className="small muted break">Other settings stay as they are: {kept.join(', ')}.</p>}
    </EditDialog>
  );
}

function Setting({ field: f, value, given, all, wasOff, onChange }: { field: OriginField; value: string | null; /** What applies without a value. */ given: string; all: boolean; wasOff: boolean; onChange: (value: string) => void }) {
  const input = () => {
    if (value === null) return <span className="small muted">Set in a way that this form cannot show. It stays as it is.</span>;
    if (f.kind === 'switch') {
      if (all) return <Switch label={f.label} checked={value === 'on'} onChange={(on) => onChange(on ? 'on' : wasOff ? 'off' : '')} />;
      return <select aria-label={f.label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Like the tunnel ({ON[given]})</option><option value="on">On</option><option value="off">Off</option></select>;
    }
    if (f.kind === 'choice') return <select aria-label={f.label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{all ? `Usual (${given})` : `Like the tunnel (${given})`}</option>{f.options!.map(([id, label]) => <option key={id} value={id || 'regular'}>{label}</option>)}</select>;
    const plain = f.kind === 'seconds' ? given.replace(' seconds', '') : given;
    const box = <input aria-label={f.kind === 'seconds' ? `${f.label}, in seconds` : f.label} className={f.kind === 'text' ? 'mono' : undefined} inputMode={f.kind === 'text' ? undefined : 'numeric'} value={value} placeholder={plain || f.placeholder} spellCheck={false} autoComplete="off" onChange={(e) => onChange(e.target.value)} />;
    return f.kind === 'seconds' ? <div className="tn-unit">{box}<span className="small muted">seconds</span></div> : box;
  };
  return <div className="tn-field"><div><div>{f.label}</div>{f.hint && <div className="small">{f.hint}</div>}</div>{input()}</div>;
}

/** Lets cloudflared itself look whether a request came through the sign-in of an application. */
function AccessPart({ value, onChange, all, inheritedOn, team }: { value: AccessCheck; onChange: (value: AccessCheck) => void; all: boolean; inheritedOn: boolean; team?: string }) {
  const { query } = useResource(APPS), apps = (query.data?.rows ?? []).filter((r: Row) => r.aud), set = (next: Partial<AccessCheck>) => onChange({ ...value, ...next });
  const nameOf = (tag: string) => { const app = apps.find((a) => a.aud === tag); return app ? app.name || app.domain : `Another application, ${tag.slice(0, 8)}`; };
  const left = apps.filter((a) => !value.tags.includes(a.aud));
  return (
    <div className="tn-settings">
      <div className="tn-field">
        <div><div>Let in only who signed in through Access</div><div className="small">cloudflared looks at each request again and refuses those that did not pass the application. It is a second lock, if somebody finds a way around the first one.</div></div>
        {all ? <Switch label="Let in only who signed in through Access" checked={value.state === 'on'} onChange={(on) => set({ state: on ? 'on' : value.tags.length ? 'off' : '' })} />
          : <select aria-label="Let in only who signed in through Access" value={value.state} onChange={(e) => set({ state: e.target.value as AccessCheck['state'] })}><option value="">Like the tunnel ({inheritedOn ? 'on' : 'off'})</option><option value="on">On</option><option value="off">Off</option></select>}
      </div>
      {value.state === 'on' && (
        <div className="stack tight">
          <div>Applications whose sign-in counts</div>
          {(value.tags.length > 0 || left.length > 0) && (
            <div className="rule-values">
              {value.tags.map((t) => <span key={t} className="rule-value"><span className="break">{nameOf(t)}</span><button type="button" aria-label={`Take out ${nameOf(t)}`} onClick={() => set({ tags: value.tags.filter((x) => x !== t) })}><X size={12} /></button></span>)}
              {left.length > 0 && <select aria-label="Add an application" value="" onChange={(e) => e.target.value && set({ tags: [...value.tags, e.target.value] })}><option value="">{value.tags.length ? 'Add another' : 'Choose an application'}</option>{left.map((a) => <option key={a.id} value={a.aud}>{a.name || a.domain}{a.domain && a.name && a.domain !== a.name ? `, ${a.domain}` : ''}</option>)}</select>}
            </div>
          )}
          {query.error && !query.data ? <p className="small muted">Your applications could not be loaded. {query.error.message}</p> : query.data && !apps.length && <p className="small muted">There is no application yet. Add one under Access for this hostname first.</p>}
          <p className="small muted">{team ? <>Checked with the team <span className="mono">{team}</span>.</> : 'Zero Trust is not set up, or your token cannot read it.'} Requests without such a sign-in get an error, so the application has to be for the same hostname.</p>
        </div>
      )}
    </div>
  );
}
