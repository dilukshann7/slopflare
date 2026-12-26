import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudflareClient } from '../../src/main/client';
import { MANAGEMENT, Tails } from '../../src/main/tail';
import type { ApiRequest, TailMessage, TunnelWatch } from '../../src/shared/types';

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onerror?: () => void;
  onclose?: (e: { code: number }) => void;
  sent: string[] = [];
  state: 'connecting' | 'open' | 'closed' = 'connecting';
  constructor(readonly url: string | URL, readonly protocol?: string) { FakeSocket.all.push(this); }
  accept() { this.state = 'open'; this.onopen?.(); }
  send(text: string) {
    if (this.state !== 'open') throw new Error('not open');
    this.sent.push(text);
  }
  // Real sockets report the end later, never within close().
  close(code = 1000) { if (this.state !== 'closed') { this.state = 'closed'; queueMicrotask(() => this.onclose?.({ code })); } }
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup({ url = 'wss://tail.example.com/abc', secure = true, answer }: { url?: string; secure?: boolean; answer?: object } = {}) {
  const requests: ApiRequest[] = [];
  const messages: TailMessage[] = [];
  const client = {
    request: async (req: ApiRequest) => {
      requests.push(req);
      return req.method === 'POST' ? (answer ?? { ok: true, errors: [], result: { id: `tail/${requests.length}`, url } }) : { ok: true, errors: [] };
    },
  } as unknown as CloudflareClient;
  const tails = new Tails(client, secure, (m) => messages.push(m));
  return { tails, requests, messages, deleted: () => requests.filter((r) => r.method === 'DELETE').map((r) => r.path) };
}

