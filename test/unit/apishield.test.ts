import { describe, expect, it } from 'vitest';
import { schemas, tokenConfigs, tokenRules } from '../../src/renderer/src/data/api-shield';
import * as shield from '../../src/renderer/src/lib/api-shield';
import { toggleWarning, type Row } from '../../src/renderer/src/lib/resource';
import { SEEDS } from '../mock/seeds.mjs';

const [CONFIGS, RULES, SCHEMAS] = ['token-configs', 'token-rules', 'schemas'].map((id) => SEEDS[`apishield/${id}`] as Row[]);

const { canBlock, claimName, claimOf, configWarning, ENDPOINT_FILES, endpointLimit, endpointProblem, excludedOf, hostsOf, identifierProblem, identity, labelBody, parseEndpoints, policyText, readKeys, readOpenApi, readPolicy, readSource, selectorOf, sourceProblem, sourceText, sourceWords, span, tallyTraffic, tidyHost } = shield;
const one = (method: string, host: string, endpoint: string) => ({ method, host, endpoint });

describe('endpoints', () => {
  it('reads one per line, with and without a host', () => {
    expect(parseEndpoints('get https://API.example.com/users/{id}\n\n  POST /orders \r\nDELETE shop.example.com /cart/{Item}', 'example.com')).toEqual([
      one('GET', 'api.example.com', '/users/{id}'), one('POST', 'example.com', '/orders'), one('DELETE', 'shop.example.com', '/cart/{Item}'),
    ]);
  });
  it('takes the same endpoint once, whatever its variables are called', () => {
    expect(parseEndpoints('GET /users/{id}\nGET /users/{user}\nPOST /users/{id}', 'example.com')).toHaveLength(2);
    expect(identity(one('GET', 'API.example.com', '/a/{var1}/b/{var2}'))).toBe(identity(one('GET', 'api.example.com', '/a/{x}/b/{y}')));
    expect(identity(one('GET', 'example.com', '/A'))).not.toBe(identity(one('GET', 'example.com', '/a')));
  });
  it.each([
    ['', 'Enter at least one endpoint.'], ['/users', 'Line 1: Start with a method'], ['GET /a\nFETCH /b', 'Line 2: Start with a method'], ['GET users', 'Line 1: Write the host and the path'],
    ['GET api.example.com', 'Line 1: Write the host and the path'], ['GET /a?page=1', 'Line 1: Leave out what follows the path'], ['GET /a/{id', 'Line 1: “/a/{id” has a brace'], ['GET /a b c', 'Line 1: Write the host'],
  ])('says what is wrong with %j', (text, message) => expect(() => parseEndpoints(text, 'example.com')).toThrow(message));
  it('offers only files that it can read', () => {
    expect(() => parseEndpoints('GET,api.example.com,/users', 'example.com')).toThrow('Start with a method');
    expect(ENDPOINT_FILES).not.toContain('csv');
    expect(parseEndpoints('GET api.example.com/map/{x},{y}', 'example.com')).toEqual([one('GET', 'api.example.com', '/map/{x},{y}')]);
  });
  it('checks hosts', () => {
    expect(endpointProblem(one('GET', '{hostVar1}.example.com', '/'))).toBeNull();
    expect(endpointProblem(one('GET', 'foo-{hostVar1}.example.com', '/'))).toMatch(/whole part/);
    expect(endpointProblem(one('GET', 'localhost', '/'))).toMatch(/not a hostname/);
    expect(endpointProblem(one('GET', 'example.com:8443', '/'))).toMatch(/not a hostname/);
    expect(endpointProblem(one('GET', '', '/'))).toBe('Host is required.');
    expect(endpointProblem(one('GET', 'example.com', 'users'))).toMatch(/slash/);
    expect(tidyHost(' {hostVar1}.API.Example.com ')).toBe('{hostVar1}.api.example.com');
  });
  it('names a span of time and the room of a plan', () => {
    expect([60, 600, 3600, 86_400, 90].map(span)).toEqual(['minute', '10 minutes', 'hour', 'day', '90 seconds']);
    expect(['Free Website', 'Pro Website', 'Business Website', 'Enterprise Website'].map(endpointLimit)).toEqual([100, 250, 500, undefined]);
  });
  it('adds up requests of an endpoint whose labels changed', () => {
    const { requests, labels } = tallyTraffic([
      { count: 10, dimensions: { webAssetsOperationId: 'a', webAssetsLabelsManaged: ['cf-log-in'] } }, { count: 5, dimensions: { webAssetsOperationId: 'a', webAssetsLabelsManaged: ['cf-log-in', 'cf-risk-zombie'] } },
      { count: 900, dimensions: { webAssetsOperationId: '', webAssetsLabelsManaged: [] } }, { count: 1, dimensions: { webAssetsOperationId: 'b', webAssetsLabelsManaged: null } },
    ]);
    expect([...requests]).toEqual([['a', 15], ['b', 1]]);
    expect(labels.get('a')).toEqual(['cf-log-in', 'cf-risk-zombie']);
  });
  it('sends no empty list of labels, which Cloudflare refuses', () => {
    expect(labelBody(['x'], [{ name: 'payments', source: 'user' }])).toEqual({ selector: { include: { operation_ids: ['x'] } }, user: { labels: ['payments'] } });
    expect(labelBody(['x'], [{ name: 'payments', source: 'user' }, { name: 'cf-log-in', source: 'managed' }])).toMatchObject({ user: { labels: ['payments'] }, managed: { labels: ['cf-log-in'] } });
  });
});

