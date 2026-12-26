import { Info, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { ago, dateTime } from '../lib/format';
import { ask, Async, Button, Card, Empty, Field, IconButton } from '../ui/kit';
import { RevealDialog } from '../ui/resource';
import { EditDialog, Line, SecretButton, useSecret } from './media-parts';
import { Web } from './moving-parts';
import { STREAM } from './stream';

/** What counts for all videos: keys that sign links, and the address that Cloudflare calls. */
export const StreamSettings = () => <div className="stack"><Webhook /><SigningKeys /></div>;

interface Hook { notificationUrl?: string; notification_url?: string; modified?: string; secret?: string }
/** The secret comes with every answer, so it is taken out before anything is kept. */
async function loadHook(path: string): Promise<{ url?: string; modified?: string }> {
  try { const { notificationUrl, notification_url, modified } = (await get<Hook | null>(path)) ?? {}; return { url: notificationUrl ?? notification_url, modified }; }
  catch (e) { if (e instanceof CfError && e.status === 404) return {}; throw e; }
}

function Webhook() {
  const account = useAccount(), path = `/accounts/${account.id}/stream/webhook`, key = ['stream-webhook', account.id], [open, setOpen] = useState(false);
  const query = useApi(key, () => loadHook(path));
  const secret = useSecret(async () => (await get<Hook>(path)).secret ?? '', STREAM);
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Address removed', refresh: [key], needs: STREAM, onDone: secret.hide });
  const hook = query.data;
  return (
    <Card title="Messages about videos" actions={hook?.url && <><SecretButton of="the messages" what="signing secret" busy={secret.busy} shown={secret.value !== null} onShow={secret.show} onHide={secret.hide} /><Button onClick={() => setOpen(true)}><Pencil size={14} /> Change address</Button><IconButton label="Remove the address" danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: 'Remove this address?', body: 'Your server no longer hears when a video is ready or has failed.', action: 'Remove address' })) remove.mutate(); }}><Trash2 size={15} /></IconButton></>}>
      <Async query={query} needs={STREAM} rows={2}>
        {({ url, modified }) => !url ? <Empty title="No address yet" action={<Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Set address</Button>}>Cloudflare can call your server when a video is ready to play, and when one has failed.</Empty> : (
          <>
            <div className="md-lines"><Line label="Address" value={url} />{secret.value !== null && <Line label="Signing secret" value={secret.value} secret />}</div>
            <p className="small muted md-text">{modified && <span title={dateTime(modified)}>Changed {ago(modified)}. </span>}With the secret, your server can check that a message really comes from Cloudflare. <Web to="https://developers.cloudflare.com/stream/manage-video-library/using-webhooks/">How to do it</Web></p>
          </>
        )}
      </Async>
      {open && <HookDialog path={path} old={hook?.url ?? ''} refresh={[key]} onClose={() => { secret.hide(); setOpen(false); }} />}
    </Card>
  );
}

function HookDialog({ path, old: given, refresh, onClose }: { path: string; old: string; refresh: unknown[][]; onClose: () => void }) {
  const old = useOpened(given), [url, setUrl] = useState(old), now = url.trim();
  const save = async (notificationUrl: string) => {
    if (((await loadHook(path)).url ?? '') !== old) throw new Error('This address was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again.');
    await call({ method: 'PUT', path, body: { notificationUrl } });
  };
  return (
    <EditDialog title={old ? 'Change address' : 'Set address'} action="Save address" needs={STREAM} success="Address saved" refresh={refresh} onClose={onClose} problem={() => (/^https?:\/\/[^\s/]+/i.test(now) && URL.canParse(now) ? null : 'Enter a full address, such as https://example.com/stream.')} body={() => (now === old ? null : now)} save={save}>
      <Field label="Address of your server" hint="Cloudflare sends a POST request there for every video that is ready or has failed."><input inputMode="url" value={url} placeholder="https://example.com/stream" onChange={(e) => setUrl(e.target.value)} /></Field>
    </EditDialog>
  );
}

interface Key { id?: string; key_id?: string; created?: string }

function SigningKeys() {
  const account = useAccount(), path = `/accounts/${account.id}/stream/keys`, key = ['stream-keys', account.id], [made, setMade] = useState<{ id: string; pem: string; jwk: string } | null>(null);
  const query = useApi(key, async () => (await get<Key[]>(path)) ?? []);
  const add = useAction(async () => { const { result } = await call<{ id: string; pem: string; jwk: string }>({ method: 'POST', path }); setMade(result ?? null); }, { success: 'Key made', refresh: [key], needs: STREAM });
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Key deleted', refresh: [key], needs: STREAM });
  const button = <Button kind="primary" busy={add.isPending} onClick={() => add.mutate()}>{!add.isPending && <Plus size={15} />} Make key</Button>;
  return (
    <Card title="Signing keys" actions={!!query.data?.length && button}>
      <Async query={query} needs={STREAM} rows={3}>
        {(keys) => !keys.length ? <Empty title="No signing keys yet" action={button}>With a key, your own server can sign links for private videos. For a single link, open the video instead.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Key ID</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{keys.map((k) => { const id = k.id ?? k.key_id ?? ''; return <tr key={id}><td className="mono"><span className="row"><KeyRound size={14} /> {id}</span></td><td title={dateTime(k.created)}>{ago(k.created)}</td><td className="end"><IconButton label={`Delete the key ${id}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: 'Delete this signing key?', body: <><span className="mono">{id}</span><br />All links that were signed with it stop working at once, on every website and in every app. This cannot be taken back.</>, action: 'Delete key', typeToConfirm: 'delete' })) remove.mutate(id); }}><Trash2 size={15} /></IconButton></td></tr>; })}</tbody>
              </table>
            </div>
            <p className="small muted md-text row"><Info size={14} /><span>Cloudflare shows the secret part of a key only once, when it is made.</span></p>
          </>
        )}
      </Async>
      {made && <RevealDialog key={made.id} title="Key made" values={[['Key ID', made.id], ['Private key (PEM, in Base64)', made.pem, 'stream-signing-key.pem.txt'], ['Private key (JWK, in Base64)', made.jwk, 'stream-signing-key.jwk.txt']]} onClose={() => setMade(null)} />}
    </Card>
  );
}
