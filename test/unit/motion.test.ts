import { beforeAll, describe, expect, it, vi } from 'vitest';
import { returnsTo } from '../../src/renderer/src/lib/route';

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
    ['another tab of the audit log', ['audit'], ['audit', 'figures'], true],
    ['another tab of the account', ['account'], ['account', 'profile'], true],
    ['the models and their usage', ['ai'], ['ai', 'usage'], true],
    ['a model and the list of models', ['ai'], ['ai', '@cf/example/model'], false],
    ['a tab beside the models and a model', ['ai', 'others'], ['ai', 'example/model'], false],
    ['another kind of traffic in the overview of Gateway', ['gateway', 'overview'], ['gateway', 'overview', 'http'], true],
    ['another log of Gateway', ['gateway', 'logs', 'http'], ['gateway', 'logs', 'network'], true],
    ['other apps of Gateway', ['gateway', 'apps'], ['gateway', 'apps', 'all'], true],
    ['a policy of Gateway and the list', ['gateway', 'rules'], ['gateway', 'rules', 'p1'], false],
    ['an item in a list of one product', ['turnstile', 'widgets'], ['turnstile', 'widgets', 'w1'], false],
  ])('%s', (_, from, to, same) => expect(motion.viewOf(from) === motion.viewOf(to)).toBe(same));
});

describe('the place on a page', () => {
  const entry = (key: string, url: string) => ({ key, url }), entries = [entry('a', '#/kv'), entry('b', '#/access/apps'), entry('c', '#/access/apps/1'), entry('d', '#/access/apps/1/policies'), entry('e', '#/r2')];
  const returns = (navigationType: string, key: string, url: string, back = false) => returnsTo({ navigationType, destination: { key, url } }, entries, 3, back);
  it('is the one from before when going back or forward', () => expect([returns('traverse', 'b', '#/access/apps'), returns('traverse', 'e', '#/r2')]).toEqual(['b', 'e']));
  it('is found by the address for the way back in the header, which is a new entry', () => expect([returns('push', '', '#/access/apps', true), returns('push', '', '#/r2', true)]).toEqual(['b', undefined]));
  it('is the top for every page that is opened anew', () => expect([returns('push', '', '#/access/apps'), returns('replace', '', '#/kv')]).toEqual([undefined, undefined]));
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
    [['gateway'], ['gateway', 'overview', 'network'], 'same'],
  ])('%j to %j is %s', (from, to, way) => expect(motion.wayOf(from, to)).toBe(way));
});