describe('schemas', () => {
  it('reads what a document is about, as YAML and JSON', () => {
    expect(readOpenApi(SCHEMAS[0].source)).toEqual({ version: '3.0.3', title: 'Shop API', hosts: ['api.example.com'], notes: [] });
    expect(readOpenApi(SCHEMAS[1].source)).toEqual({ version: '3.0.0', title: 'Customers', hosts: ['api.example.com'], notes: [] });
  });
  it('reads YAML in its other ways of writing', () => {
    const text = '# Our API\r\n"openapi": "3.0.1"\r\nservers:\r\n- url: "https://one.example.com/v1"\r\n- description: Test\r\n  url: https://two.example.com # for tests\r\ninfo:\r\n  description: The title: is below\r\n  title: "Orders"\r\npaths: {}\r\n';
    expect(readOpenApi(text)).toMatchObject({ version: '3.0.1', title: 'Orders', hosts: ['one.example.com', 'two.example.com'], notes: [] });
  });
  it('notes what Cloudflare cannot use', () => {
    expect(readOpenApi('openapi: 3.1.0\nservers:\n  - url: /v1\npaths:\n  /a:\n    get:\n      externalDocs: { url: https://docs.example.com }\n      $ref: "./other.yaml#/get"').notes).toHaveLength(3);
    expect(readOpenApi('{"openapi":"3.0.0","servers":[{"url":"https://a.example.com"}],"paths":{"/a":{"$ref":"#/components/x"}}}').notes).toEqual([]);
  });
  it.each([['', 'Choose a file'], ['{"openapi": ', 'not valid JSON'], ['swagger: "2.0"\ninfo: {}', 'Swagger 2.0'], ['{"swagger":"2.0"}', 'Swagger 2.0'], ['hello', 'does not look like'], ['{}', 'does not look like'], ['openapi: 4.0.0', 'version 4.0.0']])('refuses %j', (text, message) => expect(() => readOpenApi(text)).toThrow(message));
  it('knows whether requests can be refused', () => {
    expect(canBlock({ validation_default_mitigation_action: 'none' }, ['log'])).toBe(false);
    expect(canBlock({ validation_default_mitigation_action: 'log' }, ['none', 'block'])).toBe(true);
    expect(canBlock({ validation_default_mitigation_action: 'block' }, [])).toBe(true);
    // What could not be loaded may be Block.
    expect(canBlock(undefined, [])).toBe(true);
    expect(canBlock({ validation_default_mitigation_action: 'log' }, undefined)).toBe(true);
  });
  it('asks before a schema is put in use, and before it is taken out', () => {
    expect(toggleWarning({}, schemas, true)).toMatch(/refuses requests/);
    expect(toggleWarning({}, schemas, false)).toMatch(/reach your server/);
  });
});

