/** Private networks: which tunnel or Mesh node leads to an address or a name. */
import { block, tidy } from './cidr';
import type { Resource, Row } from './resource';
import { ascii, hostnameProblem } from './tunnel';

export interface NetworkRoute { id?: string; network?: string; tunnel_id?: string; tunnel_name?: string; tun_type?: string; virtual_network_id?: string; virtual_network_name?: string; comment?: string }
export interface HostRoute { id?: string; hostname?: string; match_type?: string; tunnel_id?: string; tunnel_name?: string; tun_type?: string }

/** What somebody looks for: one address, or a name. A pasted web address counts with its host alone. */
export function lookFor(text: string): { ip: string } | { host: string } | { problem: string } {
  const typed = text.trim();
  if (!typed) return { problem: 'Enter an address or a name.' };
  const host = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) && URL.canParse(typed) ? new URL(typed).hostname.replace(/^\[|\]$/g, '') : typed.replace(/\/$/, '');
  if (block(host)) return host.includes('/') ? { problem: 'Enter a single address, not a range.' } : { ip: host };
  const name = ascii(host.replace(/:\d+$/, ''));
  if (block(name)) return { ip: name };
  return hostnameProblem(name) || name.includes('*') || /^[\d.]+$/.test(name) ? { problem: 'Enter an IP address such as 10.0.0.5, or a full name such as wiki.internal.example.com.' } : { host: name };
}

/** What is wrong with a network, and how to write it. Cloudflare takes only ranges that begin where their size says. */
export function networkProblem(text: string): string | null {
  const typed = text.trim(), found = block(typed);
  if (!found) return 'Enter a network such as 10.0.0.0/16, or one address such as 10.0.0.5/32.';
  if (!typed.includes('/')) return `Add the size of the network. For this address alone, enter ${typed}/${found.v6 ? 128 : 32}.`;
  if (found.bits === 0) return 'This is the whole internet. Enter the network behind this tunnel.';
  // Zeros and capital letters may be written in more than one way.
  const right = block(typed.split('/')[0])!.start === found.start;
  return right ? null : `This range begins at another address. Enter ${tidy(typed)}.`;
}

/** Lists of the networks page for one tunnel or Mesh node, without what is the same in every row. */
export function routesOf(def: Resource, tunnel: string, words: Partial<Resource> & { add: string }): Resource {
  const { add, ...rest } = words, names = def.id === 'hostname-routes';
  const checked = (body: Row) => {
    const problem = names ? (body.hostname === undefined ? null : hostnameProblem(ascii(String(body.hostname)))) : body.network === undefined ? null : networkProblem(String(body.network));
    if (problem) throw new Error(problem);
    return body;
  };
  return {
    ...def, ...rest,
    query: { ...def.query, tunnel_id: tunnel },
    columns: def.columns.filter((c) => c.label !== 'Tunnel'),
    fields: def.fields!.filter((f) => f.path !== 'tunnel_id'),
    create: { ...def.create, label: add, fixed: { tunnel_id: tunnel }, prepare: checked },
    edit: { ...def.edit!, prepare: checked },
  };
}

/** Where the page of a tunnel is. Other kinds, such as GRE, have none here. */
export const placeOf = (r: { tun_type?: string; tunnel_id?: string }): string[] | undefined => (!r.tunnel_id ? undefined : r.tun_type === 'warp_connector' ? ['mesh', r.tunnel_id, 'networks'] : !r.tun_type || r.tun_type === 'cfd_tunnel' ? ['tunnels', r.tunnel_id, 'networks'] : undefined);
