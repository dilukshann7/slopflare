import { beforeAll, describe, expect, it, vi } from 'vitest';

let motion: typeof import('../../src/renderer/src/lib/motion');
beforeAll(async () => {
  vi.stubGlobal('window', { slopflare: {}, addEventListener: () => {}, location: { hash: '' } });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  motion = await import('../../src/renderer/src/lib/motion');
});

describe('what stays on screen', () => {
  it.each([
    ['another tab of a domain', ['zones', 'a1', 'dns'], ['zones', 'a1', 'ssl', 'edge'], true],
    ['another domain', ['zones', 'a1', 'dns'], ['zones', 'b2', 'dns'], false],
    ['an item and its list', ['kv'], ['kv', 'n1'], false],
    ['another product', ['r2'], ['kv'], false],
    ['another list of one product', ['ai-gateway'], ['ai-gateway', 'x'], true],
    ['another part of Observability', ['observability'], ['observability', 'issues'], true],
    ['an issue and the list of issues', ['observability', 'issues'], ['observability', 'issues', 'i1'], false],
    ['an item in a list of one product', ['turnstile', 'widgets'], ['turnstile', 'widgets', 'w1'], false],
  ])('%s', (_, from, to, same) => expect(motion.viewOf(from) === motion.viewOf(to)).toBe(same));
});

describe('where the next page comes from', () => {
  it.each([
    [['r2'], ['kv'], 'right'],
    [['kv'], ['r2'], 'left'],
    [['kv'], ['kv', 'n1'], 'in'],
    [['kv', 'n1'], ['kv'], 'out'],
    [['zones', 'a1'], ['zones', 'a1', 'dns'], 'same'],
    [['workers', 'api', 'logs'], ['workers', 'web', 'logs'], 'in'],
    [['home'], ['kv', 'n1'], 'right'],
  ])('%j to %j is %s', (from, to, way) => expect(motion.wayOf(from, to)).toBe(way));
});
