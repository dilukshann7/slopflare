import { Copy, Info, Save, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { NEEDS, schemas as SCHEMAS } from '../data/api-shield';
import { bridge, call, copy, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ANSWERS, canBlock, readOpenApi, type Answer, type Checks, type Endpoint, type SchemaFacts } from '../lib/api-shield';
import { bytes, dateTime, num } from '../lib/format';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { FileInput } from '../ui/file-input';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, Switch } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { answers, askAnswer, checksPath, EDIT, EndpointList, keyOf, many, saveEndpoints, useChecks, useOwnAnswers } from './api-shield-parts';

/** In a custom rule, this is true for a request that does not fit an uploaded schema. */
const CONDITION = 'cf.schema_validation.uploaded.violated';

export function SchemaChecks({ zone }: { zone: Zone }) {
  const [open, setOpen] = useState<{ id: string; fresh?: boolean } | 'upload'>();
  return (
    <>
      <Action zone={zone} />
      <ResourceCard def={SCHEMAS} zone={zone} refresh={[keyOf(zone, 'schema'), keyOf(zone, 'operations')]} onOpen={(id) => setOpen({ id })} toolbar={<Button kind="primary" onClick={() => setOpen('upload')}><Upload size={14} /> Upload schema</Button>} />
      {open === 'upload' && <UploadDialog zone={zone} onClose={() => setOpen(undefined)} onDone={(id) => setOpen({ id, fresh: true })} />}
      {open && open !== 'upload' && <SchemaDialog zone={zone} id={open.id} fresh={open.fresh} onClose={() => setOpen(undefined)} />}
    </>
  );
}

/* ---------- What happens to a request that does not fit ---------- */

