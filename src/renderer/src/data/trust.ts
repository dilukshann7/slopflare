/** More lists of Zero Trust: labels for applications, and the pages that Access shows to people who are blocked. */
import type { Field, Resource, Row } from '../lib/resource.ts';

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
    note: 'Then open an application to give it this tag.',
    prepare: (body) => {
      const problem = tagProblem(body.name);
      if (problem) throw new Error(problem);
      return body;
    },
  },
  remove: { warning: (r) => (r.app_count ? `${used(r.app_count)} this tag and will lose it. Nobody loses access.` : 'No application has this tag.') },
};

const TAGGED = new Set(['self_hosted', 'saas', 'ssh', 'vnc', 'rdp', 'bookmark', 'mcp', 'mcp_portal']);
/** For the form of an application. */
export const APP_TAGS: Field = { path: 'tags', label: 'Tags', type: 'checks', optional: true, when: (f) => TAGGED.has(String(f.type)), from: { path: 'access/tags', value: 'name', label: 'name', perPage: 100 }, hint: 'Up to 25. Add new ones under Tags.' };
/** An empty list is sent only to take the last tag away. */
export const appTags = (body: Row, row?: Row) => {
  if ((body.tags?.length ?? 0) > 25) throw new Error('An application can have up to 25 tags.');
  return !body.tags && row?.tags?.length ? { ...body, tags: [] } : body;
};

export const PAGE_KINDS: Record<string, string> = { identity_denied: 'Blocked after sign-in', forbidden: 'Blocked without sign-in', login: 'Sign-in page', interstitial: 'Command line approval' };
export const blockPages: Resource = {
  id: 'block-pages', title: 'Block pages', noun: 'page', about: 'People see a block page when Access does not let them in. Your own page can say whom to ask.', path: 'access/custom_pages', perPage: 100, key: 'uid', name: 'name', needs: PAGES, opens: true,
  columns: [{ label: 'Name', path: 'name' }, { label: 'Shown when', path: 'type', labels: PAGE_KINDS }, { label: 'Applications', path: 'app_count', as: 'num' }, { label: 'Changed', path: 'updated_at', as: 'date' }],
};
