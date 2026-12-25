import { describe, expect, it } from 'vitest';
import { changesData, describeTable, pageOf, readShape } from '../../src/renderer/src/lib/sql';
import {
  buildPatch, CORS_STARTER, dailyStorage, deploymentState, expiryQuery, isPacked, keepLineEnds, latestUsage, lifecycleEffects, lifecycleRule, lockText, nameInside, parseEnv, prettyJson, publicUrl, readCors, span, usageName, varsPatch, withChanges, zoneOf,
  type PagesDetail, type StorageRow,
} from '../../src/renderer/src/lib/storage';

const row = (bucketName: string, datetime: string, payloadSize: number): StorageRow => ({ max: { objectCount: 1, uploadCount: 0, payloadSize, metadataSize: 5 }, dimensions: { bucketName, datetime } });

describe('R2', () => {
  it('builds public links that reach the file', () => {
    expect(publicUrl('media.example.com', 'a b/ü#1?.txt')).toBe('https://media.example.com/a%20b/%C3%BC%231%3F.txt');
    expect(publicUrl('media.example.com', 'a/../b')).toBeUndefined();
  });
  it('shows whole names, whatever Unicode form the folder was stored in', () => {
    const theirs = 'U\u0308bung/', ours = '\u00dcbung/';
    expect([[`${ours}new.txt`, theirs], [`${theirs}old.txt`, ours], [`${theirs}old.txt`, theirs], ['a.txt', ''], [ours, theirs]].map(([key, prefix]) => nameInside(key, prefix))).toEqual(['new.txt', 'old.txt', 'old.txt', 'a.txt', '']);
  });
  it('knows which files are unpacked on their way', () => {
    expect(['gzip', 'GZIP', 'x-gzip', 'br', 'zstd', 'deflate', 'aws-chunked, gzip', 'aws-chunked', 'identity', '', undefined].map(isPacked)).toEqual([true, true, true, true, true, true, true, false, false, false, false]);
  });
  it('finds the closest domain', () => {
    const zones = [{ name: 'example.com' }, { name: 'shop.example.com' }, { name: 'ample.com' }];
    expect(zoneOf('cdn.shop.example.com', zones)?.name).toBe('shop.example.com');
    expect(zoneOf(' Example.com. ', zones)?.name).toBe('example.com');
    expect(zoneOf('notexample.com', zones)).toBeUndefined();
  });
  it('takes the newest reading of a bucket and of a day', () => {
    const rows = [row('a', '2026-12-02T01:00:00Z', 20), row('a', '2026-12-01T09:00:00Z', 10), row('a', '2026-12-02T08:00:00Z', 30), row('b', '2026-12-01T00:00:00Z', 7)];
    expect(latestUsage(rows).get('a')?.max.payloadSize).toBe(30);
    expect(dailyStorage(rows.slice(0, 3))).toEqual([{ day: '2026-12-01', bytes: 15 }, { day: '2026-12-02', bytes: 35 }]);
    expect([usageName('a'), usageName('a', 'default'), usageName('a', 'eu')]).toEqual(['a', 'a', 'eu_a']);
  });
  it('writes and explains lifecycle rules', () => {
    const rule = lifecycleRule('Old logs', 'logs/', 'delete', 30);
    expect(rule).toEqual({ id: 'Old logs', enabled: true, conditions: { prefix: 'logs/' }, deleteObjectsTransition: { condition: { type: 'Age', maxAge: 2_592_000 } } });
    expect(lifecycleEffects(rule)).toEqual(['Deletes files after 30 days']);
    expect(lifecycleEffects(lifecycleRule('x', '', 'archive', 1))).toEqual(['Moves files to infrequent access after 1 day']);
    expect(lifecycleEffects({ ...rule, deleteObjectsTransition: { condition: { type: 'Date', date: '2027-01-01T00:00:00Z' } } })).toEqual(['Deletes files on 2027-01-01']);
    expect([span(5400), span(3600), span(61)]).toEqual(['90 minutes', '1 hour', '61 seconds']);
    expect(lockText({ id: 'x', enabled: true, condition: { type: 'Age', maxAgeSeconds: 86_400 } })).toBe('For 1 day after upload');
  });
  it('reads CORS rules in both notations and explains mistakes', () => {
    expect(readCors(JSON.stringify(CORS_STARTER))).toEqual(CORS_STARTER);
    expect(readCors(JSON.stringify({ rules: CORS_STARTER }))).toEqual(CORS_STARTER);
    expect(readCors('[{"AllowedOrigins":["*"],"AllowedMethods":["GET"],"MaxAgeSeconds":0}]')).toEqual([{ allowed: { origins: ['*'], methods: ['GET'] }, maxAgeSeconds: 0 }]);
    for (const [text, problem] of [['{', /valid JSON/], ['5', /list of rules/], ['[]', /at least one rule/], ['[{}]', /Rule 1: list at least one origin/], ['[{"allowed":{"origins":["example.com"],"methods":["GET"]}}]', /scheme and a host/], ['[{"allowed":{"origins":["*"],"methods":["PATCH"]}}]', /"PATCH" is not one of/]] as const) expect(() => readCors(text)).toThrow(problem);
  });
});

