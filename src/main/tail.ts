import { randomUUID } from 'node:crypto';
import type { TailEvent, TailMessage, TailTarget } from '../shared/types';
import type { CloudflareClient } from './client';

interface Tail {
  socket: WebSocket;
  path: string;
}

/** Where Cloudflare starts and ends the log sessions of a Worker or of a Pages deployment. */
const sessionsOf = (accountId: string, target: TailTarget) =>
  `/accounts/${encodeURIComponent(accountId)}/${typeof target === 'string' ? `workers/scripts/${encodeURIComponent(target)}` : `pages/projects/${encodeURIComponent(target.project)}/deployments/${encodeURIComponent(target.deployment)}`}/tails`;

/** Live logs of running Workers and Pages Functions. Cloudflare hands out a WebSocket address per session. */
export class Tails {
  private readonly open = new Map<string, Tail>();
  private over = false;

  constructor(
    private readonly client: CloudflareClient,
    /** Only tests talk to a server without encryption. */
    private readonly secure: boolean,
    private readonly send: (message: TailMessage) => void,
  ) {}

  async start(accountId: string, target: TailTarget): Promise<{ id?: string; expiresAt?: string; error?: string; status?: number }> {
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

  async stop(id: string): Promise<void> {
    const tail = this.open.get(id);
    if (!tail) return;
    this.open.delete(id);
    tail.socket.close();
    await this.client.request({ method: 'DELETE', path: tail.path });
  }

  /** The end: a session that Cloudflare is still starting is closed as soon as it is there. */
  async stopAll(): Promise<void> {
    this.over = true;
    await Promise.all([...this.open.keys()].map((id) => this.stop(id)));
  }
}
