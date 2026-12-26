import { Earth, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { add, answered, change, commonError, modern, ranking, type Day, type Group } from '../lib/home';
import { bytes, num, percent } from '../lib/format';
import { pct, share } from '../lib/ranges';
import { browserName, contentName, placeName, statusName, tlsName } from '../lib/zone-names';
import { Button, Dialog } from '../ui/kit';
import { Bars, Change, Frame, Headline, type Traffic } from './home-cards';

/** Below the main figures: where the traffic comes from, what goes wrong, and how it is delivered. */
export function MoreCards(traffic: Traffic) {
  const { days, before } = traffic, sum = add(days), old = before && add(before);
  return (
    <>
      <PlacesCard sum={sum} />
      <ErrorsCard {...traffic} sum={sum} old={old} />
      <DeliveryCard sum={sum} old={old} title={`Compared with the ${traffic.dates.hourly ? '24 hours' : `${days.length} days`} before`} />
    </>
  );
}

/* ---------- What the requests belong to ---------- */

const KINDS: [id: Group, label: string, noun: string, name: (id: string) => string][] = [
  ['countries', 'Countries', 'countries', placeName], ['statuses', 'Status codes', 'status codes', statusName], ['contents', 'Content types', 'content types', contentName],
  ['browsers', 'Browsers', 'browsers', browserName], ['http', 'HTTP versions', 'HTTP versions', (id) => id || 'Unknown'], ['tls', 'Encryption', 'kinds of encryption', tlsName],
];
const FIRST = 6;

function PlacesCard({ sum }: { sum: Day }) {
  const [kind, setKind] = useState<Group>('countries'), [open, setOpen] = useState(false);
  const [, label, noun, name] = KINDS.find(([id]) => id === kind)!, { list, total } = ranking(sum.by[kind], name), unit = kind === 'browsers' ? 'page views' : 'requests';
  return (
    <Frame icon={Earth} name="Requests by" end={<select className="home-kind" aria-label="Requests by" value={kind} onChange={(e) => setKind(e.target.value as Group)}>{KINDS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>}>
      {!list.length ? <p className="home-none">Cloudflare counted nothing for this.</p> : (
        <>
          <ol className="home-top">
            {list.slice(0, FIRST).map((i) => <li key={i.label} title={`${num(i.value)} ${unit}`}><span className="truncate">{i.label}</span><span className="track"><i style={{ width: `${(i.value / list[0].value) * 100}%` }} /></span><b>{percent(i.value, total)}</b></li>)}
          </ol>
          <p className="home-foot">{list.length > FIRST ? <><b>{num(list.length)}</b> {noun} in all. <button type="button" className="link go" onClick={() => setOpen(true)}>Show all</button></> : `Share of all ${unit}`}</p>
        </>
      )}
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)} footer={<Button kind="primary" onClick={() => setOpen(false)}>Close</Button>}>
          <div className="table-wrap home-all"><table><thead><tr><th>{label}</th><th className="num">{unit === 'requests' ? 'Requests' : 'Page views'}</th><th className="num">Share</th></tr></thead><tbody>{list.map((i) => <tr key={i.label}><td>{i.label}</td><td className="num">{num(i.value)}</td><td className="num">{percent(i.value, total)}</td></tr>)}</tbody></table></div>
        </Dialog>
      )}
    </Frame>
  );
}

/* ---------- Errors ---------- */

function ErrorsCard({ dates, days, today, sum, old }: Traffic & { sum: Day; old: Day | null | undefined }) {
  const broken = answered(sum, 500, 600), other = answered(sum, 400, 500), common = commonError(sum), rate = (d: Day) => share(answered(d, 500, 600), d.requests) ?? 0;
  return (
    <Frame icon={TriangleAlert} name="Server errors">
      <Bars tone="bad" dates={dates} name="Server errors" values={days.map((d) => answered(d, 500, 600))} last={answered(today, 500, 600)}>
        <Headline value={rate(sum)} before={old && rate(old)} format={pct} dates={dates} />
      </Bars>
      <dl className="home-figures">
        <div title="Answers with a status code from 500 on"><dt>Server errors</dt><dd>{num(broken)}</dd></div>
        <div title="Answers with a status code from 400 to 499, such as pages that do not exist"><dt>Not found or refused</dt><dd>{percent(other, sum.requests)}</dd></div>
        <div><dt>Most common</dt><dd>{common ? statusName(common) : 'None'}</dd></div>
      </dl>
    </Frame>
  );
}

/* ---------- Cache and encryption ---------- */

function Meter({ part, whole, before, text, tone, title }: { part: number; whole: number; before?: number | null; text: string; tone: string; title: string }) {
  const now = share(part, whole);
  return (
    <div className={`home-meter ${tone}`}>
      <div className="row"><span className="mid">{pct(now)}</span><Change percent={now === null ? null : change(now, before ?? undefined)} title={title} /></div>
      <div className="track" role="img" aria-label={`${pct(now)} ${text}`}><i style={{ width: `${now ?? 0}%` }} /></div>
      <p>{text}</p>
    </div>
  );
}

function DeliveryCard({ sum, old, title }: { sum: Day; old: Day | null | undefined; title: string }) {
  return (
    <Frame icon={ShieldCheck} name="Cache and encryption">
      <div className="home-meters">
        <Meter part={sum.cached} whole={sum.requests} before={old && share(old.cached, old.requests)} text="of the requests came from the cache" tone="green" title={title} />
        <Meter part={sum.encrypted} whole={sum.requests} before={old && share(old.encrypted, old.requests)} text="of the requests were encrypted" tone="purple" title={title} />
      </div>
      <dl className="home-figures">
        <div title="Your own server did not have to send this"><dt>Data from the cache</dt><dd>{bytes(sum.cachedBytes)}</dd></div>
        <div title="The newest encryption, and the fastest one to start"><dt>TLS 1.3</dt><dd>{percent(sum.by.tls['TLSv1.3'] ?? 0, sum.requests)}</dd></div>
        <div title="These load many files over one connection"><dt>HTTP/2 and 3</dt><dd>{percent(modern(sum), sum.requests)}</dd></div>
      </dl>
    </Frame>
  );
}
