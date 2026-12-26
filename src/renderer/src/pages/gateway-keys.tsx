import { KeyRound, Plus, RefreshCw, Stethoscope, Trash2, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { bridge, call, CfError, enc, settled, useAction } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { lasting, PROVIDERS, type Gateway } from '../lib/gateway';
import { aliasProblem, deleteKeyText, keySlug, lastUsed, nameOfProvider, NO_SECRET, readKey, roleProblem, secretKind, secretText, STANDARD, testText, trustPolicy, type CustomProvider, type KeyTest, type ProviderKey, type SecretForm } from '../lib/gateway-rules';
import { go } from '../lib/route';
import { useWantedRow } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, IconButton, Segmented } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { NEEDS, type GatewayTabProps } from './gateway-data';
import { SaveDialog, useCustomProviders, useOf, useRowPin } from './gateway-parts';

const DOCS = 'https://developers.cloudflare.com/ai-gateway/configuration/bring-your-own-keys/';
const ROW = 'gateway-keys';
export const useKeys = (gateway: string) => useOf<ProviderKey>(gateway, 'provider_configs', readKey);
const labelOf = (k: Pick<ProviderKey, 'alias'>) => (k.alias === STANDARD ? 'Standard' : k.alias);
/** A token needs two permissions for this, and Cloudflare does not say which one is missing. */
const reason = (error: unknown) => (error instanceof CfError && error.denied ? new Error(`Your API token is not allowed to do this. It needs the permissions AI Gateway Edit and Secrets Store Edit. Cloudflare answered: ${error.message}`) : error);

type Open = { kind: 'add' } | { kind: 'details' | 'replace'; row: ProviderKey } | null;

