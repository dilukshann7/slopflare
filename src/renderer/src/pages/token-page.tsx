import { KeyRound, Pencil, Power, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { addressesOf, adviceFor, grantsOf, recognise, sameToken, switchedBody, type ApiToken, type Owner } from '../lib/api-tokens';
import { ago, dash, dateTime } from '../lib/format';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Page } from '../ui/kit';
import type { ItemProps } from './registry';
import { AppWarning, defOf, inUse, useAppToken, useTokenBase, useTokenKeys } from './token-data';
import { Grants, TokenForm } from './token-form';
import { SecretDialog, useSecretOnItsWay, type Secret } from './token-secret';

export const AccountTokenPage = ({ id }: ItemProps) => <TokenPage owner="account" id={id} />;
export const OwnTokenPage = ({ id }: { id: string }) => <TokenPage owner="user" id={id} />;

const STATE: Record<string, string> = { active: 'Active', disabled: 'Off', expired: 'Ended' };

/** One API token: what it may do, from where and until when. */
function TokenPage({ owner, id }: { owner: Owner; id: string }) {
  const account = useAccount(), zones = useZones(), def = defOf(owner), needs = def.needs!, base = useTokenBase(owner), path = `${base}/${enc(id)}`, keys = useTokenKeys(owner);
  const query = useApi(['api-token', base, id], () => get<ApiToken>(path)), token = query.data;
  const use = inUse(useAppToken(), id), [editing, setEditing] = useState<ApiToken | null>(null), [secret, setSecret] = useState<Secret | null>(null);
  const names = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  /** Until the answer is there. The lists are loaded again after that. */
  const [waiting, setWaiting] = useState(false);

  const roll = useAction(async (name: string) => {
    setWaiting(true);
    const { result } = await call<string>({ method: 'PUT', path: `${path}/value`, body: {} }).finally(() => setWaiting(false));
    if (typeof result !== 'string' || !result) throw new Error('Cloudflare did not send the new secret. The old one may not work any more, so try once more.');
    // The secret goes to its window and nowhere else.
    setSecret({ name, value: result, app: use === 'yes' });
  }, {
    // With its old secret, the app would only get refusals now.
    refresh: use === 'yes' ? [] : keys, needs,
  });
  useSecretOnItsWay(waiting);
  const turn = useAction(async (on: boolean) => {
    const now = await get<ApiToken>(path);
    if (!sameToken(token!, now)) throw new Error('This token was changed elsewhere in the meantime. Look at it again, and then try once more.');
    await call({ method: 'PUT', path, body: switchedBody(now, on) });
  }, { success: (on) => (on ? 'Token is on' : 'Token is off'), refresh: keys, needs });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Token deleted', refresh: keys, needs, onDone: () => leave(['tokens', def.id, id], 'tokens', def.id) });
  const busy = roll.isPending || turn.isPending || remove.isPending;

  const typed = (name: string, else_: string) => (name.length <= 40 ? name : else_);
  const askRoll = async ({ name }: ApiToken) => {
    if (await ask({ title: `Make a new secret for ${name}?`, body: <div className="stack tight"><AppWarning use={use} what="it stops working at once. You can give it the new secret right afterwards." /><p>The old secret stops working at once. Everything that uses it is locked out until you give it the new one. What the token may do stays as it is.</p></div>, action: 'Make new secret', typeToConfirm: use === 'yes' ? typed(name, 'new secret') : undefined })) roll.mutate(name);
  };
  const askOff = async ({ name }: ApiToken) => {
    if (await ask({ title: `Turn off ${name}?`, body: <div className="stack tight"><AppWarning use={use} what="it is locked out at once, and cannot turn the token on again. Only Cloudflare’s dashboard can do that." /><p>Everything that uses this token is locked out until you turn it on again. Its secret stays the same.</p></div>, action: 'Turn off token', typeToConfirm: use === 'yes' ? typed(name, 'turn off') : undefined })) turn.mutate(false);
  };
  const askRemove = async ({ name }: ApiToken) => {
    if (await ask({ title: `Delete the token ${name}?`, body: <div className="stack tight"><AppWarning use={use} what="it loses its access at once, and you have to connect it with another token." /><p>Everything that uses this token is locked out at once. This cannot be undone.</p></div>, action: 'Delete token', typeToConfirm: typed(name, 'delete') })) remove.mutate();
  };

  const ended = token?.status === 'expired', on = token?.status === 'active', mark = token && recognise(token);
  return (
    <Page title={token?.name} back={{ label: def.title, onClick: () => go('tokens', def.id) }}
      sub={token && <span className="row"><Badge status={token.status ?? 'unknown'} label={STATE[token.status ?? '']} /> <span className="truncate">{[use === 'yes' && 'Used by Slopflare', token.last_used_on ? `Last used ${ago(token.last_used_on)}` : 'Never used'].filter(Boolean).join(' · ')}</span></span>}
      actions={token && <>
        <Button disabled={busy} onClick={() => setEditing(token)}><Pencil size={14} /> Edit</Button>
        {!ended && <Button busy={roll.isPending} disabled={busy} onClick={() => askRoll(token)}>{!roll.isPending && <KeyRound size={14} />} New secret</Button>}
        {!ended && <Button busy={turn.isPending} disabled={busy} onClick={() => (on ? askOff(token) : turn.mutate(true))}>{!turn.isPending && <Power size={14} />} {on ? 'Turn off' : 'Turn on'}</Button>}
        <Button busy={remove.isPending} disabled={busy} onClick={() => askRemove(token)}>{!remove.isPending && <Trash2 size={14} />} Delete</Button>
      </>}>
      <Async query={query} bare needs={needs}>
        {(t) => {
          const { in: allowed = [], not_in: blocked = [] } = addressesOf(t), advice = adviceFor(t);
          return (
            <div className="stack">
              <AppWarning use={use === 'yes' ? 'yes' : 'no'} what="It loses access to whatever you take away here, and stops working if you delete the token or make a new secret." />
              {advice && use !== 'yes' && <div className="note-box"><KeyRound size={16} /><div>{advice}</div></div>}
              <Card title="What it may do">
                {t.policies?.length ? <div className="tk-pad"><Grants grants={grantsOf(t.policies, owner, account.id, (z) => names.get(z))} /></div> : <Empty title="Nothing">Cloudflare lists no permission for this token.</Empty>}
              </Card>
              <div className="tk-half">
                <Card title="Limits" pad>
                  <dl className="kv-list">
                    {t.not_before && <><dt>Starts</dt><dd>{dateTime(t.not_before)}</dd></>}
                    <dt>{ended ? 'Ended' : 'Ends'}</dt><dd>{t.expires_on ? `${dateTime(t.expires_on)}${ended ? '' : `, ${ago(t.expires_on)}`}` : 'Never'}</dd>
                    <dt>Works from</dt><dd>{allowed.length ? allowed.map((a) => <div key={a} className="mono">{a}</div>) : 'Every IP address'}</dd>
                    {blocked.length > 0 && <><dt>But not from</dt><dd>{blocked.map((a) => <div key={a} className="mono">{a}</div>)}</dd></>}
                  </dl>
                </Card>
                <Card title="About this token" pad>
                  <dl className="kv-list">
                    <dt>Secret</dt><dd>{mark ? <span className="mono">{mark}</span> : 'Made before Cloudflare showed its last characters'}</dd>
                    <dt>ID</dt><dd><span className="row tk-id"><span className="mono break">{t.id}</span><CopyButton text={t.id} label="Copy ID" /></span></dd>
                    <dt>Created</dt><dd>{dateTime(t.issued_on)}{t.creator_email_at_creation && ` by ${t.creator_email_at_creation}`}{t.provisioner_type && ', by another service'}</dd>
                    <dt>Changed</dt><dd>{t.modified_on ? dateTime(t.modified_on) : dash}</dd>
                    <dt>Last used</dt><dd>{t.last_used_on ? dateTime(t.last_used_on) : 'Never'}</dd>
                  </dl>
                </Card>
              </div>
            </div>
          );
        }}
      </Async>
      {editing && <TokenForm owner={owner} token={editing} onClose={() => setEditing(null)} />}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </Page>
  );
}
