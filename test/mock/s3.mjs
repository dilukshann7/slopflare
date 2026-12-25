// A small stand-in for R2's S3 address. It checks every signature on its own, and refuses anything that carries a token.
import { createHash, createHmac } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const md5 = (data) => createHash('md5').update(data).digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();

/** The name under which a file is stored. R2 takes names that differ only in their Unicode form for the same one. */
export const storedAs = (objects, key) => (objects.has(key) ? key : [...objects.keys()].find((k) => k.normalize() === key.normalize()) ?? key);

/** Replaces a file, which then has the form of name that was used last. */
export function store(objects, key, data) {
  objects.delete(storedAs(objects, key));
  objects.set(key, data);
}

/** The names that begin like `prefix`, whatever form it has, each as it was uploaded. `flat` leaves out what is in folders, and names those. */
export function list(objects, prefix = '', flat = false) {
  const start = prefix.normalize(), keys = [], folders = new Map();
  for (const [whole, key] of [...objects.keys()].map((k) => [k.normalize(), k]).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!whole.startsWith(start)) continue;
    const end = flat ? whole.indexOf('/', start.length) : -1;
    if (end < 0) keys.push(key);
    else folders.set(whole.slice(0, end), `${key.split('/').slice(0, whole.slice(0, end).split('/').length).join('/')}/`);
  }
  return { keys, folders: [...folders.values()] };
}

/** Files that arrived in parts have a hash of the hashes of their parts. */
const parted = new WeakMap();
export const etagOf = (data) => parted.get(data) ?? md5(data);

const xml = (text) => String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/**
 * `tokens` gives the value of each token with its ID, `objects` holds the files, `encodings` their Content-Encoding, and `trouble` may answer a
 * request with an error: `{ status, code }`, or `'cut'` for a connection that breaks. `after: true` does the work first.
 */