describe('session identifiers', () => {
  const id = CONFIGS[0].id;
  it('writes a claim the way Cloudflare needs it', () => {
    expect(claimName(id, 'sub')).toBe(`${id}:$.sub`);
    expect(claimName(id, '$.user["id"]')).toBe(`${id}:$.user["id"]`);
    expect(claimOf(`${id}:$.sub`)).toEqual({ config: id, path: '$.sub' });
    expect(claimOf('sub')).toBeNull();
  });
  it('refuses what Cloudflare would refuse', () => {
    const others = [{ type: 'header', name: 'authorization' } as const];
    expect(identifierProblem({ type: 'header', name: 'Authorization' }, others)).toMatch(/already/);
    expect(identifierProblem({ type: 'cookie', name: 'authorization' }, others)).toBeNull();
    expect(identifierProblem({ type: 'cookie', name: 'my session' }, [])).toMatch(/not the name of a cookie/);
    expect(identifierProblem({ type: 'header', name: '' }, [])).toBe('Name is required.');
    expect(identifierProblem({ type: 'header', name: 'x'.repeat(129) }, [])).toMatch(/128/);
    expect(identifierProblem({ type: 'jwt', name: claimName(id, 'user.id') }, [])).toBeNull();
    expect(identifierProblem({ type: 'jwt', name: claimName(id, '') }, [])).toMatch(/claim/);
    expect(identifierProblem({ type: 'jwt', name: claimName(id, '$..id') }, [])).toMatch(/claim/);
    expect(identifierProblem({ type: 'cookie', name: 'eleventh' }, Array.from({ length: 10 }, (_, i) => ({ type: 'cookie' as const, name: `c${i}` })))).toMatch(/at most 10/);
  });
});

describe('tokens', () => {
  it('reads and writes where a token is', () => {
    for (const text of CONFIGS[0].token_sources) expect(sourceText(readSource(text)!)).toBe(text);
    expect(sourceText({ kind: 'headers', name: ' Authorization ' })).toBe('http.request.headers["authorization"][0]');
    expect(sourceText({ kind: 'cookies', name: 'Session' })).toBe('http.request.cookies["Session"][0]');
    expect(readSource('http.request.headers["a"][1]')).toBeNull();
    expect(sourceWords('http.request.headers["a"][1]')).toBe('http.request.headers["a"][1]');
    expect(sourceProblem({ kind: 'headers', name: 'x"y' })).toMatch(/not the name/);
    expect(sourceProblem({ kind: 'cookies', name: ' ' })).toMatch(/Enter the name/);
  });

  const rsa = { kid: 'one', kty: 'RSA', alg: 'RS256', n: 'a'.repeat(342), e: 'AQAB' };
  const secret = { kid: 's', kty: 'oct', alg: 'HS256', k: 'b'.repeat(43) };
  const read = (...keys: object[]) => readKeys(JSON.stringify({ keys }));
  it('keeps only what Cloudflare needs', () => {
    expect(read({ ...rsa, use: 'sig', x5c: ['…'], x5t: 'x' }).keys).toEqual([rsa]);
    expect(read(rsa, { ...rsa, kid: 'two', use: 'enc' })).toEqual({ keys: [rsa], notes: ['A key for encryption is left out.'] });
    expect(readKeys(JSON.stringify([rsa])).keys).toEqual(readKeys(JSON.stringify(rsa)).keys);
    expect(read({ ...rsa, alg: undefined })).toEqual({ keys: [rsa], notes: ['The key “one” names no algorithm, so RS256 is taken.'] });
    expect(read({ kid: 'e', kty: 'EC', crv: 'P-384', x: 'x', y: 'y' }).keys[0].alg).toBe('ES384');
    expect(read({ ...secret, k: `${'b'.repeat(43)}=` }).keys).toEqual([secret]);
  });
  it('never takes a private key', () => expect(() => read({ ...rsa, d: 'secret-part' })).toThrow(/private part/));
  it('takes a shared secret as known only if Cloudflare has it', () => {
    const { k, ...bare } = secret;
    expect(readKeys(JSON.stringify(bare), [bare as shield.Key]).keys).toEqual([bare]);
    expect(() => read(bare)).toThrow('has no “k”');
    expect(() => readKeys(JSON.stringify({ ...bare, alg: 'HS512' }), [bare as shield.Key])).toThrow('has no “k”');
    expect(k).toBeTruthy();
  });
  it.each<[string, object[]]>([
    ['no ID', [{ ...rsa, kid: undefined }]], ['needs an ID', [{ ...rsa, kid: '' }]], ['too short', [{ ...rsa, n: 'a'.repeat(171) }]], ['too short', [{ ...secret, alg: 'HS512' }]], ['twice', [rsa, rsa]],
    ['does not support', [{ kid: 'e', kty: 'EC', crv: 'P-521', x: 'x', y: 'y' }]], ['does not support', [{ kid: 'e', kty: 'EC', crv: 'P-256', alg: 'ES384', x: 'x', y: 'y' }]], ['RSA, EC and oct', [{ kid: 'o', kty: 'OKP', crv: 'Ed25519' }]],
    ['needs its algorithm', [{ ...secret, alg: undefined }]], ['Base64url', [{ ...secret, k: 'a+/b'.repeat(12) }]], ['no key for signatures', [{ ...rsa, use: 'enc' }]], ['no keys', []], ['at most 64', Array.from({ length: 65 }, (_, i) => ({ ...rsa, kid: `k${i}` }))],
  ])('says: %s', (message, keys) => expect(() => read(...keys)).toThrow(message === 'no ID' ? 'needs an ID' : message));
  it('says so if the text is no list of keys', () => {
    expect(() => readKeys('')).toThrow('Paste the keys');
    expect(() => readKeys('https://example.com/jwks')).toThrow('not valid JSON');
    expect(() => readKeys('{"issuer":"https://example.com"}')).toThrow('These are no keys');
  });
});

