import { randomUUID } from 'node:crypto';
import type { TailEvent, TailMessage, TailTarget, TunnelLine, TunnelWatch } from '../shared/types';
import type { CloudflareClient } from './client';

interface Tail {
  socket: WebSocket;
  /** What has to be deleted at Cloudflare in the end. The log of a tunnel has nothing of that kind. */
  path?: string;
  timer?: ReturnType<typeof setTimeout>;
}

type Started = { id?: string; expiresAt?: string; error?: string; status?: number };

/** Where Cloudflare starts and ends the log sessions of a Worker or of a Pages deployment. */
const sessionsOf = (accountId: string, target: Exclude<TailTarget, TunnelWatch>) =>
  `/accounts/${encodeURIComponent(accountId)}/${typeof target === 'string' ? `workers/scripts/${encodeURIComponent(target)}` : `pages/projects/${encodeURIComponent(target.project)}/deployments/${encodeURIComponent(target.deployment)}`}/tails`;

/** The only server that hands out the log of a tunnel. cloudflared itself uses the same one. */
export const MANAGEMENT = 'wss://management.argotunnel.com';
/** Cloudflare holds such a session open for one hour. */
const LONGEST = 3_600_000;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const LEVELS = ['debug', 'info', 'warn', 'error'], EVENTS = ['cloudflared', 'http', 'tcp', 'udp'];

/** Why cloudflared ended a log, by the codes in its source. What the other side writes itself is not repeated. */
const ENDS: Record<number, string> = {
  1000: '',
  4002: 'Somebody else is reading the log of this computer. cloudflared shows it to one person at a time.',
  4003: 'cloudflared ended the session, because nothing happened for a while.',
};

/** Live logs of running Workers and Pages Functions, for which Cloudflare hands out a WebSocket address per session, and of tunnels. */
export class Tails {
  private readonly open = new Map<string, Tail>();
  private over = false;

  constructor(
    private readonly client: CloudflareClient,
    /** Only tests talk to a server without encryption. */
    private readonly secure: boolean,
    private readonly send: (message: TailMessage) => void,
    /** Only tests have another one. */
    private readonly management = MANAGEMENT,
  ) {}

  async start(accountId: string, target: TailTarget): Promise<Started> {
    if (typeof target === 'object' && 'tunnel' in target) return this.watchTunnel(accountId, target);
    const path = sessionsOf(accountId, target);
    const res = await this.client.request<{ id: string; url?: string; expires_at?: string }>({ method: 'POST', path, body: { filters: [] } });
    if (!res.ok || !res.result) return { error: res.errors[0]?.message ?? 'Cloudflare did not start a log session.', status: res.status };
    const { id: tailId, url, expires_at: expiresAt } = res.result;
    const session = `${path}/${encodeURIComponent(tailId)}`;
    if (this.over) {
      await this.client.request({ method: 'DELETE', path: session });
      return { error: 'This login is not in use any more.' };
    }
    if (!url || (this.secure && !(URL.canParse(url) && new URL(url).protocol === 'wss:'))) {
      // Only a few people can watch at a time, so the place is given back.
      await this.client.request({ method: 'DELETE', path: session });
      return { error: url === undefined ? 'Cloudflare returned no address for the log stream.' : 'Cloudflare returned an address that is not encrypted.' };
    }

    const id = randomUUID();
    const socket = new WebSocket(url, 'trace-v1');
    socket.binaryType = 'arraybuffer';
    this.open.set(id, { socket, path: session });
    let failure: string | undefined;
    socket.onopen = () => {
      socket.send(JSON.stringify({ debug: false }));
      this.send({ id, kind: 'open' });
    };
    socket.onmessage = ({ data }) => {
      try {
        const text = typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8');
        this.send({ id, kind: 'event', event: JSON.parse(text) as TailEvent });
      } catch {
        // Not an event.
      }
    };
    socket.onerror = () => (failure = 'The connection to the log stream failed.');
    socket.onclose = () => {
      // When the app closed it, the entry is already gone.
      if (this.open.has(id)) void this.stop(id);
      this.send({ id, kind: 'closed', error: failure });
    };
    return { id, expiresAt };
  }

  /**
   * The log of a tunnel comes from cloudflared on somebody's computer, through one server of Cloudflare. A token
   * that is good for a short time opens it. It stays in here: neither the page nor any message gets to see it,
   * and the API token of the account is never sent there.
   */
  private async watchTunnel(accountId: string, { tunnel, connector, level, events }: TunnelWatch): Promise<Started> {
    if (!UUID.test(tunnel) || (connector !== undefined && !UUID.test(connector))) return { error: 'This tunnel has no usable ID.' };
    const res = await this.client.request<unknown>({ method: 'POST', path: `/accounts/${encodeURIComponent(accountId)}/cfd_tunnel/${tunnel}/management`, body: { resources: ['logs'] } });
    if (!res.ok) return { error: res.errors[0]?.message ?? 'Cloudflare did not start a log session.', status: res.status };
    if (this.over) return { error: 'This login is not in use any more.' };
    if (typeof res.result !== 'string' || !res.result) return { error: 'Cloudflare gave no access to the log of this tunnel.' };

    const url = new URL('/logs', this.management);
    url.searchParams.set('access_token', res.result);
    if (connector) url.searchParams.set('connector_id', connector);
    const id = randomUUID(), socket = new WebSocket(url);
    // The page may only choose from what cloudflared knows.
    const filters = { level: LEVELS.includes(level) ? level : 'info', events: EVENTS.filter((e) => !events || (events as string[]).includes(e)), sampling: 1 };
    let opened = false, timeUp = false;
    const timer = setTimeout(() => { timeUp = true; socket.close(1000); }, LONGEST);
    this.open.set(id, { socket, timer });
    socket.onopen = () => {
      opened = true;
      socket.send(JSON.stringify({ type: 'start_streaming', filters }));
      this.send({ id, kind: 'open' });
    };
    socket.onmessage = ({ data }) => {
      try {
        const { type, logs } = JSON.parse(data as string) as { type?: string; logs?: TunnelLine[] };
        if (type === 'logs' && Array.isArray(logs)) this.send({ id, kind: 'lines', lines: logs });
      } catch {
        // Not a part of the log.
      }
    };
    // What the error itself says can contain the address, and with it the token.
    socket.onerror = () => {};
    socket.onclose = ({ code }) => {
      clearTimeout(timer);
      const asked = !this.open.delete(id);
      const error = asked ? undefined : timeUp ? 'Cloudflare ends a live log after one hour.' : !opened ? 'cloudflared did not answer. It has to be connected, and an old version may not be able to show its log.' : (ENDS[code] ?? 'The connection to the log was lost.');
      this.send({ id, kind: 'closed', error: error || undefined });
    };
    return { id };
  }

  async stop(id: string): Promise<void> {
    const tail = this.open.get(id);
    if (!tail) return;
    this.open.delete(id);
    clearTimeout(tail.timer);
    tail.socket.close();
    if (tail.path) await this.client.request({ method: 'DELETE', path: tail.path });
  }

  /** The end: a session that Cloudflare is still starting is closed as soon as it is there. */
  async stopAll(): Promise<void> {
    this.over = true;
    await Promise.all([...this.open.keys()].map((id) => this.stop(id)));
  }
}