describe('KV', () => {
  it('shows changes that Cloudflare does not list yet, until the list is newer', () => {
    const list = [{ name: 'a' }, { name: 'b' }], changes = new Map([['a', { at: 1000, key: null }], ['c', { at: 1000, key: { name: 'c' } }]]);
    expect(withChanges(list, changes, '', 2000).map((k) => k.name)).toEqual(['b', 'c']);
    expect(withChanges(list, changes, 'b', 2000).map((k) => k.name)).toEqual(['b']);
    expect(withChanges(list, changes, '', 62_000)).toBe(list);
  });
  it('turns the chosen expiry into parameters', () => {
    const input = { amount: '', unit: '3600', date: '' };
    expect(expiryQuery('keep', input, 99)).toEqual({ expiration: 99 });
    expect(expiryQuery('keep', input, undefined)).toEqual({});
    expect(expiryQuery('never', input, 99)).toEqual({});
    expect(expiryQuery('after', { ...input, amount: '1.5' }, 99)).toEqual({ expiration_ttl: 5400 });
    for (const amount of ['', '0.001', '-1', 'x']) expect(expiryQuery('after', { ...input, amount }, 99)).toBeTypeOf('string');
    expect(expiryQuery('at', { ...input, date: '1970-01-01T00:10:00Z' }, 99, 0)).toEqual({ expiration: 600 });
    expect(expiryQuery('at', { ...input, date: '1970-01-01T00:00:30Z' }, 99, 0)).toBeTypeOf('string');
  });
  it('keeps the line ends of the stored value', () => {
    expect(keepLineEnds('a\nb', 'x\r\ny')).toBe('a\r\nb');
    expect(keepLineEnds('a\nb', 'x\r\ny\n')).toBe('a\nb');
  });
  it('only formats JSON that survives it', () => {
    expect(prettyJson('{"a": 1}')).toBe('{\n  "a": 1\n}');
    for (const text of ['{\n  "a": 1\n}', '{"id":12345678901234567890}', '{"a":1,"a":2}', 'text', '5', '{"a":1.0}']) expect(prettyJson(text)).toBeNull();
  });
});

describe('D1', () => {
  it('tells lookups from pragmas that change something', () => {
    expect(changesData('PRAGMA table_xinfo("t"); PRAGMA index_list("t")')).toBe(false);
    expect(changesData('PRAGMA foreign_keys(0)')).toBe(true);
    expect(changesData(describeTable('it\'s "odd"'))).toBe(false);
  });
  it('quotes names in its own statements', () => {
    expect(pageOf('a"b', 0, 50)).toBe('SELECT * FROM "a""b" LIMIT 51');
    expect(pageOf('t', 2, 50)).toBe('SELECT * FROM "t" LIMIT 51 OFFSET 100');
    expect(describeTable("it's")).toContain("tbl_name = 'it''s'");
  });
  it('reads the shape of a table', () => {
    const answer = (columns: string[], rows: unknown[][]) => ({ results: { columns, rows } });
    const shape = readShape([
      answer(['cid', 'name', 'type', 'notnull', 'dflt_value', 'pk', 'hidden'], [[0, 'id', 'INTEGER', 0, null, 1, 0], [1, 'secret', '', 0, null, 0, 1], [2, 'total', 'REAL', 1, '0', 0, 2]]),
      answer(['seq', 'name', 'unique', 'origin', 'partial'], [[0, 'i', 1, 'u', 0]]),
      answer(['id', 'seq', 'table', 'from', 'to', 'on_update', 'on_delete', 'match'], [[0, 0, 'users', 'user_id', null, '', 'CASCADE', '']]),
      answer(['type', 'name', 'sql'], [['table', 't', 'CREATE TABLE t (id)'], ['index', 'auto', null]]),
    ]);
    expect(shape.columns).toEqual([
      { name: 'id', type: 'INTEGER', required: false, fallback: null, key: true, generated: false },
      { name: 'total', type: 'REAL', required: true, fallback: '0', key: false, generated: true },
    ]);
    expect(shape.indexes).toEqual([{ name: 'i', unique: true, from: 'unique' }]);
    expect(shape.references).toEqual([{ column: 'user_id', table: 'users', target: '', onDelete: 'CASCADE' }]);
    expect(shape.sql).toBe('CREATE TABLE t (id);');
  });
});

describe('Pages', () => {
  const project = { build_config: { build_command: 'a', web_analytics_tag: 't' }, deployment_configs: { production: { wrangler_config_hash: 'h', env_vars: {} }, preview: { env_vars: {} } } } as unknown as PagesDetail;
  it('sends only the changed variables, and never an empty secret', () => {
    expect(varsPatch(project, 'preview', { A: null, B: { type: 'plain_text', value: '' } })).toEqual({ deployment_configs: { preview: { env_vars: { A: null, B: { type: 'plain_text', value: '' } } } } });
    expect(varsPatch(project, 'production', { A: null })).toEqual({ deployment_configs: { production: { env_vars: { A: null }, wrangler_config_hash: 'h' } } });
    expect(() => varsPatch(project, 'production', { KEY: { type: 'secret_text', value: '' } })).toThrow('KEY');
  });
  it('keeps build settings that are not shown', () => expect(buildPatch(project, { build_command: 'b' })).toEqual({ build_config: { build_command: 'b', web_analytics_tag: 't' } }));
  it('reads .env files', () => {
    expect(parseEnv('# note\r\nA=1\r\nexport B = "two words" # why\nC=\'#raw $x\'\nD=x#y # z\nE=\nF="a\\nb \\"q\\""\n')).toEqual({ vars: { A: '1', B: 'two words', C: '#raw $x', D: 'x#y', E: '', F: 'a\nb "q"' }, bad: [] });
    expect(parseEnv('no value here\n1A=2').bad).toEqual(['no value here', '1A']);
  });
  it('calls a deployment finished only after its deploy stage', () => {
    const state = (name: string, status: string) => deploymentState({ latest_stage: { name, status } });
    expect([state('build', 'success'), state('deploy', 'success'), state('queued', 'idle'), state('build', 'failure')]).toEqual(['building', 'success', 'queued', 'failure']);
  });
});
