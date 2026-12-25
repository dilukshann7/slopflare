/** Checks for tunnels, routes and gateways, and what to ask before a change that can take a network offline. */
import type { Row } from './resource.ts';
import { ascii, hostnameProblem } from './tunnel.ts';

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
export const isIPv4 = (text: string) => IPV4.test(text);
/** Only the characters and at least two colons: Cloudflare checks the rest. */
const isIPv6 = (text: string) => /^[\da-f:.]+$/i.test(text) && (text.match(/:/g)?.length ?? 0) >= 2;

export function networkProblem(text: string): string | null {
  const [address, size, rest] = text.split('/');
  const v4 = isIPv4(address), most = v4 ? 32 : 128;
  if (rest !== undefined || (!v4 && !isIPv6(address)) || !/^\d{1,3}$/.test(size ?? '') || Number(size) > most) return 'Write the network with its size, such as 203.0.113.0/24.';
  return null;
}

/** Cloudflare routes only these networks inside a tunnel. */
export function insideProblem(text: string): string | null {
  const [address, size] = text.split('/');
  const [a, b, c] = address.split('.').map(Number);
  const allowed = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254 && c >= 240 && c <= 255);
  if (!isIPv4(address) || !['30', '31'].includes(size) || !allowed) return 'The address inside the tunnel needs a private network of the size /31 or /30, such as 10.213.0.8/31.';
  return null;
}

/** Checks a hostname before it is sent, and writes it as Cloudflare does. One that did not change is not in the body. `server`: it names one computer. */
export function hostBody(body: Row, field: string, server?: boolean): Row {
  if (body[field] === undefined) return body;
  const host = ascii(String(body[field])), last = host.split('.').at(-1)!;
  const problem = server && (/^\d+$/.test(last) || host.startsWith('*')) ? 'Enter the hostname of one server, for example ns1.example.com, and not its address.' : hostnameProblem(host);
  if (problem) throw new Error(problem);
  return { ...body, [field]: host };
}

/** Says what the user emptied, because Cloudflare may leave alone what a request does not mention. */
const WHEN_EMPTY: Row = { description: '', customer_endpoint: '', mtu: 1476, ttl: 64 };
function cleared(body: Row, row?: Row): Row {
  for (const [name, value] of Object.entries(WHEN_EMPTY)) if (body[name] === undefined && row?.[name]) body[name] = value;
  return body;
}

const routerOf = (tunnel: Row): string | undefined => tunnel.customer_gre_endpoint || tunnel.customer_endpoint || undefined;

/** What a tunnel is sent with. `most` is the longest name that Cloudflare accepts for this kind. */
export const tunnelBody = (most: number) => (body: Row, { row }: { row?: Row }): Row => {
  const fail = (problem: string | null) => { if (problem) throw new Error(problem); };
  if (body.name !== row?.name && (/\s/.test(body.name) || body.name.length > most)) fail(`The name can have up to ${most} characters and no spaces.`);
  if (body.interface_address !== row?.interface_address) fail(insideProblem(body.interface_address));
  if (!body.health_check?.target) return cleared(body, row);
  // Answers can have the target of the check as an object. Requests take it as text.
  const now = body.health_check.target, saved: string = typeof now === 'object' ? (now.saved ?? '') : now;
  // Usually the router itself is checked. Its new address needs the check too, or the tunnel counts as down.
  const target = row && saved === routerOf(row) ? (routerOf(body) ?? saved) : saved;
  return cleared({ ...body, health_check: { ...body.health_check, target } }, row);
};

const PATH_OF_TRAFFIC = ['cloudflare_gre_endpoint', 'customer_gre_endpoint', 'cloudflare_endpoint', 'customer_endpoint', 'interface_address', 'interface_address6', 'mtu', 'ttl', 'replay_protection'];
const differs = (names: string[], body: Row, row: Row) => names.some((name) => JSON.stringify(body[name] ?? null) !== JSON.stringify(row[name] ?? null));

export function tunnelQuestion(body: Row, row?: Row): string | undefined {
  if (!row) return undefined;
  const parts = [
    body.psk && 'The old key stops working at once. The tunnel stays down until your router has the new key.',
    differs(PATH_OF_TRAFFIC, body, row) && 'Cloudflare uses the new values at once. If one of them is wrong, this tunnel goes down and the networks behind it are offline.',
    body.health_check?.enabled === false && row.health_check?.enabled !== false && 'Without checks, Cloudflare does not notice when this tunnel goes down, and keeps sending traffic into it.',
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

const everything = (prefix: string) => /^(0\.0\.0\.0|::)\/0$/.test(prefix);

export function routeBody(body: Row, { row }: { row?: Row }): Row {
  const problem = body.prefix !== row?.prefix ? networkProblem(body.prefix) : null;
  if (problem) throw new Error(problem);
  return cleared(body, row);
}

export function routeQuestion(body: Row, row?: Row): string | undefined {
  if (row && !differs(['prefix', 'nexthop', 'priority', 'weight', 'scope'], body, row)) return undefined;
  const what = everything(String(body.prefix)) ? 'all traffic that no other route covers' : `the traffic for ${body.prefix}`;
  const left = row && body.prefix !== row.prefix ? ` Traffic for ${row.prefix} no longer uses this route. If there is no other one, that network is offline.` : '';
  return `Cloudflare sends ${what} to ${body.nexthop} at once. If that is wrong, the networks behind it are offline.${left}`;
}

/** A place on the map takes two numbers, which Cloudflare wants as text. */
export function siteBody(body: Row): Row {
  if (!body.location) return body;
  const { lat, lon } = body.location;
  // Nothing says how Cloudflare could be told to forget a place.
  if (lat === null && lon === null) throw new Error('A saved place cannot be taken away here, only changed.');
  const fits = (value: unknown, most: number) => value !== undefined && value !== null && String(value).trim() !== '' && Math.abs(Number(value)) <= most;
  if (!fits(lat, 90) || !fits(lon, 180)) throw new Error('A place needs a latitude from -90 to 90 and a longitude from -180 to 180.');
  return { ...body, location: { ...body.location, lat: String(lat), lon: String(lon) } };
}

export type Health = 'active' | 'pending' | 'down' | 'unknown';

/** Cloudflare counts 1 for a healthy tunnel, 0.5 for one with problems and 0 for one that is down, as an average of its data centers. */
export function healthOf(state: number | undefined, checked: boolean): [status: Health, label: string] {
  if (!checked) return ['unknown', 'Not checked'];
  if (state === undefined) return ['unknown', 'No results'];
  if (state >= 0.995) return ['active', 'Healthy'];
  return state <= 0.005 ? ['down', 'Down'] : ['pending', 'Problems in some places'];
}

/** What to block in a gateway for any content: a path, or else the ID of a file. */
export function blockEntry(body: Row, { row }: { row?: Row }): Row {
  const content = String(body.content);
  if (content.startsWith('/') && !/^\/ip[fn]s\/./.test(content)) throw new Error('A path starts with /ipfs/ or /ipns/.');
  return cleared({ ...body, type: content.startsWith('/') ? 'content_path' : 'cid' }, row);
}
