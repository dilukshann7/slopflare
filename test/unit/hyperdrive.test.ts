import { describe, expect, it } from 'vitest';
import { cacheProblem, checkOf, limitProblem, originChange, originDraft, originProblem, tlsBody, tlsDraft, tlsProblem, type Origin } from '../../src/renderer/src/lib/hyperdrive';

const here: Origin = { scheme: 'postgres', host: 'db.example.com', port: 5432, database: 'shop', user: 'app' };
const behind: Origin = { scheme: 'mysql', host: 'db.internal.example.net', database: 'shop', user: 'app', access_client_id: 'abc.access' };
const vpc: Origin = { scheme: 'postgresql', service_id: 'service-1', database: 'shop', user: 'app' };

describe('the database of a connection', () => {
  it('sends nothing if nothing changed, so the password cannot get lost', () => {
    for (const o of [here, behind, vpc]) { expect(originChange(originDraft(o), o)).toBeNull(); expect(originProblem(originDraft(o), o)).toBeNull(); }
  });
  it('sends only what is different', () => {
    expect(originChange({ ...originDraft(here), password: ' new ' }, here)).toEqual({ password: ' new ' });
    expect(originChange({ ...originDraft(here), user: 'reader ' }, here)).toEqual({ user: 'reader' });
  });
  it('sends a place as a whole', () => {
    expect(originChange({ ...originDraft(here), port: '5433' }, here)).toEqual({ host: 'db.example.com', port: 5433 });
    expect(originChange({ ...originDraft(here), way: 'vpc', service: 's' }, here)).toEqual({ service_id: 's' });
    expect(originChange({ ...originDraft(behind), clientSecret: 'x' }, behind)).toEqual({ host: 'db.internal.example.net', access_client_id: 'abc.access', access_client_secret: 'x' });
    expect(originChange({ ...originDraft(behind), way: 'public', host: 'db.example.com' }, behind)).toEqual({ host: 'db.example.com', port: 3306 });
  });
  it('asks for the secret of a tunnel only if Cloudflare needs it', () => {
    expect(originProblem({ ...originDraft(behind), password: 'x' }, behind)).toBeNull();
    expect(originProblem({ ...originDraft(behind), host: 'other.example.net' }, behind)).toMatch(/Client Secret again/);
    expect(originProblem({ ...originDraft(here), way: 'tunnel' }, here)).toMatch(/Client ID/);
  });
  it('refuses hosts that cannot work', () => {
    const with_ = (host: string) => originProblem({ ...originDraft(here), host }, here);
    expect(['', 'postgres://db.example.com', 'db.example.com:5432', 'user@db.example.com', 'db.example.com/shop'].map((h) => !!with_(h))).toEqual([true, true, true, true, true]);
    expect(['10.0.0.4', '192.168.1.2', '172.20.0.1', 'localhost', '::1', '127.0.0.1'].map((h) => /tunnel or a service/.test(with_(h) ?? ''))).toEqual(Array(6).fill(true));
    expect(['203.0.113.4', '172.64.0.1', '2001:db8::5', 'fd.example.com', 'localhost.example.com'].map(with_)).toEqual(Array(5).fill(null));
    expect(['0', '65536', 'x', ''].map((port) => !!originProblem({ ...originDraft(here), port }, here))).toEqual([true, true, true, true]);
  });
});

describe('encryption', () => {
  it('uses the words of the database', () => {
    expect(tlsBody({ check: 'full', ca: 'ca-1', client: '' }, 'mysql')).toEqual({ sslmode: 'VERIFY_IDENTITY', ca_certificate_id: 'ca-1' });
    expect(tlsBody({ check: 'ca', ca: 'ca-1', client: 'c' }, 'postgres')).toEqual({ sslmode: 'verify-ca', ca_certificate_id: 'ca-1', mtls_certificate_id: 'c' });
    expect([checkOf('VERIFY_CA'), checkOf('verify-full'), checkOf(undefined)]).toEqual(['ca', 'full', 'require']);
  });
  it('sends no authority without a check, and asks for one with it', () => {
    expect(tlsBody({ check: 'require', ca: 'ca-1', client: '' }, 'postgres')).toEqual({ sslmode: 'require' });
    expect([tlsProblem(tlsDraft({ sslmode: 'verify-ca' })), tlsProblem(tlsDraft())].map(Boolean)).toEqual([true, false]);
  });
});

it('checks times and limits', () => {
  expect([cacheProblem('60', '0'), cacheProblem('0', '15'), cacheProblem('3601', '15'), cacheProblem('60', '')].map(Boolean)).toEqual([false, true, true, true]);
  expect([limitProblem('5'), limitProblem('4'), limitProblem(''), limitProblem('6.5')].map(Boolean)).toEqual([false, true, true, true]);
});
