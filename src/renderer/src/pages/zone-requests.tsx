import { List } from 'lucide-react';
import { useState } from 'react';
import { graphql, useApi } from '../lib/api';
import { dash, dateTime, num } from '../lib/format';
import { took } from '../lib/gateway';
import { rangeOf } from '../lib/ranges';
import { actionText, actionTone, cacheName, networkName, placeName, sourceName, statusName, tlsName } from '../lib/zone-names';
import { filterText, hasField, TRAFFIC } from '../lib/zone-query';
import { Async, Badge, Button, Card, CopyButton, Dialog, Empty } from '../ui/kit';
import { LookupLink } from './lookup';
import type { FigureProps } from './zone-analytics';

interface Single {
  datetime: string;
  rayName?: string;
  clientIP?: string;
  clientCountryName?: string;
  clientAsn?: string;
  clientASNDescription?: string;
  clientRequestHTTPMethodName?: string;
  clientRequestHTTPHost?: string;
  clientRequestPath?: string;
  clientRequestQuery?: string;
  clientRequestHTTPProtocol?: string;
  clientSSLProtocol?: string;
  clientRefererHost?: string;
  userAgent?: string;
  edgeResponseStatus?: number;
  originResponseStatus?: number;
  cacheStatus?: string;
  securityAction?: string;
  securitySource?: string;
  coloCode?: string;
  edgeTimeToFirstByteMs?: number;
}
const FIELDS: (keyof Single)[] = ['datetime', 'rayName', 'clientIP', 'clientCountryName', 'clientAsn', 'clientASNDescription', 'clientRequestHTTPMethodName', 'clientRequestHTTPHost', 'clientRequestPath', 'clientRequestQuery', 'clientRequestHTTPProtocol', 'clientSSLProtocol', 'clientRefererHost', 'userAgent', 'edgeResponseStatus', 'originResponseStatus', 'cacheStatus', 'securityAction', 'securitySource', 'coloCode', 'edgeTimeToFirstByteMs'];
const MOST = 100;

/** Requests one by one. They name visitors, so they are loaded only when somebody asks for them. */
export function SingleRequests({ zone, period, filters, limits }: FigureProps) {
  const [wanted, setWanted] = useState(false);
  const [open, setOpen] = useState<Single | null>(null);
  const query = useApi(['zone-single', zone.id, period, filters], async () => {
    const range = rangeOf(period), { text, variables, types } = filterText(TRAFFIC, filters);
    const data = await graphql<{ viewer: { zones: { list: Single[] }[] } }>(
      `query ZoneSingleRequests($zone: string!, $since: Time!, $until: Time!${Object.entries(types).map(([name, type]) => `, $${name}: ${type}`).join('')}) {
        viewer { zones(filter: { zoneTag: $zone }) {
          list: httpRequestsAdaptive(limit: ${MOST}, filter: { datetime_geq: $since, datetime_leq: $until, requestSource: "eyeball"${text} }, orderBy: [datetime_DESC]) { ${FIELDS.filter((f) => hasField(limits.single, f)).join(' ')} }
        } }
      }`,
      { zone: zone.id, since: range.since, until: range.until, ...variables },
    );
    return data.viewer.zones[0]?.list ?? [];
  }, { keep: true, enabled: wanted });
  if (!wanted) {
    return <section className="card extra-line"><span>Look at the latest requests one by one, with address, answer and Ray ID.</span><span className="end"><Button onClick={() => setWanted(true)}><List size={14} /> Show single requests</Button></span></section>;
  }
  return (
    <Card title={<><h2>Single requests</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>}>
      <Async query={query} needs="Analytics Read">
        {(list) => !list.length ? <Empty title="No request matches">Change the filters, or choose a longer period.</Empty> : (
          <>
            <div className="table-wrap">
              <table className="zf-single">
                <thead><tr><th>Time</th><th>Request</th><th>Answer</th><th>Visitor</th><th>Security</th></tr></thead>
                <tbody>
                  {list.map((r, i) => (
                    <tr key={`${r.rayName ?? r.datetime} ${i}`}>
                      <td><button type="button" className="link" aria-label={`Details of the request from ${dateTime(r.datetime)}`} onClick={() => setOpen(r)}>{new Date(r.datetime).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</button></td>
                      <td><div className="cell main mono" title={`${r.clientRequestHTTPHost ?? ''}${r.clientRequestPath ?? ''}`}>{r.clientRequestHTTPMethodName} {r.clientRequestPath}</div></td>
                      <td>{r.edgeResponseStatus || dash}</td>
                      <td><span className="mono">{r.clientIP}</span></td>
                      <td>{r.securityAction && r.securityAction !== 'unknown' ? <Badge status={actionTone(r.securityAction)} label={actionText(r.securityAction)} /> : <span className="faint">None</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-foot"><span>{list.length >= MOST ? `The latest ${MOST} of a sample. ` : 'A sample of the requests. '}Filters find others.</span></div>
          </>
        )}
      </Async>
      {open && (
        <Dialog wide title="Request" onClose={() => setOpen(null)} footer={<Button onClick={() => setOpen(null)}>Close</Button>}>
          <dl className="kv-list event-details">
            <dt>Time</dt><dd>{dateTime(open.datetime)}</dd>
            <dt>Request</dt><dd className="mono">{open.clientRequestHTTPMethodName} {open.clientRequestHTTPHost}{open.clientRequestPath}{open.clientRequestQuery}</dd>
            <dt>Answer</dt><dd>{statusName(open.edgeResponseStatus ?? 0)}{!!open.originResponseStatus && `. Your server said ${statusName(open.originResponseStatus)}`}</dd>
            <dt>Cache</dt><dd>{cacheName(open.cacheStatus ?? '')}</dd>
            {open.edgeTimeToFirstByteMs !== undefined && <><dt>Time until the first byte</dt><dd>{took(open.edgeTimeToFirstByteMs)}</dd></>}
            <dt>Security</dt><dd>{open.securityAction && open.securityAction !== 'unknown' ? `${actionText(open.securityAction)}, by ${sourceName(open.securitySource ?? '')}` : 'Not touched'}</dd>
            <dt>IP address</dt><dd className="row">{open.clientIP ? <><LookupLink value={open.clientIP} /><CopyButton text={open.clientIP} label="Copy IP address" /></> : dash}</dd>
            <dt>Network</dt><dd>{networkName(open.clientAsn ?? 0, open.clientASNDescription)}</dd>
            <dt>Country</dt><dd>{placeName(open.clientCountryName ?? '')}</dd>
            <dt>Connection</dt><dd>{[open.clientRequestHTTPProtocol, tlsName(open.clientSSLProtocol ?? ''), open.coloCode && `data center ${open.coloCode}`].filter(Boolean).join(', ')}</dd>
            <dt>Came from</dt><dd>{open.clientRefererHost || 'Not sent'}</dd>
            <dt>User agent</dt><dd>{open.userAgent || 'None sent'}</dd>
            {open.rayName && <><dt>Ray ID</dt><dd className="row"><span className="mono">{open.rayName}</span><CopyButton text={open.rayName} label="Copy Ray ID" /></dd></>}
          </dl>
        </Dialog>
      )}
    </Card>
  );
}