function Action({ zone }: { zone: Zone }) {
  const checks = useChecks(zone), own = useOwnAnswers(zone);
  const save = useAction((body: Partial<Checks>) => call({ method: 'PATCH', path: checksPath(zone), body }), {
    success: (body) => ('validation_override_mitigation_action' in body ? (body.validation_override_mitigation_action ? 'Schema checks are paused' : 'Schema checks are running') : 'Action saved'),
    refresh: [keyOf(zone, 'checks')], needs: EDIT,
  });
  const pause = async (now: Checks, on: boolean) => {
    const blocks = canBlock(now, own.data?.values());
    const yes = on
      ? await ask({ title: 'Pause all schema checks?', body: `Nothing happens to requests that do not fit a schema${blocks ? ', so those that are blocked now reach your server again' : ''}. The schemas and actions stay as they are.`, action: 'Pause checks' })
      : !blocks || await ask({ title: 'Resume the schema checks?', body: 'Cloudflare again refuses requests that do not fit a schema where the action is Block.', action: 'Resume checks', safe: true });
    if (yes) save.mutate({ validation_override_mitigation_action: on ? 'none' : null });
  };
  return (
    <Card title="Requests that do not fit">
      <Async query={checks} needs={NEEDS} rows={2}>
        {(now) => {
          const usual = now.validation_default_mitigation_action, paused = now.validation_override_mitigation_action === 'none';
          const others = [...(own.data?.values() ?? [])], counted = (['block', 'log', 'none'] as const).map((a) => [a, others.filter((o) => o === a).length] as const).filter(([, n]) => n);
          return (
            <>
              <div className="setting">
                <div><b>Action for the domain</b><p>For every endpoint without an action of its own.{others.length > 0 && ` ${many(others.length)} ${others.length === 1 ? 'has' : 'have'} one: ${counted.map(([a, n]) => `${num(n)} ${ANSWERS[a].toLowerCase()}`).join(', ')}.`}</p></div>
                <select
                  className="shield-select" aria-label="Action for the domain" disabled={save.isPending} value={usual}
                  onChange={async (e) => { const to = e.target.value as Answer; if (await askAnswer(`all endpoints of ${zone.name}`, [usual], to)) save.mutate({ validation_default_mitigation_action: to }); }}
                >
                  {answers(zone).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
              <div className="setting">
                <div><b>Pause all checks</b><p>Stops every action at once, for example while you look for a fault.</p></div>
                <Switch label="Pause all checks" checked={paused} disabled={save.isPending} onChange={(on) => pause(now, on)} />
              </div>
              <div className="note-box domain-note">
                <Info size={16} />
                <div>
                  Cloudflare now recommends a custom rule for this, with the condition <span className="mono">{CONDITION}</span>. A rule can also look at the country, the address or a bot score.
                  <div className="row wrap"><Button onClick={() => copy(CONDITION, 'Condition copied')}><Copy size={14} /> Copy condition</Button><Button onClick={() => go('zones', zone.id, 'security', 'waf')}>Go to custom rules</Button></div>
                </div>
              </div>
            </>
          );
        }}
      </Async>
    </Card>
  );
}

/* ---------- Schemas ---------- */

/** Schemas in use at the same time, and their size together, as the documentation says. */
const ROOM: [RegExp, number, string][] = [[/^free/i, 5, '200 KiB'], [/^pro/i, 5, '500 KiB'], [/^business/i, 10, '2 MiB']];

function UploadDialog({ zone, onClose, onDone }: { zone: Zone; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const { key } = useResource(SCHEMAS, zone, false);
  const room = ROOM.find(([plan]) => plan.test(zone.plan.name));
  const made = useRef('');
  const save = useAction(async () => {
    const { result } = await call<{ schema_id: string }>({ method: 'POST', path: `/zones/${zone.id}/${SCHEMAS.path}`, body: { kind: 'openapi_v3', name: name.trim(), source: text, validation_enabled: false } });
    made.current = result!.schema_id;
  }, { success: 'Schema uploaded', refresh: [key], needs: EDIT, inline: true, onDone: () => onDone(made.current) });
  const facts = useMemo((): SchemaFacts | undefined => { try { return readOpenApi(text); } catch { return undefined; } }, [text]);
  const load = async (file?: File) => {
    if (!file) return;
    setProblem('');
    setText(await file.text());
    if (!name.trim()) setName(file.name);
  };
  const submit = () => {
    setTries((n) => n + 1);
    save.reset();
    try {
      readOpenApi(text);
      if (!name.trim()) throw new Error('Name is required.');
    } catch (e) {
      return setProblem((e as Error).message);
    }
    setProblem('');
    save.mutate();
  };
  return (
    <Dialog wide title="Upload schema" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Upload schema</Button></>}>
      <p className="muted">An OpenAPI 3.0 document, as JSON or YAML. It is not used for checks until you switch it on.{room && ` Your plan can use ${room[1]} schemas at a time, with ${room[2]} together.`}</p>
      <Field label="File"><FileInput accept=".json,.yaml,.yml" onChange={(e) => load(e.target.files?.[0])} /></Field>
      <Field label="Or paste the schema"><textarea rows={9} value={text} spellCheck={false} onChange={(e) => { setProblem(''); setText(e.target.value); }} /></Field>
      <Field label="Name"><input value={name} spellCheck={false} autoComplete="off" placeholder="shop-api.yaml" onChange={(e) => { setProblem(''); setName(e.target.value); }} /></Field>
      {facts && (
        <div className="inset small">
          <div>{facts.title ? `“${facts.title}”, ` : ''}OpenAPI {facts.version}{facts.hosts.length > 0 && `, for ${facts.hosts.join(', ')}`}, {bytes(new Blob([text]).size)}</div>
          {facts.notes.map((n) => <div key={n} className="muted">{n}</div>)}
        </div>
      )}
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}

interface Schema {
  schema_id: string;
  name: string;
  source: string;
  validation_enabled: boolean;
  created_at: string;
}

function SchemaDialog({ zone, id, fresh, onClose }: { zone: Zone; id: string; /** It has just been uploaded. */ fresh?: boolean; onClose: () => void }) {
  const path = `/zones/${zone.id}/${SCHEMAS.path}/${enc(id)}`;
  const { key } = useResource(SCHEMAS, zone, false);
  const own = keyOf(zone, 'schema', id);
  const schema = useApi(own, () => get<Schema>(path));
  const endpoints = useApi([...own, 'endpoints'], async () => {
    const [missing, saved] = await Promise.all(['new', 'existing'].map((operation_status) => getAll<Endpoint>(`${path}/operations`, { operation_status })));
    return { missing, saved };
  });
  const checks = useChecks(zone), answersOf = useOwnAnswers(zone);
  const add = useAction((list: Endpoint[]) => saveEndpoints(zone, list), { success: (list) => `${many(list.length)} saved`, refresh: [keyOf(zone)], needs: EDIT, inline: true });
  const use = useAction((on: boolean) => call({ method: 'PATCH', path, body: { validation_enabled: on } }), { success: (on) => (on ? 'Schema is in use' : 'Schema is no longer in use'), refresh: [own, key, keyOf(zone, 'operations')], needs: EDIT, inline: true });
  const askUse = async (on: boolean) => {
    const blocks = checks.data?.validation_override_mitigation_action !== 'none' && canBlock(checks.data, answersOf.data?.values());
    const body = !on ? 'Requests to its endpoints are no longer compared with it, so requests that do not fit reach your server.' : `Requests to its saved endpoints are compared with it from now on.${blocks ? ' Where the action is Block, Cloudflare refuses requests that do not fit, and an app that sends them stops working.' : ''} If another schema in use describes the same endpoint, this one takes its place there.`;
    if (await ask({ title: on ? 'Use this schema?' : 'Stop using this schema?', body, action: on ? 'Use schema' : 'Stop using it', safe: on })) use.mutate(on);
  };
  const saveFile = async ({ name, source }: Schema) => {
    const extension = /^\s*\{/.test(source) ? 'json' : 'yaml';
    const res = await bridge.saveText(source, /\.(json|ya?ml)$/i.test(name) ? name : `${name}.${extension}`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  return (
    <Dialog
      wide title={schema.data?.name ?? 'Schema'} onClose={onClose}
      footer={<>{schema.data && <Button className="left" busy={use.isPending} onClick={() => askUse(!schema.data!.validation_enabled)}>{schema.data.validation_enabled ? 'Stop using it' : 'Use schema'}</Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}
    >
      <Async query={schema} needs={NEEDS} bare>
        {(s) => (
          <div className="stack">
            {fresh && !s.validation_enabled && <div className="note-box"><Info size={16} /><div>The schema is uploaded, but not in use yet. {endpoints.data?.missing.length ? 'Save its endpoints first, then use it.' : 'Use it when you are ready.'}</div></div>}
            <dl className="kv-list"><dt>In use</dt><dd>{s.validation_enabled ? 'Yes' : 'No'}</dd><dt>Uploaded</dt><dd>{dateTime(s.created_at)}</dd></dl>
            <div className="stack tight">
              <b>Endpoints in it</b>
              <Async query={endpoints} needs={NEEDS} rows={2} bare>
                {({ missing, saved }) => !missing.length && !saved.length ? <Empty title="No endpoints found">Cloudflare found no endpoint in this schema. Check that it names a server with a full address, such as https://api.example.com.</Empty> : (
                  <div className="inset row between">
                    <div className="grow break">
                      {missing.length ? <>{many(missing.length)} of {num(missing.length + saved.length)} {missing.length === 1 ? 'is' : 'are'} not saved yet. Cloudflare checks only saved endpoints.<div className="small" style={{ marginTop: 6 }}><EndpointList list={missing} /></div></> : `All ${many(saved.length)} ${saved.length === 1 ? 'is' : 'are'} saved, so Cloudflare can check ${saved.length === 1 ? 'it' : 'them'}.`}
                    </div>
                    {missing.length > 0 && <Button busy={add.isPending} onClick={() => add.mutate(missing)}>Save {many(missing.length)}</Button>}
                  </div>
                )}
              </Async>
            </div>
            <FormError error={add.error ?? use.error} attempt={add.submittedAt + use.submittedAt} />
            <div className="row between"><b>Source</b><span className="row"><Button onClick={() => copy(s.source, 'Schema copied')}><Copy size={14} /> Copy</Button><Button onClick={() => saveFile(s)}><Save size={14} /> Save to a file</Button></span></div>
            <div className="inset"><pre style={{ padding: 0, maxHeight: 280 }}>{s.source}</pre></div>
          </div>
        )}
      </Async>
    </Dialog>
  );
}
