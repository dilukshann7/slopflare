import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Row } from '../../src/renderer/src/lib/resource';

/** `useAction` without a window: the parts of React and the query library that it needs, with a way to close the window. */
const seen = vi.hoisted(() => ({ close: (() => {}) as () => void, ok: vi.fn(), error: vi.fn(), refreshed: vi.fn(async () => {}) }));
vi.mock('react', async (original) => ({ ...(await original<object>()), useRef: (current: unknown) => ({ current }), useEffect: (run: () => () => void) => { seen.close = run(); } }));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQueryClient: () => ({ invalidateQueries: seen.refreshed }), useMutation: (options: unknown) => options }));
vi.mock('../../src/renderer/src/ui/toast', () => ({ toast: { ok: seen.ok, error: seen.error } }));

let useAction: typeof import('../../src/renderer/src/lib/api').useAction;
beforeAll(async () => {
  (globalThis as Row).window = { slopflare: {} };
  ({ useAction } = await import('../../src/renderer/src/lib/api'));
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