describe('rules for tokens', () => {
  const policy = (patch: Partial<shield.Policy> = {}): shield.Policy => ({ configs: ['a'], all: false, optional: false, preflight: false, ...patch });
  it('writes the expressions of the documentation', () => {
    expect(policyText(policy())).toBe('is_jwt_valid("a")');
    expect(policyText(policy({ preflight: true }))).toBe('is_jwt_valid("a") or http.request.method eq "OPTIONS"');
    expect(policyText(policy({ optional: true }))).toBe('is_jwt_valid("a") or not is_jwt_present("a")');
    expect(policyText(policy({ configs: ['a', 'b'] }))).toBe('is_jwt_valid("a") or is_jwt_valid("b")');
    expect(policyText(policy({ configs: ['a', 'b'], all: true, preflight: true }))).toBe('(is_jwt_valid("a") and is_jwt_valid("b")) or http.request.method eq "OPTIONS"');
  });

  /** What the expression means, worked out from its text. */
  const passes = (text: string, tokens: Record<string, 'good' | 'bad' | undefined>, method: string) => {
    const js = text.replace(/is_jwt_valid\("(\w)"\)/g, (_, id) => String(tokens[id] === 'good')).replace(/is_jwt_present\("(\w)"\)/g, (_, id) => String(!!tokens[id])).replace(/http\.request\.method eq "OPTIONS"/g, String(method === 'OPTIONS')).replace(/\bnot /g, '!').replace(/\band\b/g, '&&').replace(/\bor\b/g, '||');
    return new Function(`return ${js}`)() as boolean;
  };
  const states = ['good', 'bad', undefined] as const;
  it('means what the form says, in every combination', () => {
    for (const configs of [['a'], ['a', 'b']]) for (const all of [false, true]) for (const optional of [false, true]) for (const preflight of [false, true]) for (const a of states) for (const b of states) for (const method of ['GET', 'OPTIONS']) {
      const tokens = configs.map((id) => (id === 'a' ? a : b));
      const wanted = (preflight && method === 'OPTIONS') || (all && configs.length > 1
        ? tokens.every((t) => t === 'good' || (optional && !t))
        : tokens.includes('good') || (optional && tokens.every((t) => !t)));
      expect(passes(policyText({ configs, all, optional, preflight }), { a, b }, method), JSON.stringify({ configs, all, optional, preflight, a, b, method })).toBe(wanted);
    }
  });
  it('reads back every expression that it writes', () => {
    for (const configs of [['a'], ['a', 'b'], ['a', 'b', 'c']]) for (const all of configs.length > 1 ? [false, true] : [false]) for (const optional of [false, true]) for (const preflight of [false, true]) {
      const p = { configs, all, optional, preflight };
      expect(readPolicy(policyText(p))).toEqual(p);
      expect(readPolicy(`( ${policyText(p).replace(/ or /g, '  or ')} )`)).toEqual(p);
    }
  });
  it('leaves other expressions alone', () => {
    expect(readPolicy(RULES[0].expression)).toEqual({ configs: CONFIGS.map((c) => c.id), all: false, optional: false, preflight: true });
    for (const text of [RULES[1].expression, 'not is_jwt_valid("a")', 'is_jwt_valid("a") and is_jwt_valid("b") or http.request.method eq "OPTIONS"', '(is_jwt_valid("a") or is_jwt_valid("b")) and is_jwt_valid("c")', 'true', '']) expect(readPolicy(text), text).toBeNull();
  });
  it('reads and writes what a rule covers', () => {
    expect(selectorOf(['x.example.com'], ['1'])).toEqual({ include: [{ host: ['x.example.com'] }], exclude: [{ operation_ids: ['1'] }] });
    expect(selectorOf(['x.example.com'], [])).toEqual({ include: [{ host: ['x.example.com'] }], exclude: [] });
    expect([hostsOf(RULES[1].selector), excludedOf(RULES[1].selector), hostsOf(null)]).toEqual([['{hostVar1}.partner-with-a-long-name.example.com'], [], []]);
    expect(excludedOf(RULES[0].selector)).toHaveLength(2);
  });
  it('says what a configuration is needed for before it is deleted', () => {
    const [first, second] = CONFIGS.map((c) => c.id as string);
    const claim = (path: string, config = first): shield.Identifier => ({ type: 'jwt', name: claimName(config, path) });
    const header: shield.Identifier = { type: 'header', name: 'authorization' };
    expect(configWarning(second, [], [header, claim('sub')])).toBe('Cloudflare no longer checks tokens with it.');
    expect(configWarning(first, [], [header, claim('sub')])).toBe('Cloudflare no longer checks tokens with it. The session identifier $.sub comes from its tokens, so Cloudflare can no longer tell sessions apart by it.');
    expect(configWarning(first, [], [claim('sub'), claim('$.user.id'), claim('sub', second)])).toContain('The session identifiers $.sub and $.user.id come from its tokens, so Cloudflare can no longer tell sessions apart by them.');
    const both = configWarning(first, RULES, [claim('sub')]);
    expect(both).toMatch(/^The rules Signed-in customers only and Feeds of partners use it\..*may be refused as well, so change the rules first\. The session identifier \$\.sub/);
    expect(configWarning(first, [{ ...RULES[0], enabled: false }], [])).toMatch(/^The rule Signed-in customers only uses it\..*logged as well, so change the rule first\.$/);
    // A list that is missing is not an empty one.
    expect(configWarning(first, [], undefined)).toContain('Session identifiers may depend on it');
    expect(configWarning(first, undefined, [])).toContain('Token rules may use it');
  });
  it('asks before a blocking rule is switched', () => {
    expect(toggleWarning({ action: 'block' }, tokenRules, true)).toMatch(/refuses/);
    expect(toggleWarning({ action: 'log' }, tokenRules, true)).toBeUndefined();
    expect(toggleWarning({ action: 'log' }, tokenRules, false)).toMatch(/no longer checked/);
    expect(tokenConfigs.remove?.warning).toBeTruthy();
  });
});
