/** More lists of Zero Trust: labels for applications, and the pages that Access shows to people who are blocked. */
import type { Resource, Row } from '../lib/resource.ts';

const APPS = 'Access: Apps and Policies';
export const PAGES = 'Access: Custom Pages';
const used = (n: number) => (n === 1 ? 'One application has' : `${n.toLocaleString('en-US')} applications have`);

/** Cloudflare allows letters and digits, and its own example has a space. */
export const tagProblem = (name: string) => (/^[\p{L}\p{N}]+( [\p{L}\p{N}]+)*$/u.test(name) && name.length <= 35 ? null : 'Use up to 35 letters and digits. Spaces between words are fine.');

export const accessTags: Resource = {
  id: 'tags', title: 'Tags', noun: 'tag', about: 'Tags sort your applications. People can filter their app launcher by them.', path: 'access/tags', perPage: 100, key: 'name', name: 'name', needs: APPS,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Applications', path: 'app_count', as: 'num' }, { label: 'Created', path: 'created_at', as: 'date' }],
  fields: [{ path: 'name', label: 'Name', placeholder: 'Human Resources', hint: 'Up to 35 letters and digits.' }],
  create: {
    note: 'Then open an application and choose Appearance to give it this tag.',
    prepare: (body) => {
      const problem = tagProblem(body.name);
      if (problem) throw new Error(problem);
      return body;
    },
  },
  remove: { warning: (r) => (r.app_count ? `${used(r.app_count)} this tag and will lose it. Nobody loses access.` : 'No application has this tag.') },
};

export const PAGE_KINDS: Record<string, string> = { identity_denied: 'Blocked after sign-in', forbidden: 'Blocked without sign-in', login: 'Sign-in page', interstitial: 'Command line approval' };
export const blockPages: Resource = {
  id: 'block-pages', title: 'Block pages', noun: 'page', about: 'People see a block page when Access does not let them in. Your own page can say whom to ask.', path: 'access/custom_pages', perPage: 100, key: 'uid', name: 'name', needs: PAGES, opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Shown when', path: 'type', labels: PAGE_KINDS }, { label: 'Applications', path: 'app_count', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
};

const hostname = /^(\*\.)?[a-z\d]([a-z\d-]*[a-z\d])?(\.[a-z\d]([a-z\d-]*[a-z\d])?)+$/i;
/** Only certificates in PEM form, and never the key that belongs to one. */
function certificateBody(body: Row, { row }: { row?: Row }): Row {
  const text = String(body.certificate ?? '').trim();
  if (/PRIVATE KEY/.test(text)) throw new Error('This has a private key in it. Paste only the certificate of the authority, and keep the key to yourself.');
  if (!row && !/^-----BEGIN CERTIFICATE-----[^]+-----END CERTIFICATE-----$/.test(text)) throw new Error('Paste the certificate as text, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----.');
  const wrong = ((body.associated_hostnames ?? []) as string[]).find((h) => !hostname.test(h) && !row?.associated_hostnames?.includes(h));
  if (wrong) throw new Error(`“${wrong}” is not a hostname, such as api.example.com.`);
  // Cloudflare needs the list also when the last hostname was taken out.
  return { ...body, ...(row ? { associated_hostnames: body.associated_hostnames ?? [] } : {}) };
}
export const accessCertificates: Resource = {
  id: 'certificates', title: 'Client certificates', noun: 'authority', about: 'Add the authority that signs the certificates of your devices or programs. A policy with “Valid client certificate” then lets them in.', path: 'access/certificates', perPage: 50, key: 'id', name: 'name', needs: 'Access: Mutual TLS Certificates',
  columns: [{ label: 'Name', path: 'name', sub: 'fingerprint' }, { label: 'Counts for', path: 'associated_hostnames', as: 'list' }, { label: 'Expires', path: 'expires_on', as: 'date', expires: true }, { label: 'Changed', path: 'updated_at', as: 'date' }],
  fields: [
    { path: 'name', label: 'Name', placeholder: 'Company devices' },
    { path: 'certificate', label: 'Certificate of the authority', type: 'area', placeholder: '-----BEGIN CERTIFICATE-----', on: 'create', hint: 'If another authority stands between it and your devices, paste both, one below the other. No private key.' },
    { path: 'associated_hostnames', label: 'Counts for these hostnames', type: 'lines', optional: true, placeholder: 'api.example.com', hint: 'One per line, without a path. They have to be on a domain of this account.' },
  ],
  create: { label: 'Add authority', note: 'This alone lets nobody in and keeps nobody out. Afterwards, add a policy with “Valid client certificate” to the application.', prepare: certificateBody },
  edit: { method: 'PUT', keep: ['associated_hostnames', 'name'], prepare: certificateBody, confirm: (body, row) => { const gone = ((row?.associated_hostnames ?? []) as string[]).filter((h) => !body.associated_hostnames.includes(h)); return gone.length ? `Devices and programs with a certificate of this authority no longer get into ${gone.join(', ')} with it.` : undefined; } },
  // Cloudflare refuses to delete one that still counts for a hostname.
  remove: { warning: 'You need the certificate again to add this authority another time.', when: (r) => !r.associated_hostnames?.length },
  offer: { title: 'Client certificates need a paid plan', text: 'Cloudflare has them in the paid plans of Zero Trust. Service tokens do something similar on every plan.' },
};
