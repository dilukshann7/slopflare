import { ExternalLink, Pencil, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { bridge, call, copy, enc, get, useAction, useApi } from '../lib/api';
import { aboutOf, addressProblem, groupOf, GROUPS, starter, titleOf, type CustomPage } from '../lib/custom-pages';
import { ago, dateTime } from '../lib/format';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton } from '../ui/kit';
import './domain.css';

const NEEDS = 'Zone Settings';
const keyOf = (zone: Zone) => ['custom-pages', zone.id], pathOf = (zone: Zone) => `/zones/${zone.id}/custom_pages`;
const toDashboard = (zone: Zone) => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/error-pages`);

/** What visitors see instead of the pages of Cloudflare. */
export function CustomPages({ zone }: { zone: Zone }) {
  const query = useApi(keyOf(zone), async () => (await get<CustomPage[] | null>(pathOf(zone))) ?? []);
  const [editing, setEditing] = useState<CustomPage | null>(null);
  const again = useAction(async (page: CustomPage) => {
    // The page could have another address by now.
    const now = (await get<CustomPage[]>(pathOf(zone))).find((p) => p.id === page.id);
    if (now?.state !== 'customized' || !now.url) throw new Error('Cloudflare shows its own page here again. The list is up to date now.');
    return call({ method: 'PUT', path: `${pathOf(zone)}/${enc(page.id)}`, body: { state: 'customized', url: now.url } });
  }, { success: 'Cloudflare copied the page again', refresh: [keyOf(zone)], needs: NEEDS });
  // Only paid plans have it. A free domain gets an explanation, no error.
  if (query.error && !query.data && !query.error.denied && !query.error.rejected && /^Free/.test(zone.plan.name)) {
    return (
      <Card title="Block and error pages">
        <Empty title="Part of the Pro plan and higher" action={<Button onClick={() => toDashboard(zone)}><ExternalLink size={14} /> Open the dashboard</Button>}>With it, visitors see pages of yours instead of those of Cloudflare when something fails or a rule stops them. Cloudflare answered: {query.error.message}</Empty>
      </Card>
    );
  }
  return (
    <Async query={query} rows={8} needs="Zone Settings Read">
      {(pages) => !pages.length ? <Card title="Block and error pages"><Empty title="No pages to choose from">Cloudflare offers none for the plan of this domain.</Empty></Card> : (
        <div className="stack">
          <p className="ai-quiet">Visitors see a page of Cloudflare here, unless you choose one of yours. Cloudflare copies your page when you save, so it also works while your server is down. For a page that depends on the address, use the rules under “Error pages”.</p>
          {GROUPS.map(([id, title]) => [title, pages.filter((p) => groupOf(p) === id)] as const).filter(([, list]) => list.length).map(([title, list]) => (
            <Card key={title} title={title}>
              {list.map((p) => {
                const own = p.state === 'customized', name = titleOf(p);
                return (
                  <div className="setting" key={p.id}>
                    <div className="grow">
                      <h3>{name}{own && <Badge status="on" label="Yours" />}</h3>
                      <p>{aboutOf(p)}</p>
                      {own && p.url && <p className="break">{p.url.startsWith('https:') ? <button type="button" className="link" title="Open the page that was copied" onClick={() => bridge.openExternal(p.url!)}>{p.url}</button> : p.url}{p.modified_on && <span title={dateTime(p.modified_on)}>, copied {ago(p.modified_on)}</span>}</p>}
                    </div>
                    {own && <IconButton label={`Copy the page for “${name}” again`} title="Copy the page again, after you changed it" disabled={again.isPending} onClick={() => again.mutate(p)}><RefreshCw size={15} className={again.isPending && again.variables?.id === p.id ? 'spin' : ''} /></IconButton>}
                    <Button aria-label={`${own ? 'Change' : 'Use my own page for'} ${name}`} onClick={() => setEditing(p)}>{own ? <><Pencil size={14} /> Change</> : 'Use my own'}</Button>
                  </div>
                );
              })}
            </Card>
          ))}
          {editing && <PageDialog zone={zone} page={editing} onClose={() => setEditing(null)} />}
        </div>
      )}
    </Async>
  );
}

function PageDialog({ zone, page, onClose }: { zone: Zone; page: CustomPage; onClose: () => void }) {
  const own = page.state === 'customized', tokens = page.required_tokens ?? [];
  const [url, setUrl] = useState(own ? page.url ?? '' : ''), [problem, setProblem] = useState(''), [tries, setTries] = useState(0);
  const options = { refresh: [keyOf(zone)], onDone: onClose, needs: NEEDS, inline: true }, path = `${pathOf(zone)}/${enc(page.id)}`;
  const save = useAction(() => call({ method: 'PUT', path, body: { state: 'customized', url: url.trim() } }), { ...options, success: 'Visitors see your page now' });
  const reset = useAction(() => call({ method: 'PUT', path, body: { state: 'default', url: '' } }), { ...options, success: 'Visitors see the page of Cloudflare again' });
  const busy = save.isPending || reset.isPending;
  const submit = () => {
    const wrong = addressProblem(url) ?? '';
    setProblem(wrong);
    setTries(tries + 1);
    if (!wrong) save.mutate();
  };
  return (
    <Dialog
      title={titleOf(page)} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={<>{own && <Button className="left" busy={reset.isPending} disabled={busy} onClick={async () => { if (await ask({ title: 'Use the page of Cloudflare again?', body: `Visitors no longer see your page. Its address is forgotten, but the page itself stays on your server.`, action: 'Use the page of Cloudflare' })) reset.mutate(); }}>Use Cloudflare’s page</Button>}<Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={busy}>Save page</Button></>}
    >
      <Field label="Address of your page" hint="Everybody must be able to open it. Cloudflare copies it once, with its pictures, styles and scripts.">
        <input className="mono" value={url} placeholder={`https://${zone.name}/errors/page.html`} spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <div className="inset stack tight">
        <strong className="label">What the page needs</strong>
        {tokens.length > 0 ? (
          <>
            <p className="small">This text, where Cloudflare puts {groupOf(page) === 'challenges' ? 'the check' : 'the details of the error'}. Without it, Cloudflare refuses the page.</p>
            {tokens.map((t) => <span key={t} className="copy-pill"><span className="mono break">{t}</span><CopyButton text={t} label={`Copy ${t}`} /></span>)}
          </>
        ) : <p className="small">No special text. You can use <span className="mono">::RAY_ID::</span>, <span className="mono">::CLIENT_IP::</span> and <span className="mono">::GEO::</span> to help visitors who write to you.</p>}
        <p className="small muted">A part between &lt;head&gt; and &lt;/head&gt;, no referrer setting, and at most 1.5 MB with everything in it.</p>
        <div><Button onClick={() => copy(starter(page), 'Page copied')}>Copy an empty page to start with</Button></div>
      </div>
      <FormError error={problem || save.error || reset.error} attempt={tries + reset.submittedAt} />
    </Dialog>
  );
}