export function createS3({ tokens, objects, trouble = () => undefined }) {
  const state = { uploads: new Map(), types: new Map(), encodings: new Map(), made: 0, page: 1000, least: 5 * 1024 * 1024, tokens, objects, trouble, handle };

  function wrongSignature(req, raw, path, query) {
    const said = req.headers.authorization?.match(/^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/auto\/s3\/aws4_request, SignedHeaders=([\w;-]+), Signature=([0-9a-f]{64})$/);
    if (!said) return [401, 'Unauthorized', 'The authorization header is missing or not a signature'];
    if (state.tokens().some(([token]) => [req.url, req.rawHeaders.join(), raw.length < 1e6 ? raw.toString('latin1') : ''].some((part) => part.includes(token) || part.includes(sha256(token))))) return [400, 'InvalidRequest', 'The token or its secret was sent'];
    const [, id, day, names, signature] = said, time = req.headers['x-amz-date'];
    const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
    if (!time.startsWith(day) || !(Math.abs(at - Date.now()) < 900_000)) return [403, 'RequestTimeTooSkewed', 'The difference between the request time and the server time is too large.'];
    const hash = req.headers['x-amz-content-sha256'];
    if (hash !== sha256(raw)) return [400, 'XAmzContentSHA256Mismatch', 'The provided hash does not match the body'];
    for (const needed of ['host', 'x-amz-date', 'x-amz-content-sha256', ...Object.keys(req.headers).filter((h) => h === 'content-type' || h === 'if-none-match')]) if (!names.split(';').includes(needed)) return [403, 'SignatureDoesNotMatch', `${needed} is not signed`];
    const canonical = [req.method, path, query.split('&').sort((a, b) => (a.split('=')[0] < b.split('=')[0] ? -1 : 1)).join('&'), ...names.split(';').map((n) => `${n}:${req.headers[n]}`), '', names, hash].join('\n');
    const known = state.tokens().filter(([, its]) => its === id);
    if (!known.length) return [401, 'Unauthorized', 'Unauthorized'];
    const toSign = ['AWS4-HMAC-SHA256', time, `${day}/auto/s3/aws4_request`, sha256(canonical)].join('\n');
    const right = ([token]) => hmac([day, 'auto', 's3', 'aws4_request'].reduce(hmac, `AWS4${sha256(token)}`), toSign).toString('hex');
    if (!known.some((one) => right(one) === signature)) return [403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.'];
  }

  function handle(req, raw, res) {
    const [path, query = ''] = req.url.split(/\?(.*)/s);
    const q = Object.fromEntries(new URLSearchParams(query));
    const answer = (status, body = '', headers = {}) => { res.writeHead(status, { 'content-type': 'application/xml', ...headers }); res.end(body); };
    const fail = (status, code, message = code) => answer(status, req.method === 'HEAD' ? '' : `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${xml(message)}</Message></Error>`);
    const wrong = wrongSignature(req, raw, path, query);
    if (wrong) return fail(...wrong);

    const [, bucket, rest] = path.match(/^\/(?:s3\/[^/]+\/)?([^/]+)(?:\/(.*))?$/s) ?? [];
    const key = rest === undefined ? undefined : decodeURIComponent(rest);
    const op = req.method === 'POST' ? ('uploads' in q ? 'begin' : 'complete') : req.method === 'DELETE' ? 'abort' : req.method === 'HEAD' ? 'head' : req.method === 'GET' ? (key === undefined ? 'list' : 'get') : 'uploadId' in q ? 'part' : 'put';
    const problem = state.trouble({ op, bucket, key, part: Number(q.partNumber), id: q.uploadId, req });
    const say = () => (problem === 'cut' || problem.cut ? res.destroy() : fail(problem.status, problem.code, problem.message));
    if (problem && !problem.after) return say();
    const give = problem ? say : answer;

    const upload = state.uploads.get(q.uploadId);
    if (['part', 'complete', 'abort'].includes(op) && (!upload || upload.key !== key)) return fail(404, 'NoSuchUpload', 'The specified multipart upload does not exist.');
    const { objects } = state;
    const taken = req.headers['if-none-match'] === '*' && objects.has(storedAs(objects, key));
    if (op === 'begin') {
      const id = `upload-${++state.made}`;
      state.uploads.set(id, { key, type: req.headers['content-type'], parts: new Map(), started: new Date().toISOString() });
      return give(200, `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${xml(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (op === 'part') {
      upload.parts.set(Number(q.partNumber), raw);
      return give(200, '', { etag: `"${md5(raw)}"` });
    }
    if (op === 'complete') {
      const said = [...raw.toString().matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>"?(\w+)"?<\/ETag><\/Part>/g)].map((m) => [Number(m[1]), m[2]]);
      const parts = said.map(([n]) => upload.parts.get(n));
      if (!parts.length || parts.some((p, i) => !p || md5(p) !== said[i][1])) return fail(400, 'InvalidPart', 'One or more of the specified parts could not be found.');
      if (parts.slice(0, -1).some((p) => p.length !== parts[0].length)) return fail(400, 'InvalidPart', 'All non-trailing parts must have the same length.');
      if (parts.slice(0, -1).some((p) => p.length < state.least)) return fail(400, 'EntityTooSmall', 'Your proposed upload is smaller than the minimum allowed object size.');
      state.uploads.delete(q.uploadId);
      if (taken) return fail(412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold.');
      const data = Buffer.concat(parts), etag = `${md5(Buffer.from(parts.map((p) => md5(p)).join(''), 'hex'))}-${parts.length}`;
      parted.set(data, etag);
      store(objects, key, data);
      state.types.set(key, upload.type);
      return give(200, `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${xml(key)}</Key><ETag>"${etag}"</ETag></CompleteMultipartUploadResult>`);
    }
    if (op === 'abort') { state.uploads.delete(q.uploadId); return give(204); }
    if (op === 'put') {
      if (taken) return fail(412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold.');
      store(objects, key, raw);
      state.types.set(key, req.headers['content-type']);
      return give(200, '', { etag: `"${md5(raw)}"` });
    }
    if (op === 'list') {
      const url = q['encoding-type'] === 'url' ? (text) => encodeURIComponent(text).replace(/%20/g, '+') : xml;
      const [marker, idMarker] = [q['key-marker'], q['upload-id-marker']];
      const all = [...state.uploads].map(([id, u]) => ({ id, ...u })).sort((a, b) => (a.key === b.key ? (a.id < b.id ? -1 : 1) : a.key < b.key ? -1 : 1)).filter((u) => !marker || u.key > marker || (u.key === marker && idMarker && u.id > idMarker));
      const shown = all.slice(0, state.page), last = shown.at(-1), more = all.length > shown.length;
      return give(200, `<?xml version="1.0" encoding="UTF-8"?><ListMultipartUploadsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${bucket}</Bucket>${q['encoding-type'] ? '<EncodingType>url</EncodingType>' : ''}<IsTruncated>${more}</IsTruncated>${more ? `<NextKeyMarker>${url(last.key)}</NextKeyMarker><NextUploadIdMarker>${last.id}</NextUploadIdMarker>` : ''}${shown.map((u) => `<Upload><Key>${url(u.key)}</Key><UploadId>${u.id}</UploadId><Initiated>${u.started}</Initiated><StorageClass>STANDARD</StorageClass></Upload>`).join('')}</ListMultipartUploadsResult>`);
    }
    const name = storedAs(objects, key);
    if (!objects.has(name)) return fail(404, 'NoSuchKey', 'The specified key does not exist.');
    const data = objects.get(name), encoding = state.encodings.get(name);
    return give(200, op === 'head' ? '' : data, { 'content-type': 'application/octet-stream', ...(encoding && { 'content-encoding': encoding }), 'content-length': Buffer.byteLength(data), etag: `"${etagOf(data)}"` });
  }
  return state;
}
