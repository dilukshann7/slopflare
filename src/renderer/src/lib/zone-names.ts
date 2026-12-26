/** How the codes in Cloudflare's figures about a domain read. Codes can be new, so an unknown one is only spaced out. */
import { country } from './format';

/** Names come as firewallCustom or managed_challenge. */
export const plain = (id: string) => id.toLowerCase().replace(/_/g, '');
export const spaced = (id: string) => { const text = id.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };

const STATUS: Record<number, string> = {
  200: 'OK', 204: 'No content', 206: 'Partial', 301: 'Moved', 302: 'Found', 304: 'Not modified', 307: 'Redirect', 308: 'Redirect', 400: 'Bad request', 401: 'Unauthorized', 402: 'Payment required',
  403: 'Forbidden', 404: 'Not found', 405: 'Method not allowed', 429: 'Rate limited', 499: 'Client left', 500: 'Server error', 502: 'Bad gateway', 503: 'Unavailable', 504: 'Gateway timeout',
  520: 'Unknown server error', 521: 'Server is down', 522: 'Connection timed out', 523: 'Server not reachable', 524: 'Server took too long', 525: 'TLS failed', 526: 'Bad certificate', 530: 'Cloudflare error',
};
export const statusName = (code: number | string) => (Number(code) ? `${code} ${STATUS[Number(code)] ?? ''}`.trim() : 'No answer');

const CONTENT: Record<string, string> = { js: 'JavaScript', html: 'HTML', css: 'CSS', json: 'JSON', xml: 'XML', png: 'PNG', jpeg: 'JPEG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', svg: 'SVG', txt: 'Text', empty: 'No content', unknown: 'Unknown' };
export const contentName = (type: string) => CONTENT[type] ?? (type || 'No content');

const SYSTEMS: Record<string, string> = { MacOSX: 'macOS', iOS: 'iOS', ChromeOS: 'ChromeOS' };
export const systemName = (id: string) => SYSTEMS[id] ?? browserName(id);
export const browserName = (id: string) => id.replace(/([a-z])([A-Z])/g, '$1 $2') || 'Unknown';
const DEVICES: Record<string, string> = { desktop: 'Computer', mobile: 'Phone', tablet: 'Tablet' };
export const deviceName = (id: string) => DEVICES[id.toLowerCase()] ?? (spaced(id) || 'Unknown');
export const placeName = (code: string) => (code ? country(code) : 'Unknown');
/** What the figures call a network: its number, and its owner beside it. */
export const networkName = (number: string | number, owner?: string) => (Number(number) ? [`AS${number}`, owner].filter(Boolean).join(' ') : 'Unknown');

/* ---------- Encryption ---------- */

/** The oldest one first. */
export const TLS = ['none', 'SSLv3', 'TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'];
export const tlsName = (id: string) => (!id || id === 'none' ? 'Not encrypted' : id === 'TLSv1' ? 'TLS 1.0' : id.replace(/^(TLS|SSL)v/, '$1 '));
/** Share of the encrypted requests that a minimum version refuses. Null if there was none. */
export function refusedBy(minimum: string, groups: { id: string; requests: number }[]): number | null {
  const least = TLS.indexOf(minimum === '1.0' ? 'TLSv1' : `TLSv${minimum}`), encrypted = groups.filter((g) => g.id && g.id !== 'none');
  const all = encrypted.reduce((n, g) => n + g.requests, 0);
  return all && least >= 0 ? (encrypted.filter((g) => TLS.indexOf(g.id) >= 0 && TLS.indexOf(g.id) < least).reduce((n, g) => n + g.requests, 0) / all) * 100 : null;
}

/* ---------- Security ---------- */

const SOURCES: Record<string, string> = {
  firewallcustom: 'Custom rules', firewallrules: 'Firewall rules', firewallmanaged: 'Managed rules', waf: 'Managed rules (old)', ratelimit: 'Rate limits', ip: 'IP access rules', iprange: 'IP access rules', asn: 'IP access rules', country: 'IP access rules',
  uablock: 'User agent rules', zonelockdown: 'Zone lockdown', securitylevel: 'Security level', bic: 'Browser integrity check', hot: 'Hotlink protection', l7ddos: 'DDoS protection', botfight: 'Bot Fight Mode', botmanagement: 'Bot management', validation: 'Request validation',
  apishield: 'API Shield', apishieldschemavalidation: 'API Shield', apishieldtokenvalidation: 'API Shield', apishieldsequencemitigation: 'API Shield', dlp: 'Data loss prevention',
};
export const sourceName = (id: string) => (id ? (SOURCES[plain(id)] ?? spaced(id)) : 'Unknown');
const ACTIONS: Record<string, string> = { block: 'Block', challenge: 'Interactive challenge', jschallenge: 'JavaScript challenge', managedchallenge: 'Managed challenge', log: 'Log', allow: 'Allow', skip: 'Skip', bypass: 'Bypass', connectionclose: 'Connection closed', forceconnectionclose: 'Connection closed' };
export const actionText = (action: string) => { const id = plain(action); return ACTIONS[id] ?? (/solved$/.test(id) ? 'Challenge passed' : /(bypassed|skipped)$/.test(id) ? 'Challenge not needed' : /failed$/.test(id) ? 'Challenge failed' : action ? spaced(action) : 'None'); };
/** For the colour of a badge. */
export const actionTone = (action: string) => { const id = plain(action); return /connectionclose$|failed$/.test(id) ? 'block' : /solved$|bypassed$|skipped$|^skip$/.test(id) ? 'allow' : id; };

