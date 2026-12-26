import { ArrowUpRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { ownTokens, tokens } from '../data/tokens';
import { bridge } from '../lib/api';
import { nameFor, recognise, type ApiToken, type Owner } from '../lib/api-tokens';
import { openLogins } from '../lib/logins';
import type { Resource, Row } from '../lib/resource';
import { Async, Button, Card, Empty } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { inUse, useAppToken } from './token-data';
import { TokenForm } from './token-form';
import { SecretDialog, type Secret } from './token-secret';

const PROFILE = 'https://dash.cloudflare.com/profile/api-tokens';

function CreateToken({ owner }: { owner: Owner }) {
  const [open, setOpen] = useState(false), [secret, setSecret] = useState<Secret | null>(null);
  return (
    <>
      <Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Create token</Button>
      {open && <TokenForm owner={owner} onMade={setSecret} onClose={() => setOpen(false)} />}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </>
  );
}

/** The list with what only this app knows: which token it uses itself. */
function List({ def, owner }: { def: Resource; owner: Owner }) {
  const app = useAppToken(), rows = useResource(def).query.data?.rows ?? [];
  const names = rows.flatMap((r) => ((r as ApiToken).policies ?? []).flatMap((p) => (p.permission_groups ?? []).map((g) => g.name ?? '')));
  const warning = def.remove!.warning as string, [name, ...others] = def.columns;
  const shown: Resource = {
    ...def,
    columns: [{ ...name, note: (r: Row) => [inUse(app, r.id) === 'yes' && 'Used by Slopflare', recognise(r as ApiToken)].filter(Boolean).join(', ') || undefined }, ...others.map((c) => (c.as === 'list' ? { ...c, path: 'may', labels: Object.fromEntries(names.map((n) => [n, nameFor(n)])) } : c))],
    remove: { ...def.remove, warning: (r: Row) => { const use = inUse(app, r.id); return use === 'yes' ? `Slopflare uses this token itself. It loses its access at once, and you have to connect it with another token. ${warning}` : use === 'unknown' ? `${warning} Slopflare could not find out whether it uses this token itself.` : warning; } },
  };
  return (
    <>
      <ResourceCard def={shown} place={['tokens', def.id]} toolbar={<CreateToken owner={owner} />} />
      {rows.length > 0 && <p className="muted small">{def.about} Tokens that ended a while ago are not listed.</p>}
    </>
  );
}

export const AccountTokens = () => <List def={tokens} owner="account" />;

/** Tokens of the person. Most tokens may not look at them, which is no fault of the person. */
export function OwnTokens() {
  const app = useAppToken(), shared = app?.owner === 'account';
  const { query } = useResource(ownTokens, undefined, app !== undefined && !shared);
  const refused = shared || (!query.data && !!query.error && (query.error.denied || query.error.rejected));
  if (query.data) return <List def={ownTokens} owner="user" />;
  if (!refused) return <Async query={query} bare>{() => null}</Async>;
  return (
    <Card>
      <Empty title="Slopflare may not see your own tokens" action={<div className="row wrap"><Button onClick={() => openLogins()}>Logins</Button><Button kind="primary" onClick={() => bridge.openExternal(PROFILE)}><ArrowUpRight size={14} /> Open them in Cloudflare</Button></div>}>
        {shared ? 'It uses a token of the account now, and that belongs to nobody. ' : ''}Only a token with the permission API Tokens can. Cloudflare gives it with the template “Create additional tokens”, and advises to give such a token nothing else. So keep it as a second login in Slopflare, or look after these tokens in Cloudflare.
      </Empty>
    </Card>
  );
}
