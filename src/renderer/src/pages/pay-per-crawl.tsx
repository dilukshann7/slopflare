import { ArrowUpRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, get, useAction, useApi } from '../lib/api';
import { canPay, crawlRequest, priceText, readPrice, type Crawl } from '../lib/crawl';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, Switch } from '../ui/kit';

const NEEDS = 'Zone Settings';
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const SIGN_UP = 'https://www.cloudflare.com/paypercrawl-signup/';

interface Allowed {
  can_be_enabled?: boolean;
  enabled?: boolean;
}
interface Payout {
  stripe: { connect_status?: string; stripe_account_id?: string } | null;
  signature: string | null;
}

/** Cloudflare answers 404 until something was set up. */
const orNull = (error: unknown) => {
  if (error instanceof CfError && error.status === 404) return null;
  throw error;
};

/** AI companies pay for reading the pages of a domain. */
export function PayPerCrawl({ zone }: { zone: Zone }) {
  const account = useAccount();
  const settings = () => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/configurations`);
  const query = useApi(['crawl-allowed', zone.id], () => get<Allowed>(`/zones/${zone.id}/pay-per-crawl/can_be_enabled`));
  const closed = (reason: ReactNode) => (
    <Card title="Pay per crawl">
      <Empty title={`Pay per crawl is not open for ${zone.name}`} action={<div className="row wrap" style={{ justifyContent: 'center' }}><Button onClick={() => bridge.openExternal(SIGN_UP)}><ArrowUpRight size={14} /> Ask Cloudflare to join</Button><Button onClick={settings}><ArrowUpRight size={14} /> Open the account settings</Button></div>}>{reason}</Empty>
    </Card>
  );
  const { error } = query;
  if (!query.data && error && !error.denied && !error.rejected && error.status >= 400 && error.status < 500 && error.status !== 429) return closed(<>With it, AI companies pay for reading your pages. Cloudflare is still testing it with some customers. It answered: {error.message}</>);
  if (query.data && !query.data.can_be_enabled && !query.data.enabled) return closed('With it, AI companies pay for reading your pages. Cloudflare is still testing it with some customers. An administrator also has to make the domain visible in the account settings, under Pay Per Crawl.');
  return <Async query={query} bare needs={NEEDS}>{() => <Open zone={zone} onSettings={settings} />}</Async>;
}

function Open({ zone, onSettings }: { zone: Zone; onSettings: () => void }) {
  const account = useAccount();
  const path = `/zones/${zone.id}/pay-per-crawl/configuration`;
  const key = ['crawl', zone.id];
  const query = useApi(key, () => get<Crawl | null>(path).then((c) => c ?? null).catch(orNull));
  const money = useApi(['crawl-money', account.id], async (): Promise<Payout> => {
    const base = `/accounts/${account.id}/pay-per-crawl`;
    const [stripe, signature] = await Promise.all([get<Payout['stripe']>(`${base}/publisher/stripe`).catch(orNull), get<string | null>(`${base}/terms/signature`).catch(orNull)]);
    return { stripe: stripe ?? null, signature: signature || null };
  });
  const [dialog, setDialog] = useState<'on' | 'price' | 'terms' | null>(null);
  // An old error does not belong to a new window.
  const open = (next: 'on' | 'price') => { save.reset(); setDialog(next); };
  const refresh = [key, ['crawl-allowed', zone.id]];
  const save = useAction(async (change: Crawl) => {
    // Somebody else may have set it up since the page was opened.
    const now = await get<Crawl | null>(path).then((c) => c ?? null).catch(orNull);
    return call({ ...crawlRequest(now, change), path });
  }, { success: (change) => (change.enabled === false ? 'Pay per crawl turned off' : 'Pay per crawl saved'), refresh, needs: NEEDS, onDone: () => setDialog(null), inline: (change) => change.enabled !== false });
  const unsigned = money.data?.signature === null;
  return (
    <div className="stack">
      <Card title="Pay per crawl" actions={<Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/${zone.name}/ai`)}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>
        <Async query={query} rows={2} needs={NEEDS}>
          {(crawl) => {
            const on = crawl?.enabled === true, chosen = Object.values(crawl?.bot_overrides ?? {}), pay = chosen.filter((v) => v === 'charge').length;
            return (
              <>
                <div className="setting">
                  <div className="grow">
                    <h3>Charge AI crawlers</h3>
                    <p>Crawlers that you charge get a page only if they pay for it. robots.txt, sitemap.xml and security.txt stay free.</p>
                    {!on && unsigned && <p className="why">Somebody has to accept Cloudflare’s terms in the dashboard first.</p>}
                  </div>
                  <Switch label="Charge AI crawlers" checked={on} disabled={save.isPending || (!on && (unsigned || money.isLoading))} onChange={async (next) => {
                    if (next) return open('on');
                    if (await ask({ title: `Turn off pay per crawl for ${zone.name}?`, body: 'AI crawlers no longer pay. They can read your pages for free, unless another rule blocks them.', action: 'Turn off' })) save.mutate({ enabled: false });
                  }} />
                </div>
                <div className="setting">
                  <div className="grow">
                    <h3>Price per page</h3>
                    <p>{crawl?.price_usd_microcents ? <><b>${priceText(crawl.price_usd_microcents)}</b> for every page that a crawler gets. Errors are free.</> : 'There is no price yet.'}</p>
                  </div>
                  <Button disabled={!crawl} onClick={() => open('price')}>Change price</Button>
                </div>
                <div className="setting">
                  <div className="grow">
                    <h3>Who pays</h3>
                    <p>{chosen.length ? `You charge ${plural(pay, 'crawler')} and let ${plural(chosen.length - pay, 'crawler')} read for free. ` : ''}Choose this for every crawler in the dashboard. If you charge a search engine, people may no longer find your site there.</p>
                  </div>
                </div>
              </>
            );
          }}
        </Async>
      </Card>
      <Card title="Getting paid">
        <Async query={money} rows={2} needs={NEEDS}>
          {({ stripe }) => (
            <>
              <div className="setting">
                <div className="grow">
                  <h3>Terms</h3>
                  <p>{unsigned ? 'Nobody has accepted the terms for this account. This app never does it for you.' : 'The terms were accepted for this account.'}</p>
                </div>
                <Button onClick={() => setDialog('terms')}>Read the terms</Button>
              </div>
              <div className="setting">
                <div className="grow">
                  <h3>Payouts</h3>
                  <p>{canPay(stripe) ? 'The account has a connection to Stripe. Cloudflare pays every month.' : 'Connect the account to Stripe in the dashboard. Until then, Cloudflare only counts what crawlers owe you.'}</p>
                  {canPay(stripe) && stripe?.connect_status && <p className="why">Status at Stripe: {stripe.connect_status.replace(/_/g, ' ')}</p>}
                </div>
                <Button onClick={onSettings}><ArrowUpRight size={14} /> {canPay(stripe) ? 'Open settings' : 'Connect in Cloudflare'}</Button>
              </div>
            </>
          )}
        </Async>
      </Card>
      {(dialog === 'on' || dialog === 'price') && <PriceDialog on={dialog === 'on'} now={query.data ?? null} busy={save.isPending} error={save.error} attempt={save.submittedAt} onSave={(change) => save.mutate(change)} onClose={() => setDialog(null)} />}
      {dialog === 'terms' && <Terms onClose={() => setDialog(null)} />}
    </div>
  );
}