/** Both ways in which Cloudflare writes the actions that stop a visitor for good, and those that make one prove something. */
export const BLOCKING = ['block', 'connection_close', 'connectionClose', 'force_connection_close', 'forceConnectionClose', 'drop'];
export const CHALLENGING = ['challenge', 'jschallenge', 'js_challenge', 'managed_challenge', 'managedChallenge'];
const STOPS = new Set([...BLOCKING, ...CHALLENGING].map(plain));

/* ---------- The cache ---------- */

export type Served = 'stopped' | 'cloudflare' | 'server';
/** The server had to be asked. That includes a copy that it only confirmed. */
const FROM_SERVER = new Set(['miss', 'expired', 'bypass', 'dynamic', 'revalidated']);
/** Who answered a request, as Cloudflare's security analytics sort them. */
export const servedBy = (action: string, cache: string): Served => (STOPS.has(plain(action)) ? 'stopped' : FROM_SERVER.has(cache) ? 'server' : 'cloudflare');

export type Cached = 'cache' | 'server' | 'made';
const HITS = new Set(['hit', 'stale', 'updating']);
/** Where the content came from. The content of a copy that was only confirmed is sent from the cache, but the server was asked for it. */
export const cachedAs = (cache: string, of: 'requests' | 'data'): Cached => (HITS.has(cache) || (of === 'data' && cache === 'revalidated') ? 'cache' : FROM_SERVER.has(cache) ? 'server' : 'made');

const CACHE: Record<string, [name: string, about: string]> = {
  hit: ['From the cache', 'Cloudflare had a copy.'],
  miss: ['Not in the cache yet', 'It can be cached, but Cloudflare had no copy at that time.'],
  dynamic: ['Not set up for the cache', 'Pages and API answers are not cached unless a cache rule says so.'],
  bypass: ['Your server forbids it', 'It could be cached, but the answer of your server says no, for example with a cookie or Cache-Control.'],
  expired: ['Copy was too old', 'Cloudflare had a copy, but had to get a new one.'],
  revalidated: ['Copy was confirmed', 'Your server said that the copy is still right.'],
  stale: ['Old copy, server not reachable', 'Your server did not answer, so Cloudflare sent the old copy.'],
  updating: ['Old copy while a new one loads', 'Cloudflare gets a new copy in the background.'],
  none: ['Made by Cloudflare', 'Redirects, blocked requests and answers of Workers never reach the cache.'],
};
export const cacheName = (id: string) => (CACHE[id || 'none'] ?? (id === 'unknown' ? CACHE.none : [spaced(id)]))[0];
export const cacheAbout = (id: string) => CACHE[id || 'none']?.[1] ?? '';
export const CACHE_OPTIONS = Object.entries(CACHE).map(([id, [name]]): [string, string] => [id, name]);
export const UNCACHED = ['miss', 'expired', 'bypass', 'dynamic'];

/* ---------- Bots and attacks ---------- */

const ATTACKS: Record<string, string> = { attack: 'Attack', likely_attack: 'Likely an attack', likely_clean: 'Likely harmless', clean: 'Harmless' };
export const attackName = (id: string) => ATTACKS[id.toLowerCase().replace(/ /g, '_')] ?? (spaced(id) || 'Not checked');
const BOTS: Record<string, string> = { automated: 'Bot', likely_automated: 'Likely a bot', likely_human: 'Likely a person', human: 'Person', verified_bot: 'Known good bot' };
export const botName = (id: string) => BOTS[id.toLowerCase().replace(/ /g, '_')] ?? (spaced(id) || 'Not checked');
const LEAKED: Record<string, string> = { clean: 'Not known as stolen', password_leaked: 'Password is known as stolen', username_and_password_leaked: 'Name and password are known as stolen', username_password_similar: 'A similar password is known as stolen', username_leaked: 'Name is known as stolen' };
export const leakedName = (id: string) => LEAKED[id.toLowerCase()] ?? spaced(id);
