import { describe, expect, it } from 'vitest';
import { EMPTY_SOURCE, eventProblem, eventRule, eventsText, movedSoFar, rcloneConfig, s3Address, sourceBody, sourceProblem, type SourceDraft } from '../../src/renderer/src/lib/r2-settings';

it('knows the S3 address of each jurisdiction', () => {
  expect(['default', 'eu', 'us', 'fedramp', 'fedramp-high'].map((j) => s3Address('abc', j))).toEqual(['https://abc.r2.cloudflarestorage.com', 'https://abc.eu.r2.cloudflarestorage.com', 'https://abc.us.r2.cloudflarestorage.com', 'https://abc.fedramp.r2.cloudflarestorage.com', undefined]);
  expect(rcloneConfig('https://abc.r2.cloudflarestorage.com')).toContain('endpoint = https://abc.r2.cloudflarestorage.com');
});

describe('event notifications', () => {
  const draft = { queue: 'q', added: true, removed: true, prefix: '', suffix: '.jpg', description: ' Thumbnails ' };
  it('send only what was filled in', () => {
    expect(eventRule(draft)).toEqual({ actions: ['PutObject', 'CopyObject', 'CompleteMultipartUpload', 'DeleteObject', 'LifecycleDeletion'], suffix: '.jpg', description: 'Thumbnails' });
    expect([eventProblem(draft), eventProblem({ ...draft, queue: '' }), eventProblem({ ...draft, added: false, removed: false })].map(Boolean)).toEqual([false, true, true]);
  });
  it('say in words what a rule waits for', () => {
    expect(eventsText(eventRule(draft).actions)).toBe('File added or replaced, deleted');
    expect(eventsText(['PutObject', 'LifecycleDeletion', 'NewEvent'])).toBe('File uploaded, deleted by a lifecycle rule, NewEvent');
  });
});

describe('moving files on demand', () => {
  const r2 = { r2KeyId: 'r2-id ', r2Secret: 'r2-secret' }, key = { keyId: 'id', secret: 's' };
  const drafts: SourceDraft[] = [
    { ...EMPTY_SOURCE, ...r2, ...key, provider: 'aws', bucket: 'photos.example', region: 'eu-central-1' },
    { ...EMPTY_SOURCE, ...r2, ...key, provider: 's3', url: 'https://s3.example.com/photos' },
    { ...EMPTY_SOURCE, ...r2, provider: 'gcs', bucket: 'photos', email: 'reader@project.example.com', privateKey: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n' },
    { ...EMPTY_SOURCE, ...r2, provider: 'azure', storageAccount: 'photos1', bucket: 'my-files', secret: '?sv=1', sas: true },
  ];
  it('takes each kind of source', () => {
    expect(drafts.map(sourceProblem)).toEqual([null, null, null, null]);
    expect(drafts.map((d) => sourceBody(d).source)).toEqual([
      { provider: 'aws', bucket: 'photos.example', region: 'eu-central-1', accessKeyId: 'id', secretAccessKey: 's' },
      { provider: 's3', bucketUrl: 'https://s3.example.com/photos', accessKeyId: 'id', secretAccessKey: 's' },
      { provider: 'gcs', bucket: 'photos', clientEmail: 'reader@project.example.com', privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' },
      { provider: 'azure', accountName: 'photos1', container: 'my-files', sasToken: 'sv=1' },
    ]);
    expect(sourceBody(drafts[0]).destination).toEqual({ provider: 'r2', accessKeyId: 'r2-id', secretAccessKey: 'r2-secret' });
    expect(sourceBody({ ...drafts[3], sas: false, secret: 'k' }).source).toEqual({ provider: 'azure', accountName: 'photos1', container: 'my-files', accountKey: 'k' });
  });
  it('finds what is missing or wrong', () => {
    const wrong = (at: number, change: Partial<SourceDraft>) => sourceProblem({ ...drafts[at], ...change });
    expect([wrong(0, { bucket: 'https://x' }), wrong(0, { bucket: 'a..b' }), wrong(0, { region: 'Frankfurt' }), wrong(0, { secret: ' ' }), wrong(0, { r2Secret: '' })].every(Boolean)).toBe(true);
    for (const url of ['http://s3.example.com/x', 'https://a:b@s3.example.com', 'https://s3.example.com/?x=1', 'https://localhost/x', 'https://nas.local/x', 'https://10.0.0.1/x', 'https://abc.r2.cloudflarestorage.com/x', 'photos']) expect(wrong(1, { url }), url).toBeTruthy();
    expect([wrong(2, { email: 'reader' }), wrong(2, { privateKey: 'abc' }), wrong(3, { storageAccount: 'My-Account' }), wrong(3, { bucket: 'a--b' })].every(Boolean)).toBe(true);
    expect(wrong(3, { bucket: '$web' })).toBeNull();
  });
  it('tells apart what R2 answered itself', () => {
    const g = (initiator: string, target: string, count: number, size = 0) => ({ count, sum: { size }, dimensions: { initiator, target } });
    expect(movedSoFar([g('eyeball', 'R2', 90), g('eyeball', 'upstream', 10, 500), g('Sippy', 'R2', 10, 450)])).toEqual({ own: 90, old: 10, copied: 450 });
  });
});
