import { describe, expect, it } from 'vitest';
import { headersOf, kindLabel, movesAway, nameProblem, PROVIDERS, urlOf, urlProblem } from '../../src/renderer/src/lib/destinations';

describe('destinations', () => {
  it('knows the addresses of services, and that some need a word of your own', () => {
    expect([urlOf('honeycomb', 'logs'), urlOf('axiom', 'traces'), urlOf('other', 'logs')]).toEqual(['https://api.honeycomb.io/v1/logs', 'https://api.axiom.co/v1/traces', '']);
    for (const { id, base } of PROVIDERS.filter((p) => p.base)) expect([id, urlProblem(urlOf(id, 'logs')) === null]).toEqual([id, !/[A-Z]{4}/.test(base)]);
    expect([kindLabel('opentelemetry-traces'), kindLabel('opentelemetry-metrics')]).toEqual(['Traces', 'metrics']);
  });

  it('checks names and addresses', () => {
    expect(nameProblem('grafana-logs', ['axiom'])).toBeNull();
    expect(nameProblem('axiom', ['axiom'])).toContain('already');
    for (const name of ['a', '-a', 'a-', 'Logs', 'a b']) expect(nameProblem(name, [])).toContain('small letters');
    expect(urlProblem('https://otel.example.com/v1/logs')).toBeNull();
    for (const [url, word] of [['', 'Enter'], ['http://otel.example.com', 'https'], ['otel.example.com', 'complete'], ['https://me:secret@otel.example.com', 'header']]) expect(urlProblem(url)).toContain(word);
    expect([movesAway('https://a.example.com/v1/logs', 'https://a.example.com/v2/logs'), movesAway('https://a.example.com', 'https://b.example.com')]).toEqual([false, true]);
  });

  it('takes only complete headers', () => {
    expect(headersOf([{ name: ' Authorization ', value: ' Bearer abc ' }, { name: '', value: '' }])).toEqual({ headers: { Authorization: 'Bearer abc' }, problem: null });
    for (const [rows, word] of [[[{ name: 'Authorization', value: 'Bearer ' }], 'value for Authorization'], [[{ name: '', value: 'x' }], 'name of each'], [[{ name: 'a b', value: 'x' }], 'cannot be'], [[{ name: 'x', value: '1' }, { name: 'X', value: '2' }], 'twice'], [[{ name: 'x', value: 'a\nb' }], 'characters']] as const) {
      const { headers, problem } = headersOf([...rows]);
      expect(problem).toContain(word);
      expect(headers).toEqual({});
    }
  });
});