function PriceDialog({ on, now, busy, error, attempt, onSave, onClose }: { /** Also turns it on. */ on: boolean; now: Crawl | null; busy: boolean; error: Error | null; attempt: number; onSave: (change: Crawl) => void; onClose: () => void }) {
  const [text, setText] = useState(now?.price_usd_microcents ? priceText(now.price_usd_microcents) : '0.01');
  const [problem, setProblem] = useState<{ text: string; at: number }>();
  const submit = () => {
    try {
      const price_usd_microcents = readPrice(text);
      setProblem(undefined);
      onSave({ ...(on ? { enabled: true } : {}), price_usd_microcents });
    } catch (e) {
      setProblem({ text: (e as Error).message, at: Date.now() });
    }
  };
  return (
    <Dialog title={on ? 'Charge AI crawlers?' : 'Price per page'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{on ? 'Turn on' : 'Save'}</Button></>}>
      {on && <p className="muted">Crawlers that you charge and that do not pay get no pages from now on. AI products may then know less about your site.</p>}
      <Field label="Price per page in US dollars" hint="From 0.001. All crawlers that pay have the same price."><input inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <FormError error={problem?.text ?? error} attempt={problem?.at ?? attempt} />
    </Dialog>
  );
}

function Terms({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const query = useApi(['crawl-terms', account.id], () => get<{ body?: string }>(`/accounts/${account.id}/pay-per-crawl/terms`));
  return (
    <Dialog wide title="Terms of pay per crawl" onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <Async query={query} bare needs={NEEDS}>{(terms) => <div style={{ whiteSpace: 'pre-wrap' }} className="break">{terms?.body || 'Cloudflare sent no text. Read the terms in the dashboard.'}</div>}</Async>
    </Dialog>
  );
}
