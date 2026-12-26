import { QueryClient } from '@tanstack/react-query';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Row } from '../../src/renderer/src/lib/resource';

/** `useAction` without a window: the parts of React and the query library that it needs, with a way to close the window. */
const seen = vi.hoisted(() => ({ close: (() => {}) as () => void, ok: vi.fn(), error: vi.fn(), refreshed: vi.fn(async () => {}) }));
vi.mock('react', async (original) => ({ ...(await original<object>()), useRef: (current: unknown) => ({ current }), useEffect: (run: () => () => void) => { seen.close = run(); } }));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQueryClient: () => ({ invalidateQueries: seen.refreshed }), useMutation: (options: unknown) => options }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: seen.ok, error: seen.error } }));

let useAction: typeof import('../../src/renderer/src/lib/api').useAction, refreshAll: typeof import('../../src/renderer/src/lib/api').refreshAll;
beforeAll(async () => {
  (globalThis as Row).window = { slopflare: {} };
  ({ useAction, refreshAll } = await import('../../src/renderer/src/lib/api'));
});
beforeEach(() => vi.clearAllMocks());

const action = (inline: boolean | ((v: string) => boolean) | undefined, onDone = vi.fn()) => ({ onDone, options: useAction<string>(async () => {}, { success: 'Saved', refresh: [['list']], inline, onDone }) as unknown as { onSuccess: (r: unknown, v: string) => Promise<void>; onError: (e: Error, v: string) => void } });

it('closes the window that started a change, and shows its error there', async () => {
  const { options, onDone } = action(true);
  await options.onSuccess(undefined, 'x');
  expect(onDone).toHaveBeenCalledWith('x');
  options.onError(new Error('Refused'), 'x');
  expect(seen.error).not.toHaveBeenCalled();
});
it.each([[true], [(v: string) => v === 'x']])('leaves the next window alone after its own was closed', async (inline) => {
  const { options, onDone } = action(inline);
  seen.close();
  await options.onSuccess(undefined, 'x');
  expect(onDone).not.toHaveBeenCalled();
  // The rest still happens.
  expect(seen.ok).toHaveBeenCalledWith('Saved');
  expect(seen.refreshed).toHaveBeenCalledWith({ queryKey: ['list'] });
  options.onError(new Error('Refused'), 'x');
  expect(seen.error).toHaveBeenCalledWith('Refused');
});
it('still finishes a change that has no window, such as one that leaves a deleted item', async () => {
  const { options, onDone } = action(undefined);
  seen.close();
  await options.onSuccess(undefined, 'x');
  expect(onDone).toHaveBeenCalledWith('x');
  options.onError(new Error('Refused'), 'x');
  expect(seen.error).toHaveBeenCalledOnce();
});
it.each([['a form', { inline: true }], ['a window that shows its error as a notice', { wait: true }]])('closes %s only when its list is there again, so that the next one opens with the new values', async (_what, how) => {
  vi.useFakeTimers();
  let arrived = () => {};
  const onDone = vi.fn(), options = useAction(async () => {}, { refresh: [['list']], onDone, ...how }) as unknown as { onSuccess: (r: unknown, v: undefined) => Promise<void> };
  const list = () => seen.refreshed.mockImplementationOnce(() => new Promise<void>((done) => { arrived = done; }));
  list();
  void options.onSuccess(undefined, undefined);
  await vi.advanceTimersByTimeAsync(1000);
  expect(onDone).not.toHaveBeenCalled();
  arrived();
  await vi.advanceTimersByTimeAsync(0);
  expect(onDone).toHaveBeenCalledOnce();
  // A very slow connection does not hold it for ever.
  list();
  void options.onSuccess(undefined, undefined);
  await vi.advanceTimersByTimeAsync(3000);
  expect(onDone).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
it('makes forms load their choices again, such as a tag that was just added', async () => {
  const { options } = action(true);
  await options.onSuccess(undefined, 'x');
  expect(seen.refreshed.mock.calls).toEqual([[{ queryKey: ['list'] }], [{ queryKey: ['source'] }]]);
  seen.refreshed.mockClear();
  options.onError(new Error('Refused'), 'x');
  expect(seen.refreshed).toHaveBeenCalledWith({ queryKey: ['source'] });
});

it('never asks a lookup a second time when everything is refreshed, because each one counts', async () => {
  const client = new QueryClient();
  client.setQueryData(['intel', 'acc', 'domain', 'example.com'], { found: true });
  client.setQueryData(['resource', '/zones'], []);
  await client.prefetchQuery({ queryKey: ['intel', 'acc', 'domain', 'example.net'], queryFn: () => { throw new Error('Refused'); }, retry: false });
  await refreshAll(client);
  const old = client.getQueryCache().getAll().filter((q) => q.state.isInvalidated).map((q) => q.queryKey.at(-1));
  // A lookup that failed has nothing to keep.
  expect(old).toEqual(['/zones', 'example.net']);
  client.clear();
});
