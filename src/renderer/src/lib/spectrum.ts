/** Figures of Spectrum, from an endpoint that answers in columns. */
import type { Row } from './resource';

export interface Columns { data?: { dimensions?: string[]; metrics?: number[] | number[][] }[]; time_intervals?: [string, string][] }
export interface AppTotals { connections: number; failed: number; sent: number; received: number }
/** The order in which the metrics are asked for. */
export const METRICS = ['count', 'bytesIngress', 'bytesEgress'];

/** By app. An event of every kind has the data that went through since the last one, and a connection starts with "connect". */
export function appTotals({ data = [] }: Columns): Map<string, AppTotals> {
  const out = new Map<string, AppTotals>();
  for (const { dimensions = [], metrics = [] } of data) {
    const [app, event] = dimensions, [count = 0, received = 0, sent = 0] = metrics as number[], now = out.get(app) ?? { connections: 0, failed: 0, sent: 0, received: 0 };
    out.set(app, { connections: now.connections + (event === 'connect' ? count : 0), failed: now.failed + (event === 'originError' || event === 'clientFiltered' ? count : 0), sent: now.sent + sent, received: now.received + received });
  }
  return out;
}

/** Puts right what belongs together: a server is either an address or a hostname, and only TCP can be encrypted. */
export function spectrumBody(body: Row): Row {
  const next = { ...body };
  if (next.origin_direct?.length && next.origin_dns) { delete next.origin_dns; delete next.origin_port; }
  // Cloudflare writes a port as a number, and a range as text.
  if (typeof next.origin_port === 'string' && /^\d+$/.test(next.origin_port)) next.origin_port = Number(next.origin_port);
  return next;
}
/** What a change does to people who are connected. */
export function spectrumEffect(body: Row, row?: Row): string | undefined {
  if (!row) return undefined;
  const changed = (k: string) => JSON.stringify(body[k]) !== JSON.stringify(row[k]);
  const text = [changed('dns') && `The service moves from ${row.dns?.name} to ${body.dns?.name}. The old name stops working.`, changed('protocol') && `Clients that connect to ${row.protocol} can no longer connect. They have to use ${body.protocol}.`, (changed('origin_direct') || changed('origin_dns') || changed('origin_port')) && 'New connections go to the new server at once.', changed('tls') && 'Clients and servers that do not expect this kind of encryption can no longer connect.', changed('proxy_protocol') && 'Your server has to understand the new header in front of each connection, or it refuses them.'].filter(Boolean).join(' ');
  return text || undefined;
}