/** Keys of AI providers. Each is entered once, and only its end can be seen afterwards. */
export function GatewayKeys({ gateway: g }: GatewayTabProps) {
  const { path, key, query } = useKeys(g.id), custom = useCustomProviders();
  const [open, setOpen] = useState<Open>(null);
  const [tested, setTested] = useState<Record<string, KeyTest>>({});
  const pinOf = useRowPin(g.id, 'keys', ROW, 'Provider key');
  useWantedRow(ROW, { rows: query.data, loading: query.isFetching, idOf: (k) => k.id, noun: 'key' }, (row) => setOpen({ kind: 'details', row }));
  const name = (k: Pick<ProviderKey, 'provider_slug'>) => nameOfProvider(k.provider_slug, custom);
  const test = useAction(async (k: ProviderKey) => {
    const result = (await call<KeyTest>({ method: 'POST', path: `${path}/${enc(k.id)}/test`, body: {} })).result!, text = testText(result, name(k));
    setTested((old) => ({ ...old, [k.id]: result }));
    if (result.status === 'valid') toast.ok(text); else toast.error(text);
  }, { needs: NEEDS });
  const remove = useAction((k: ProviderKey) => call({ method: 'DELETE', path: `${path}/${enc(k.id)}` }).catch((e) => { throw reason(e); }), { success: 'Key deleted', refresh: [key], needs: NEEDS });
  const askRemove = async (k: ProviderKey) => { if (await ask({ title: `Delete the ${labelOf(k) === 'Standard' ? 'standard key' : `key “${k.alias}”`} of ${name(k)}?`, body: deleteKeyText(k, g, name(k)), action: 'Delete key', typeToConfirm: labelOf(k) === 'Standard' ? k.provider_slug : k.alias })) remove.mutate(k); };
  const add = <Button kind="primary" onClick={() => setOpen({ kind: 'add' })}><Plus size={14} /> Add key</Button>;
  return (
    <div className="stack">
      {!g.authentication && !!query.data?.length && (
        <div className="note-box gw-note gw-alert"><TriangleAlert size={16} /><div className="grow">Everybody who knows the address of this gateway can use these keys, and you pay for it. Let the gateway ask for a Cloudflare token.</div><Button onClick={() => go('ai-gateway', 'ai-gateway', g.id, 'settings')}>Open settings</Button></div>
      )}
      <Card title={<><h2>Provider keys</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
        <Async query={query} needs={NEEDS}>
          {(rows) => !rows.length ? (
            <Empty title="No key is stored" action={<div className="row wrap gw-center">{add}<Button onClick={() => bridge.openExternal(DOCS)}>Read more</Button></div>}>Store the key of a provider here, and your apps do not need it any more. {g.byok_only ? 'This gateway only allows your own keys, so requests without one are refused.' : 'Requests without a key are paid with the credits of your account.'}</Empty>
          ) : (
            <>
              <p className="muted small gw-lead">An app’s own key comes first, then the standard key from here. Without both, {g.byok_only ? 'the request is refused.' : 'the credits of your account pay.'}</p>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Provider</th><th>Name</th><th>Key</th><th>Last used</th><th>Changed</th><th /></tr></thead>
                  <tbody>
                    {rows.map((k) => (
                      <tr key={k.id}>
                        <td><div className="cell main"><button type="button" className="link" onClick={() => setOpen({ kind: 'details', row: k })}>{name(k)}</button></div></td>
                        <td>{k.alias === STANDARD ? 'Standard' : <span className="mono">{k.alias}</span>}</td>
                        <td><span className="row gw-tools">{k.aws_role ? 'Role in AWS' : <span className="mono">{k.secret_preview}</span>}{tested[k.id] && <Badge status={{ valid: 'on', invalid: 'error', error: 'pending' }[tested[k.id].status]} label={{ valid: 'Works', invalid: 'Refused', error: 'Not clear' }[tested[k.id].status]} />}</span></td>
                        <td>{lastUsed(k.last_used_at)}</td>
                        <td title={dateTime(k.modified_at)}>{ago(k.modified_at)}</td>
                        <td className="end">
                          <RowPin {...pinOf(`${name(k)}: ${labelOf(k)}`, k.id)} />
                          <IconButton label={`Test the key ${labelOf(k)} of ${name(k)}`} disabled={test.isPending} onClick={() => test.mutate(k)}><Stethoscope size={15} className={test.isPending && test.variables?.id === k.id ? 'spin' : ''} /></IconButton>
                          {!k.aws_role && <IconButton label={`Replace the key ${labelOf(k)} of ${name(k)}`} disabled={test.isPending} onClick={() => setOpen({ kind: 'replace', row: k })}><RefreshCw size={15} /></IconButton>}
                          <IconButton danger label={`Delete the key ${labelOf(k)} of ${name(k)}`} disabled={remove.isPending} onClick={() => askRemove(k)}><Trash2 size={15} /></IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Async>
      </Card>
      {open?.kind === 'add' && <AddDialog gateway={g} path={path} listKey={key} rows={query.data ?? []} custom={custom} onAdded={(row) => setOpen(row?.aws_role ? { kind: 'details', row } : null)} onClose={() => setOpen(null)} />}
      {open?.kind === 'replace' && <ReplaceDialog path={path} listKey={key} row={open.row} name={name(open.row)} onReplaced={() => setTested(({ [open.row.id]: _old, ...rest }) => rest)} onClose={() => setOpen(null)} />}
      {open?.kind === 'details' && <Details row={open.row} name={name(open.row)} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Fields for what a provider needs. What is entered never leaves this window except to Cloudflare. */
function SecretFields({ provider, value, onChange }: { provider: string; value: SecretForm; onChange: (next: SecretForm) => void }) {
  const kind = secretKind(provider), set = (change: Partial<SecretForm>) => onChange({ ...value, ...change });
  const hidden = { type: 'password', autoComplete: 'off', spellCheck: false } as const;
  if (kind === 'aws') return (
    <>
      <Field label="Access key ID"><input {...hidden} value={value.accessKey} onChange={(e) => set({ accessKey: e.target.value })} /></Field>
      <Field label="Secret access key"><input {...hidden} value={value.secretKey} onChange={(e) => set({ secretKey: e.target.value })} /></Field>
      <Field label="Region" hint="Where AWS runs the models."><input value={value.region} spellCheck={false} placeholder="us-east-1" onChange={(e) => set({ region: e.target.value })} /></Field>
    </>
  );
  if (kind === 'google') return (
    <>
      <Field label="Key file of the service account" hint="Paste the whole JSON file."><textarea rows={5} className="gw-hidden" autoComplete="off" spellCheck={false} value={value.key} onChange={(e) => set({ key: e.target.value })} /></Field>
      <Field label="Region" hint="Where Google Cloud runs the models."><input value={value.region} spellCheck={false} placeholder="us-central1" onChange={(e) => set({ region: e.target.value })} /></Field>
    </>
  );
  return <Field label="Key" hint="It goes to Secrets Store of your account and cannot be shown again."><input {...hidden} value={value.key} onChange={(e) => set({ key: e.target.value })} /></Field>;
}

function AddDialog({ gateway: g, path, listKey, rows, custom, onAdded, onClose }: { gateway: Gateway; path: string; listKey: string[]; rows: ProviderKey[]; custom: CustomProvider[]; onAdded: (row?: ProviderKey) => void; onClose: () => void }) {
  const client = useQueryClient();
  const [provider, setProvider] = useState('');
  const [named, setNamed] = useState(false);
  const [alias, setAlias] = useState('');
  const [secret, setSecret] = useState(NO_SECRET);
  const [way, setWay] = useState<'key' | 'role'>('key');
  const [role, setRole] = useState({ arn: '', region: '' });
  const [limit, setLimit] = useState({ requests: '', seconds: '60' });
  const name = nameOfProvider(provider, custom), taken = rows.some((k) => k.provider_slug === provider && k.alias === STANDARD), asRole = provider === 'aws-bedrock' && way === 'role';
  const pick = (next: string) => { setProvider(next); setSecret(NO_SECRET); setNamed(rows.some((k) => k.provider_slug === next && k.alias === STANDARD)); };
  const submit = async () => {
    if (!provider) throw new Error('Choose a provider.');
    const as = named ? alias.trim() : STANDARD, problem = named && (as === STANDARD ? 'The name default belongs to the standard key.' : aliasProblem(as));
    if (problem) throw new Error(problem);
    const exists = (list: ProviderKey[]) => { if (list.some((k) => k.provider_slug === provider && k.alias === as)) throw new Error(named ? `${name} already has a key with this name. Choose another name, or replace that key.` : `${name} already has a standard key. Replace it in the list, or give this one a name.`); };
    exists(rows);
    const many = limit.requests.trim(), seconds = limit.seconds.trim();
    if (many && (!/^[1-9]\d*$/.test(many) || !/^[1-9]\d*$/.test(seconds))) throw new Error('The request limit and its seconds must be whole numbers over 0.');
    if (asRole) { const wrong = roleProblem(role.arn.trim(), role.region.trim()); if (wrong) throw new Error(wrong); }
    const body = { alias: as, default_config: !named, provider_slug: provider, ...(many ? { rate_limit: Number(many), rate_limit_period: Number(seconds) } : {}), ...(asRole ? { aws_role: { role_arn: role.arn.trim(), sts_region: role.region.trim() } } : { secret: secretText(provider, secret) }) };
    const { result } = await call<ProviderKey>({ method: 'POST', path, body }).catch((e) => { throw reason(e); });
    setSecret(NO_SECRET);
    toast.ok(`Key of ${name} stored`);
    await settled(client.invalidateQueries({ queryKey: listKey }));
    onAdded(result && readKey(result));
    return false;
  };
  return (
    <SaveDialog title="Add key" action="Store key" onSave={submit} onClose={onClose}>
      <Field label="Provider">
        <select value={provider} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose one</option>
          {custom.length > 0 && <optgroup label="Your own providers">{custom.map((p) => <option key={p.id} value={keySlug(p, g)}>{p.name}</option>)}</optgroup>}
          <optgroup label="Providers">{PROVIDERS.filter(([id]) => id !== 'workers-ai').map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
        </select>
      </Field>
      {provider === 'aws-bedrock' && <Segmented label="Sign in to AWS with" value={way} onChange={setWay} options={[['key', 'Access key'], ['role', 'Role, without a key']]} />}
      {provider && (asRole ? (
        <>
          <Field label="ARN of the role" hint="After saving, you get the trust policy that this role needs."><input value={role.arn} spellCheck={false} placeholder="arn:aws:iam::123456789012:role/ai-gateway" onChange={(e) => setRole({ ...role, arn: e.target.value })} /></Field>
          <Field label="Region" hint="Where Cloudflare signs in to AWS."><input value={role.region} spellCheck={false} placeholder="us-east-1" onChange={(e) => setRole({ ...role, region: e.target.value })} /></Field>
        </>
      ) : <SecretFields provider={provider} value={secret} onChange={setSecret} />)}
      <Field label="Used for" hint={named ? 'Good for a second key, for example of another team.' : taken ? 'There is a standard key already.' : 'The app does not have to change anything.'}>
        <select value={named ? 'named' : 'standard'} onChange={(e) => setNamed(e.target.value === 'named')}><option value="standard" disabled={taken}>All requests without a key of their own</option><option value="named">Only requests that ask for it by name</option></select>
      </Field>
      {named && <Field label="Name" hint="Apps ask for it with the header cf-aig-byok-alias."><input value={alias} spellCheck={false} placeholder="production" onChange={(e) => setAlias(e.target.value)} /></Field>}
      <div className="cols">
        <Field label="Request limit (optional)"><input inputMode="numeric" value={limit.requests} placeholder="No limit" onChange={(e) => setLimit({ ...limit, requests: e.target.value })} /></Field>
        <Field label="Within seconds"><input inputMode="numeric" value={limit.seconds} disabled={!limit.requests.trim()} onChange={(e) => setLimit({ ...limit, seconds: e.target.value })} /></Field>
      </div>
      <p className="small muted">Later you can only replace the key itself. For another name or limit, delete it and add it again.</p>
    </SaveDialog>
  );
}

function ReplaceDialog({ path, listKey, row, name, onReplaced, onClose }: { path: string; listKey: string[]; row: ProviderKey; name: string; /** What was found out about the old key does not count for the new one. */ onReplaced: () => void; onClose: () => void }) {
  const client = useQueryClient();
  const [secret, setSecret] = useState(NO_SECRET);
  const submit = async () => {
    await call({ method: 'PUT', path: `${path}/${enc(row.id)}`, body: { secret: secretText(row.provider_slug, secret) } }).catch((e) => { throw reason(e); });
    setSecret(NO_SECRET);
    onReplaced();
    toast.ok(`Key of ${name} replaced`);
    await settled(client.invalidateQueries({ queryKey: listKey }));
  };
  return (
    <SaveDialog title={`Replace the key of ${name}`} action="Replace key" onSave={submit} onClose={onClose}>
      <p className="muted">New requests use the new key at once. Cloudflare does not keep the old one ({row.secret_preview}). Test the new one afterwards, and only then delete the old one at the provider.</p>
      <SecretFields provider={row.provider_slug} value={secret} onChange={setSecret} />
    </SaveDialog>
  );
}

function Details({ row: k, name, onClose }: { row: ProviderKey; name: string; onClose: () => void }) {
  const header = `cf-aig-byok-alias: ${k.alias}`, role = k.aws_role, trust = role && trustPolicy(role);
  return (
    <Dialog title={`${name}: ${labelOf(k)}`} wide={!!role} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <dl className="kv-list">
        <dt>{role ? 'Role' : 'Key'}</dt><dd>{role ? <span className="mono break">{role.role_arn}</span> : <span className="mono">{k.secret_preview}</span>}</dd>
        {role && <><dt>Region</dt><dd>{role.sts_region}</dd></>}
        <dt>Last used</dt><dd>{lastUsed(k.last_used_at)}</dd>
        <dt>Changed</dt><dd>{k.modified_at ? dateTime(k.modified_at) : dash}</dd>
        <dt>Request limit</dt><dd>{k.rate_limit ? `${num(k.rate_limit)} per ${lasting(k.rate_limit_period ?? 60)}` : 'None'}</dd>
      </dl>
      {k.alias === STANDARD ? <p><KeyRound size={14} className="gw-inline" /> Used for every request to {name} that brings no key of its own. Leave the key out in your app. Whatever stands in its place, even “none”, is sent to the provider and refused.</p> : (
        <div className="field"><span>Apps ask for this key with the header</span><div className="row inset"><span className="mono break grow">{header}</span><CopyButton text={header} label="Copy the header" /></div><span className="hint">It works at the address of this provider, not at the one for all models.</span></div>
      )}
      {trust && <div className="stack tight"><p>AWS must trust Cloudflare. Add <span className="mono break">{role!.oidc_issuer}</span> as an identity provider with the audience <span className="mono break">{role!.oidc_audience}</span>, then give the role this trust policy.</p><div className="ai-code"><header><span>Trust policy</span><CopyButton text={trust} label="Copy the trust policy" /></header><pre>{trust}</pre></div></div>}
    </Dialog>
  );
}
