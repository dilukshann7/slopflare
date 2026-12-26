/** Pages of Cloudflare that a domain can replace by its own: blocks, challenges and errors. */
export interface CustomPage {
  id: string;
  description?: string;
  state?: 'default' | 'customized';
  url?: string | null;
  required_tokens?: string[] | null;
  created_on?: string | null;
  modified_on?: string | null;
}
type Group = 'errors' | 'blocks' | 'challenges' | 'others';
const PAGES: Record<string, [group: Group, title: string, about: string]> = {
  '500_errors': ['errors', 'Your server fails', 'Status codes from 500 to 599, when your server cannot be reached or gives no answer.'],
  '1000_errors': ['errors', 'Cloudflare cannot answer', 'Errors from 1000 on, such as a DNS record that leads nowhere.'],
  waf_block: ['blocks', 'Blocked by a rule', 'After the action “Block” of a security rule.'],
  ip_block: ['blocks', 'Blocked address or country', 'After an IP access rule.'],
  ratelimit_block: ['blocks', 'Too many requests', 'After a rate limit.'],
  managed_challenge: ['challenges', 'Managed challenge', 'Also shown in under attack mode.'],
  country_challenge: ['challenges', 'Challenge by address or country', 'After an IP access rule.'],
  waf_challenge: ['challenges', 'Challenge of a rule', 'An interactive check after a security rule.'],
  basic_challenge: ['challenges', 'Interactive challenge', 'A check with a click.'],
  under_attack: ['challenges', 'JavaScript challenge', 'A check that runs by itself.'],
};
export const GROUPS: [Group, string][] = [['errors', 'Errors'], ['blocks', 'Visitors who are stopped'], ['challenges', 'Checks before a visitor may go on'], ['others', 'Others']];
export const groupOf = (page: CustomPage): Group => PAGES[page.id]?.[0] ?? 'others';
export const titleOf = (page: CustomPage) => PAGES[page.id]?.[1] ?? page.description ?? page.id;
export const aboutOf = (page: CustomPage) => PAGES[page.id]?.[2] ?? '';

/** Cloudflare loads the page once, from outside. */
export function addressProblem(address: string): string | null {
  let url: URL;
  try { url = new URL(address.trim()); } catch { return 'Enter the whole address of the page, such as https://example.com/errors/500.html.'; }
  if (!/^https?:$/.test(url.protocol)) return 'The address must start with https:// or http://.';
  if (/^(localhost|127\.|10\.|192\.168\.|\[?::1)/i.test(url.hostname) || !url.hostname.includes('.')) return 'Cloudflare can only copy a page that everybody can open.';
  return url.href.length > 2048 ? 'This address is too long.' : null;
}
/** The smallest page that Cloudflare takes. */
export const starter = ({ required_tokens: tokens }: CustomPage) => `<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8">\n    <title>We will be right back</title>\n  </head>\n  <body>\n${(tokens ?? []).map((t) => `    ${t}\n`).join('')}  </body>\n</html>\n`;