describe('Tails', () => {
  beforeEach(() => { FakeSocket.all = []; vi.stubGlobal('WebSocket', FakeSocket); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('asks for a session, then reports that it is open', async () => {
    const { tails, requests, messages } = setup();
    const { id, error } = await tails.start('acc', 'my worker');
    expect([typeof id, error]).toEqual(['string', undefined]);
    expect(requests).toEqual([{ method: 'POST', path: '/accounts/acc/workers/scripts/my%20worker/tails', body: { filters: [] } }]);
    const [socket] = FakeSocket.all;
    expect([socket.url, socket.protocol]).toEqual(['wss://tail.example.com/abc', 'trace-v1']);
    expect(messages).toEqual([]);
    socket.accept();
    expect(socket.sent).toEqual(['{"debug":false}']);
    expect(messages).toEqual([{ id, kind: 'open' }]);
  });
  it('passes events on, as text or bytes, and skips anything else', async () => {
    const { tails, messages } = setup();
    const { id } = await tails.start('a', 'w');
    const [socket] = FakeSocket.all;
    socket.onmessage!({ data: '{"outcome":"ok"}' });
    socket.onmessage!({ data: new TextEncoder().encode('{"outcome":"größe"}').buffer });
    socket.onmessage!({ data: 'hello' });
    expect(messages).toEqual([{ id, kind: 'event', event: { outcome: 'ok' } }, { id, kind: 'event', event: { outcome: 'größe' } }]);
  });

  it.each(['ws://tail.example.com/x', 'http://tail.example.com', 'not an address', ''])('refuses %j, which is not encrypted', async (url) => {
    const { tails } = setup({ url });
    expect(await tails.start('a', 'w')).toEqual({ error: 'Cloudflare returned an address that is not encrypted.' });
    expect(FakeSocket.all).toHaveLength(0);
  });
  it('gives the session back when its address cannot be used', async () => {
    const { tails, deleted } = setup({ url: 'ws://tail.example.com/x' });
    await tails.start('a', 'w');
    expect(deleted()).toEqual(['/accounts/a/workers/scripts/w/tails/tail%2F1']);
  });
  it('says when Cloudflare sends no address, also where encryption is not asked for', async () => {
    const { tails, requests } = setup({ secure: false, answer: { ok: true, errors: [], result: { id: 't1' } } });
    expect(await tails.start('a', { project: 'p', deployment: 'd' })).toEqual({ error: 'Cloudflare returned no address for the log stream.' });
    expect(requests.at(-1)).toEqual({ method: 'DELETE', path: '/accounts/a/pages/projects/p/deployments/d/tails/t1' });
    expect(FakeSocket.all).toHaveLength(0);
  });
  it('allows an unencrypted address only when told so', async () => {
    const { tails } = setup({ url: 'ws://127.0.0.1:1/x', secure: false });
    expect((await tails.start('a', 'w')).id).toBeTruthy();
  });
  it('hands on why Cloudflare refused', async () => {
    const { tails } = setup({ answer: { ok: false, errors: [{ message: 'Too many tails' }] } });
    expect(await tails.start('a', 'w')).toEqual({ error: 'Too many tails' });
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('can be stopped before the connection is open', async () => {
    const { tails, messages, deleted } = setup();
    const { id } = await tails.start('a', 'w');
    await tails.stop(id!);
    await settle();
    expect(FakeSocket.all[0].state).toBe('closed');
    expect(deleted()).toEqual(['/accounts/a/workers/scripts/w/tails/tail%2F1']);
    expect(messages).toEqual([{ id, kind: 'closed', error: undefined }]);
  });
  it('deletes the session exactly once when it is stopped while open', async () => {
    const { tails, messages, deleted } = setup();
    const { id } = await tails.start('a', 'w');
    FakeSocket.all[0].accept();
    await Promise.all([tails.stop(id!), tails.stop(id!)]);
    await settle();
    await tails.stop(id!);
    expect(deleted()).toHaveLength(1);
    expect(messages.map((m) => m.kind)).toEqual(['open', 'closed']);
  });
  it('deletes the session when Cloudflare ends the connection, and says why', async () => {
    const { tails, messages, deleted } = setup();
    const { id } = await tails.start('a', 'w');
    const [socket] = FakeSocket.all;
    socket.accept();
    socket.onerror!();
    socket.close();
    await settle();
    expect(deleted()).toHaveLength(1);
    expect(messages.at(-1)).toEqual({ id, kind: 'closed', error: 'The connection to the log stream failed.' });
  });
  it('reads the Functions of one Pages deployment, with the same checks', async () => {
    const { tails, requests, messages, deleted } = setup();
    const { id, expiresAt } = await tails.start('acc', { project: 'my site', deployment: 'a/../b' });
    expect(requests).toEqual([{ method: 'POST', path: '/accounts/acc/pages/projects/my%20site/deployments/a%2F..%2Fb/tails', body: { filters: [] } }]);
    expect(expiresAt).toBeUndefined();
    const [socket] = FakeSocket.all;
    expect([socket.url, socket.protocol]).toEqual(['wss://tail.example.com/abc', 'trace-v1']);
    socket.accept();
    await tails.stop(id!);
    await settle();
    expect(deleted()).toEqual(['/accounts/acc/pages/projects/my%20site/deployments/a%2F..%2Fb/tails/tail%2F1']);
    expect(messages.map((m) => m.kind)).toEqual(['open', 'closed']);
    const refused = setup({ url: 'ws://tail.example.com/x' });
    expect(await refused.tails.start('acc', { project: 'p', deployment: 'd' })).toEqual({ error: 'Cloudflare returned an address that is not encrypted.' });
  });
  it('ignores an ID that it does not know', async () => {
    const { tails, requests } = setup();
    await tails.stop('nope');
    expect(requests).toEqual([]);
  });

  it('stops every session, and only its own', async () => {
    const { tails, deleted } = setup();
    const first = await tails.start('a', 'one');
    await tails.start('a', 'two');
    await tails.start('b', 'three');
    await tails.stop(first.id!);
    expect(FakeSocket.all.map((s) => s.state)).toEqual(['closed', 'connecting', 'connecting']);
    await tails.stopAll();
    await settle();
    expect(FakeSocket.all.map((s) => s.state)).toEqual(['closed', 'closed', 'closed']);
    expect(deleted().map((p) => p.split('/')[5])).toEqual(['one', 'two', 'three']);
    await tails.stopAll();
    expect(deleted()).toHaveLength(3);
  });
});

describe('the live log of a tunnel', () => {
  beforeEach(() => { FakeSocket.all = []; vi.stubGlobal('WebSocket', FakeSocket); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  const TUNNEL = '0a1b2c3d-1111-4222-8333-444455556666', CONNECTOR = '9f8e7d6c-1111-4222-8333-444455556666', SHORT = 'made.up.token';
  const watch = (more: Partial<TunnelWatch> = {}): TunnelWatch => ({ tunnel: TUNNEL, level: 'info', ...more });
  const log = (answer: object = { ok: true, errors: [], result: SHORT }) => setup({ answer });

  it('asks for a short access, and opens it only at the server for these logs', async () => {
    const { tails, requests, messages } = log();
    const { id, error } = await tails.start('acc', watch({ connector: CONNECTOR, level: 'warn', events: ['http', 'tcp'] }));
    expect([typeof id, error]).toEqual(['string', undefined]);
    expect(requests).toEqual([{ method: 'POST', path: `/accounts/acc/cfd_tunnel/${TUNNEL}/management`, body: { resources: ['logs'] } }]);
    const [socket] = FakeSocket.all, url = new URL(socket.url);
    expect(MANAGEMENT).toBe('wss://management.argotunnel.com');
    expect([url.protocol, url.host, url.pathname]).toEqual(['wss:', 'management.argotunnel.com', '/logs']);
    expect(Object.fromEntries(url.searchParams)).toEqual({ access_token: SHORT, connector_id: CONNECTOR });
    expect(messages).toEqual([]);
    socket.accept();
    expect(JSON.parse(socket.sent[0])).toEqual({ type: 'start_streaming', filters: { level: 'warn', events: ['http', 'tcp'], sampling: 1 } });
    expect(messages).toEqual([{ id, kind: 'open' }]);
  });
  it.each(['../../tokens', 'home-server', '', `${TUNNEL}/x`])('asks nothing for the ID %j', async (tunnel) => {
    const { tails, requests } = log();
    expect(await tails.start('a', watch({ tunnel }))).toEqual({ error: 'This tunnel has no usable ID.' });
    expect(await tails.start('a', watch({ connector: tunnel || 'x' }))).toEqual({ error: 'This tunnel has no usable ID.' });
    expect([requests.length, FakeSocket.all.length]).toEqual([0, 0]);
  });
  it('takes only levels and kinds that cloudflared knows', async () => {
    const { tails } = log();
    await tails.start('a', watch({ level: 'everything' as never, events: ['http', 'passwords' as never] }));
    FakeSocket.all[0].accept();
    expect(JSON.parse(FakeSocket.all[0].sent[0]).filters).toEqual({ level: 'info', events: ['http'], sampling: 1 });
  });
  it('passes lines on, and skips anything else', async () => {
    const { tails, messages } = log(), { id } = await tails.start('a', watch()), [socket] = FakeSocket.all;
    const line = { time: '2026-12-01T10:00:00Z', level: 'info', message: 'Registered tunnel connection', event: 'cloudflared', fields: { connIndex: 0 } };
    socket.onmessage!({ data: JSON.stringify({ type: 'logs', logs: [line] }) });
    for (const data of ['hello', '{"type":"other","logs":[1]}', '{"type":"logs"}', 'null', new ArrayBuffer(3)]) socket.onmessage!({ data });
    expect(messages).toEqual([{ id, kind: 'lines', lines: [line] }]);
  });

  it('never tells the page about the access, whatever happens', async () => {
    const { tails, messages } = log(), answers: unknown[] = [];
    for (const end of [1000, 1006, 1008, 4001, 4002, 4003]) {
      answers.push(await tails.start('a', watch()));
      const socket = FakeSocket.all.at(-1)!;
      if (end !== 1008) socket.accept();
      (socket.onerror as (e: unknown) => void)({ message: `could not open ${socket.url}`, error: new Error(String(socket.url)) });
      socket.close(end);
      await settle();
    }
    expect(JSON.stringify([answers, messages])).not.toContain(SHORT);
    expect(JSON.stringify([answers, messages])).not.toContain('argotunnel');
    expect(messages.filter((m) => m.kind === 'closed').map((m) => m.error?.slice(0, 42))).toEqual([undefined, 'The connection to the log was lost.', 'cloudflared did not answer. It has to be c', 'The connection to the log was lost.', 'Somebody else is reading the log of this c', 'cloudflared ended the session, because not']);
  });
  it('says why Cloudflare refused, and does not open anything without access', async () => {
    expect(await log({ ok: false, status: 403, errors: [{ message: 'Authentication error' }] }).tails.start('a', watch())).toEqual({ error: 'Authentication error', status: 403 });
    for (const result of [undefined, '', { token: SHORT }]) expect(await log({ ok: true, errors: [], result }).tails.start('a', watch())).toEqual({ error: 'Cloudflare gave no access to the log of this tunnel.' });
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('closes without a word when it is asked to, and has nothing to delete', async () => {
    const { tails, messages, requests } = log(), { id } = await tails.start('a', watch());
    FakeSocket.all[0].accept();
    await tails.stop(id!);
    await settle();
    expect(messages).toEqual([{ id, kind: 'open' }, { id, kind: 'closed', error: undefined }]);
    expect(requests).toHaveLength(1);
  });
  it('ends by itself after an hour', async () => {
    vi.useFakeTimers();
    const { tails, messages } = log();
    await tails.start('a', watch());
    FakeSocket.all[0].accept();
    await vi.advanceTimersByTimeAsync(3_599_000);
    expect(FakeSocket.all[0].state).toBe('open');
    await vi.advanceTimersByTimeAsync(2000);
    expect(FakeSocket.all[0].state).toBe('closed');
    expect(messages.at(-1)).toMatchObject({ kind: 'closed', error: 'Cloudflare ends a live log after one hour.' });
  });
  it('ends with the login, also while Cloudflare is still asked', async () => {
    const { tails } = log();
    await tails.start('a', watch());
    const late = tails.start('a', watch());
    await tails.stopAll();
    expect(await late).toEqual({ error: 'This login is not in use any more.' });
    expect(FakeSocket.all.map((s) => s.state)).toEqual(['closed']);
  });
});
