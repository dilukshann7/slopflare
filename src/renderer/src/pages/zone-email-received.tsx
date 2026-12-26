import { useInfiniteQuery } from '@tanstack/react-query';
import { Inbox, Lock, MailX, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { getAll, graphql, get, useApi, type CfError } from '../lib/api';
import type { Filter } from '../lib/filters';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import { course, pointNames, pointNote, rangeOf, top, total, type RangeId } from '../lib/ranges';
import { badgeOf, CHECKS, checkName, checksOf, groupReceived, joinPages, MAIL_FIELDS, mailFields, MAIL_KNOWN, MAIL_PAGE, olderThan, outcomeName, outcomeOf, received, ruleName, type MailGroup, type Outcome, type Received, type RoutedMail } from '../lib/routed-mail';
import type { Zone } from '../lib/types';
import { change } from '../lib/worker';
import { canCompare, filterText, gather } from '../lib/zone-query';
import { BarList } from '../ui/chart';
import { Filters } from '../ui/filters';
import { Async, Badge, Button, Card, CopyButton, Dialog, Empty, IconButton } from '../ui/kit';
import { Trend, Trends } from '../ui/trend';
import { NEED, PeriodPicker, shortOf, usePeriod } from './zone-data';
import './email.css';

/** Cloudflare keeps 31 days on every plan: https://developers.cloudflare.com/email-service/observability/metrics-analytics/ */
const PERIODS: RangeId[] = ['1h', '24h', '3d', '7d', '30d'], KEPT = { enabled: true, maxDuration: 30 * 86_400, notOlderThan: 31 * 86_400, maxPageSize: 10_000 };
interface Rule { id?: string; tag?: string; matchers?: { type: string; value?: string }[] }

/** The rules by the same queries as the page that changes them. */
function useRules(zone: Zone): Rule[] {
  const path = `/zones/${zone.id}/email/routing/rules`;
  const rules = useApi(['email', zone.id, 'rules'], () => getAll<Rule>(path)).data ?? [], rest = useApi(['email', zone.id, 'catch-all'], () => get<Rule>(`${path}/catch_all`)).data;
  return rest ? [...rules, rest] : rules;
}

export function ReceivedMail({ zone }: { zone: Zone }) {
  const [chosen, setPeriod] = usePeriod(PERIODS), period = shortOf(chosen), rules = useRules(zone), compare = canCompare(KEPT, period);
  const query = useApi(['mail-received', zone.id, period, compare], async () => {
    const range = rangeOf(period), of = 'status action type: eventType last: isLastEvent';
    const found = await gather<{ groups: MailGroup[]; before: MailGroup[] }>(zone.id, 'ZoneMailReceived', {
      groups: `emailRoutingAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [${range.field}_ASC]) { count dimensions { time: ${range.field} ${of} rule: ruleMatched spam: isSpam spf dkim dmarc } }`,
      before: compare && `emailRoutingAdaptiveGroups(limit: 1000, filter: { datetime_geq: $before, datetime_lt: $since }) { count dimensions { ${of} } }`,
    }, { ...range });
    return { range, ...found };
  }, { keep: true });
  return (
    <div className="stack">
      <PeriodPicker value={chosen} offered={PERIODS} onChange={setPeriod} />
      <Async query={query} bare needs={NEED} rows={8}>
        {({ range, groups, before }) => {
          const mails = received(groups ?? []), old = received(before ?? []), sum = (list: { count: number }[]) => list.reduce((n, g) => n + g.count, 0), all = sum(mails);
          if (!all) return <Card><Empty title={`No mail in the last ${range.label}`}>A mail to an address of {zone.name} shows up here a few minutes after it arrived.</Empty></Card>;
          const bad = new Set<Outcome>(['refused', 'failed']), of = (list: MailGroup[], o: Outcome) => list.filter((g) => outcomeOf(g.dimensions) === o), lost = mails.filter((g) => bad.has(outcomeOf(g.dimensions)));
          const line = (list: MailGroup[]) => course(range, list, (g) => g.dimensions.time, (g) => g.count, 'sum'), names = pointNames(range), spam = sum(mails.filter((g) => Number(g.dimensions.spam) === 1));
          const other = sum(of(mails, 'other')) > 0, shown = [
            { name: 'Forwarded', color: 'var(--series-1)', values: line(of(mails, 'forwarded')) }, { name: 'Handled by a Worker', color: 'var(--series-2)', values: line(of(mails, 'worker')) },
            { name: other ? 'Dropped, and others' : 'Dropped', color: 'var(--rest-mark)', values: line([...of(mails, 'dropped'), ...of(mails, 'other')]) }, { name: 'Refused or not delivered', color: 'var(--bad)', values: line(lost) },
          ].filter((l) => total(l.values));
          return (
            <div className="stack">
              <Trends>
                <Trend title="Mails received" icon={Inbox} value={num(all)} delta={before && change(all, sum(old))} note={`${percent(sum(of(mails, 'forwarded')) + sum(of(mails, 'worker')), all)} reached an inbox or a Worker`} bars points={names} lines={shown} />
                <Trend title="Refused or not delivered" icon={MailX} value={num(sum(lost))} delta={before && change(sum(lost), sum(old.filter((g) => bad.has(outcomeOf(g.dimensions)))))} note={spam ? `${num(spam)} of all mails looked like spam` : 'None of the mails looked like spam'} bars points={names} lines={[{ name: 'Mails', color: 'var(--bad)', values: line(lost) }]} />
              </Trends>
              <div className="bar-lists">
                <BarList title="Rules" empty="Nothing was counted." items={top(mails, (g) => ruleName(g.dimensions.rule, rules), (g) => g.count)} />
                <Card title="Is the sender who it says?">
                  <table className="mail-checks">
                    <thead><tr><th>Check</th><th className="num">Passed</th><th className="num">Failed</th><th className="num">Not set up</th></tr></thead>
                    <tbody>{checksOf(mails).map((c) => <tr key={c.id}><td>{c.name}</td><td className="num">{percent(c.pass, all)}</td><td className="num">{percent(c.fail, all)}</td><td className="num">{percent(c.none, all)}</td></tr>)}</tbody>
                  </table>
                </Card>
              </div>
              <p className="small muted">{pointNote(range)} When there is very much mail, Cloudflare counts and lists a sample.</p>
            </div>
          );
        }}
      </Async>
      <Mails key={zone.id} zone={zone} period={period} rules={rules} />
    </div>
  );
}

/** Senders and subjects are private, so they are loaded only when somebody asks for them, and forgotten when the page is left. */
function Mails({ zone, period, rules }: { zone: Zone; period: RangeId; rules: Rule[] }) {
  const [wanted, setWanted] = useState(false), [filters, setFilters] = useState<Filter[]>([]), [open, setOpen] = useState<Received | null>(null);
  const query = useInfiniteQuery<RoutedMail[], CfError, Received[], unknown[], string | undefined>({
    queryKey: ['mail-log', zone.id, period, filters], enabled: wanted, gcTime: 0,
    queryFn: async ({ pageParam }) => {
      const range = rangeOf(period), { text, variables, types } = filterText(MAIL_KNOWN, filters);
      const data = await graphql<{ viewer: { zones: { mails: RoutedMail[] }[] } }>(
        `query ZoneMailLog($zone: string!, $since: Time!, $until: Time!${Object.entries(types).map(([name, type]) => `, $${name}: ${type}`).join('')}) {
          viewer { zones(filter: { zoneTag: $zone }) {
            mails: emailRoutingAdaptive(limit: ${MAIL_PAGE}, orderBy: [datetime_DESC], filter: { datetime_geq: $since, datetime_leq: $until${text} }) { ${MAIL_FIELDS.join(' ')} }
          } }
        }`,
        { zone: zone.id, since: range.since, until: pageParam ?? range.until, ...variables },
      );
      return data.viewer.zones[0]?.mails ?? [];
    },
    initialPageParam: undefined,
    getNextPageParam: olderThan,
    select: ({ pages }) => groupReceived(joinPages(pages)),
    placeholderData: (before) => before,
  });
  if (!wanted) {
    return (
      <Card title="Single mails">
        <div className="setting">
          <div className="row grow" style={{ alignItems: 'flex-start' }}><Lock size={15} style={{ flex: 'none', marginTop: 3 }} /><p>See who wrote to whom, with subject and result, for example to find out why a mail did not arrive. The text of a mail is never there.</p></div>
          <Button onClick={() => setWanted(true)}>Show mails</Button>
        </div>
      </Card>
    );
  }
  const list = query.data ?? [];
  return (
    <>
      <Filters fields={mailFields()} value={filters} onChange={setFilters} />
      <Card title={<><h2>Single mails</h2>{list.length > 0 && <span className="count">{num(list.length)}{query.hasNextPage && '+'}</span>}</>} actions={<IconButton label="Load the newest mails" onClick={() => query.refetch()}><RefreshCw size={15} className={query.isFetching && !query.isFetchingNextPage ? 'spin' : ''} /></IconButton>}>
        <Async query={query} rows={6} needs={NEED}>
          {() => !list.length ? <Empty title={filters.length ? 'No mail matches' : 'No mail in this period'}>{filters.length ? 'Remove a filter, or choose a longer period. If a mail is not here at all, it never reached Cloudflare: ask the sender for the error that came back.' : 'Choose a longer period.'}</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>From</th><th>To</th><th>Subject</th><th>Result</th><th>Received</th></tr></thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.key}>
                        <td><div className="cell" title={r.mail.from}><button type="button" className="link" onClick={() => setOpen(r)}>{r.mail.from || 'Unknown sender'}</button></div></td>
                        <td><div className="cell" title={r.mail.to}>{r.mail.to}</div></td>
                        <td><div className="cell" title={r.mail.subject}>{r.mail.subject || <span className="faint">No subject</span>}</div></td>
                        <td><Badge status={badgeOf(outcomeOf(r.mail))} label={outcomeName(r.mail)} /></td>
                        <td className="muted em-when" title={dateTime(r.mail.datetime)}>{ago(r.mail.datetime)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {query.hasNextPage && <div className="table-foot"><span>The newest {num(list.length)} mails</span><Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load older ones</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {open && <MailDialog item={open} rules={rules} onClose={() => setOpen(null)} />}
    </>
  );
}

function MailDialog({ item: { mail: m, tries }, rules, onClose }: { item: Received; rules: Rule[]; onClose: () => void }) {
  const o = outcomeOf(m);
  return (
    <Dialog wide title={m.subject || 'Mail without a subject'} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      {(o === 'refused' || o === 'failed') && <p className="break">{m.errorDetail || (o === 'refused' ? 'Cloudflare refused this mail. The usual reason is that the checks below failed.' : 'Cloudflare could not hand this mail over, and gives no reason.')}</p>}
      <dl className="kv-list">
        <dt>Result</dt><dd><Badge status={badgeOf(o)} label={outcomeName(m)} /></dd>
        <dt>From</dt><dd>{m.from || dash}</dd>
        <dt>To</dt><dd>{m.to || dash}</dd>
        <dt>Received</dt><dd>{dateTime(m.datetime)}</dd>
        <dt>Rule</dt><dd>{ruleName(m.ruleMatched, rules)}</dd>
        {CHECKS.map((id) => <div key={id} style={{ display: 'contents' }}><dt>{id.toUpperCase()}</dt><dd>{checkName(m[id])}</dd></div>)}
        <dt>Spam</dt><dd>{Number(m.isSpam) ? 'Yes' : 'No'}{m.spamThreshold > 0 && `, ${num(m.spamScore)} points. It counts as spam from ${num(m.spamThreshold)}`}</dd>
        {!!Number(m.isNdr) && <><dt>Kind</dt><dd>A message that another mail could not be delivered</dd></>}
        {o !== 'refused' && o !== 'failed' && m.errorDetail && <><dt>Note</dt><dd>{m.errorDetail}</dd></>}
        {m.messageId && <><dt>Message ID</dt><dd className="row"><span className="mono break">{m.messageId}</span><CopyButton text={m.messageId} label="Copy message ID" /></dd></>}
      </dl>
      {tries.length > 1 && (
        <div className="inset flush"><table className="plain"><thead><tr><th>Time</th><th>Result</th><th>Details</th></tr></thead><tbody>{tries.map((t, i) => <tr key={i}><td className="em-time">{dateTime(t.datetime)}</td><td>{outcomeName(t)}</td><td className="break">{t.errorDetail || <span className="faint">{dash}</span>}</td></tr>)}</tbody></table></div>
      )}
    </Dialog>
  );
}
