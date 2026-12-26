import { ArrowUpRight } from 'lucide-react';
import { SECTIONS } from '../data/resources';
import { bridge } from '../lib/api';
import { componentText, dayText, every, goesOn, money, planName, type Component, type Subscription } from '../lib/billing';
import { dash } from '../lib/format';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { Async, Badge, Button, Card, Empty, Page } from '../ui/kit';
import { useResource } from '../ui/resource';
import { BILLING, useBillingPage } from './billing-parts';
import { Setting } from './media-parts';
import type { ItemProps } from './registry';

const LIST = SECTIONS.billing.find((r) => r.id === 'subscriptions')!;
const STATE: Record<string, string> = { AwaitingPayment: 'Awaiting payment' };
const nameOf = (c: Component) => c.display_name || c.name?.replace(/_/g, ' ') || 'Without a name';

/** One subscription: what it costs, until when, and what is in it. */
export function SubscriptionPage({ id }: ItemProps) {
  const { query } = useResource(LIST), open = useBillingPage();
  const s = query.data?.rows.find((r) => r.id === id) as Subscription | undefined, name = s ? planName(s) : undefined, zone = s?.zone?.name;
  return (
    <Page title={name} back={{ label: 'Subscriptions', onClick: () => go('billing', LIST.id) }} sub={s && <span className="row">{s.state && <Badge status={s.state} label={STATE[s.state]} />} <span className="truncate">{zone ? `For ${zone}` : 'For the whole account'}</span></span>}
      actions={s && <Button onClick={open}><ArrowUpRight size={14} /> Change in Cloudflare</Button>}>
      <Async query={query} bare needs={BILLING}>
        {() => !s ? <Card><Empty title="This subscription is not in the list any more">It may have ended since the list was loaded.</Empty></Card> : <Body s={s} zone={zone} open={open} />}
      </Async>
    </Page>
  );
}

function Body({ s, zone, open }: { s: Subscription; zone?: string | null; open: () => void }) {
  const on = goesOn(s), parts = s.component_values ?? [], priced = parts.some((c) => c.price), end = dayText(s.current_period_end), trial = s.state === 'Trial';
  return (
    <div className="stack">
      <div className="tiles bl-tiles">
        <Tile label="Price" value={<>{money(s.price, s.currency)} <small>{every(s.frequency)}</small></>} note="Without taxes" />
        <Tile label={!on ? 'Ends' : trial ? 'Trial ends' : 'Renews'} value={end} note={s.current_period_start ? `This period started on ${dayText(s.current_period_start)}` : undefined} />
      </div>
      <Card title="What is in it">
        {!parts.length ? <Empty title="Cloudflare lists no parts for this plan">Everything that belongs to the plan is included in its price.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Part</th><th>Set to</th>{priced && <th className="num">Price for one</th>}</tr></thead>
              <tbody>{parts.map((c, i) => <tr key={c.name ?? i}><td>{nameOf(c)}</td><td>{componentText(c)}</td>{priced && <td className="num">{c.price ? money(c.price, s.currency) : <span className="faint">{dash}</span>}</td>}</tr>)}</tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Changes">
        {on ? (
          <Setting title="Cancel this subscription" action={<Button onClick={open}><ArrowUpRight size={14} /> Cancel in Cloudflare</Button>}>
            {`${planName(s)}${zone ? ` for ${zone}` : ''} would work until ${end}, and stop then${parts.length ? `, with everything that is listed above` : ''}. Money that was paid is not given back. Cancel at least a day before that date.`}
          </Setting>
        ) : (
          <Setting title="This subscription does not renew" action={<Button onClick={open}><ArrowUpRight size={14} /> Open in Cloudflare</Button>}>{s.state === 'Cancelled' ? `It was cancelled${s.current_period_end ? ` and ends on ${end}` : ''}. If that was a mistake, buy it again in Cloudflare.` : 'It is over. If you still need it, buy it again in Cloudflare.'}</Setting>
        )}
        <Setting title="Plans and prices" action={<Button onClick={() => bridge.openExternal('https://www.cloudflare.com/plans/')}><ArrowUpRight size={14} /> Compare plans</Button>}>Buying and changing plans is done in Cloudflare.</Setting>
      </Card>
    </div>
  );
}
