// Files from the computer: videos for Stream, and sites for Pages projects without a repository.
// Its name puts it before storage.mjs, which answers for the other Pages projects.

const LOGIN = `mock.${Buffer.from(JSON.stringify({ exp: 4_102_444_800, max_file_count_allowed: 20_000 })).toString('base64url')}.login`;
const NOW = () => new Date().toISOString();
const parse = (raw, headers) => new Response(raw, { headers: { 'content-type': headers['content-type'] } }).formData();

export default async function ({ is, A, body, raw, headers, method, q, db, ok, fail, paged, res, hex }) {
  const state = (db.uploads ??= { assets: new Set(), sites: {}, parts: {}, count: 0 });
  /** A test sets this to see an upload on its way. */
  const slow = () => new Promise((done) => setTimeout(done, db.uploadDelay ?? 0));
  let m;

  /* ---------- Stream ---------- */
  const newVideo = (name, size, status) => {
    const uid = hex(`upload ${++state.count}`);
    const row = { uid, meta: name ? { name } : {}, status: { state: status }, size, duration: -1, created: NOW(), modified: NOW(), uploaded: NOW(), requireSignedURLs: false, allowedOrigins: [], preview: `https://customer-acme.stream.example.com/${uid}/watch` };
    db.products.get('stream')?.unshift(row);
    return row;
  };
  if (is(`POST ${A}/stream`) && headers['tus-resumable']) {
    const name = Buffer.from(headers['upload-metadata'].split(' ')[1], 'base64').toString();
    if (name.startsWith('refused')) return fail(413, 10011, 'You have used all of your stored minutes. Buy more minutes or delete videos.'), true;
    const row = newVideo(name, Number(headers['upload-length']), 'pendingupload');
    state.parts[row.uid] = { row, got: 0 };
    res.writeHead(201, { location: `http://${headers.host}/client/v4/accounts/${db.accounts[0].id}/stream/${row.uid}`, 'stream-media-id': row.uid, 'tus-resumable': '1.0.0' }).end();
    return true;
  }
  if (is(`POST ${A}/stream`)) {
    const file = (await parse(raw, headers)).get('file');
    // Cloudflare may insist on a length, which a file that is read while it is sent does not have.
    if (file.name.startsWith('resumable') || file.name.startsWith('refused')) { res.writeHead(411).end(); return true; }
    await slow();
    return ok(newVideo('', file.size, 'queued')), true;
  }
  if ((m = is(`(PATCH|HEAD) ${A}/stream/(\\w+)`))) {
    const upload = state.parts[m[3]];
    if (!upload) { res.writeHead(404).end(); return true; }
    await slow();
    if (method === 'PATCH') {
      if (Number(headers['upload-offset']) !== upload.got) { res.writeHead(409).end(); return true; }
      upload.got += raw.length;
      if (upload.got === upload.row.size) upload.row.status.state = 'queued';
    }
    res.writeHead(method === 'PATCH' ? 204 : 200, { 'upload-offset': upload.got, 'tus-resumable': '1.0.0' }).end();
    return true;
  }

  /* ---------- Pages ---------- */
  if (is(`GET ${A}/pages/projects/[\\w-]+/upload-token`)) return ok({ jwt: LOGIN }), true;
  if (is('POST /pages/assets/check-missing')) return ok(body.hashes.filter((h) => !state.assets.has(h))), true;
  if (is('POST /pages/assets/upload')) {
    await slow();
    for (const { key } of body) state.assets.add(key);
    return ok(null), true;
  }
  if (is('POST /pages/assets/upsert-hashes')) return ok(null), true;

  const DEP = `${A}/pages/projects/([\\w-]+)/deployments`;
  const own = is(`\\w+ ${DEP}(/.*)?`);
  const project = own && db.projects?.find((p) => p.name === own[2]);
  if (!project || project.source) return false;
  const list = (state.sites[project.name] ??= []);
  if (is(`GET ${DEP}`)) return paged(list.filter((d) => !q.get('env') || d.environment === q.get('env'))), true;
  if (is(`POST ${DEP}`)) {
    const form = await parse(raw, headers);
    const manifest = JSON.parse(form.get('manifest') ?? 'null');
    if (!manifest || Object.values(manifest).some((hash) => !state.assets.has(hash))) return fail(400, 8000028, 'The manifest names files that were not uploaded.'), true;
    await slow();
    const branch = form.get('branch') ?? project.production_branch, production = branch === project.production_branch;
    const id = `${hex(`site ${++state.count}`).slice(0, 8)}-0000-4000-8000-000000000000`;
    const made = {
      id, short_id: id.slice(0, 8), project_name: project.name, environment: production ? 'production' : 'preview', url: `https://${id.slice(0, 8)}.${project.subdomain}`, created_on: NOW(),
      aliases: production ? [] : [`https://${branch}.${project.subdomain}`], latest_stage: { name: 'queued', status: 'active' }, files: manifest,
      deployment_trigger: { type: 'ad_hoc', metadata: { branch, commit_hash: '', commit_message: form.get('commit_message') ?? '' } },
    };
    list.unshift(made);
    return ok(made), true;
  }
  const one = is(`(GET|DELETE) ${DEP}/([\\w-]+)`);
  if (one) {
    const found = list.find((d) => d.id === one[4]);
    if (!found) return fail(404, 8000009, 'Deployment not found'), true;
    if (method === 'DELETE') { state.sites[project.name] = list.filter((d) => d !== found); return ok(null), true; }
    found.latest_stage = { name: 'deploy', status: 'success' };
    project.latest_deployment = found;
    if (found.environment === 'production') project.canonical_deployment = found;
    return ok(found), true;
  }
  if (is(`GET ${DEP}/[\\w-]+/history/logs`)) return ok({ total: 0, data: [] }), true;
  return false;
}
