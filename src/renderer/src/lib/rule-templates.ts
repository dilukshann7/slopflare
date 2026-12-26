/** Starting points for security rules. Whoever takes one looks at it in the form first, because paths and countries differ from site to site. */
import type { Form } from './resource';
import type { Groups } from './rules';

/** What the form of a new rule begins with. */
export interface RuleStart {
  /** Either the conditions, or an expression. */
  groups?: Groups;
  expression?: string;
  form?: Form;
  name?: string;
}
export interface RuleTemplate extends RuleStart {
  title: string;
  about: string;
  /** What to look at before saving. */
  note: string;
}

const PATH = 'http.request.uri.path', COUNTRY = 'ip.src.country';

export const TEMPLATES: Record<string, RuleTemplate[]> = {
  waf: [
    { title: 'Protect a sign-in page', about: 'Visitors have to pass a quick check before they can sign in. Most people do not notice it.', note: 'Change the path to the one of your sign-in page. Apps that sign in without a browser cannot pass the check.', name: 'Check visitors of the sign-in page', groups: [[{ field: PATH, op: 'eq', values: ['/login'] }]], form: { action: 'managed_challenge' } },
    { title: 'Open the admin area only for some countries', about: 'Requests to the admin pages from all other countries are blocked.', note: 'Change the path, and add every country that you work from. If yours is missing, you lock yourself out of these pages.', name: 'Admin area only from our countries', groups: [[{ field: PATH, op: 'starts', values: ['/admin'] }, { field: COUNTRY, op: '!in', values: [] }]], form: { action: 'block' } },
    { title: 'Check visitors from some countries', about: 'For countries from which you get many attacks, but also real visitors.', note: 'Choose the countries. To keep all of their visitors out, change the action to “Block”.', name: 'Check visitors from some countries', groups: [[{ field: COUNTRY, op: 'in', values: [] }]], form: { action: 'managed_challenge' } },
    { title: 'Block typical targets of attacks', about: 'Programs that look for weak spots ask for files that most sites do not have.', note: 'Remove the paths that your site uses. A site with WordPress needs /wp-login.php.', name: 'Block typical targets of attacks', groups: [[{ field: PATH, op: 'in', values: ['/wp-login.php', '/xmlrpc.php', '/.env', '/.git/config', '/phpmyadmin/'] }]], form: { action: 'block' } },
    { title: 'Let your own address through', about: 'Requests from your office or your monitoring skip the other custom rules, rate limits and managed rules.', note: 'Enter your address, and move this rule to the top of the list: it only skips the rules below it.', name: 'Let our own address through', groups: [[{ field: 'ip.src', op: 'in', values: [] }]], form: { action: 'skip', skip: ['ruleset', 'http_ratelimit', 'http_request_firewall_managed'] } },
    { title: 'Let known good bots through', about: 'Search engines and other bots that Cloudflare knows skip the other custom rules.', note: 'Move this rule to the top of the list: it only skips the rules below it.', name: 'Let known good bots through', groups: [[{ field: 'cf.client.bot', op: 'yes', values: [] }]], form: { action: 'skip', skip: ['ruleset'] } },
  ],
  limits: [
    { title: 'Slow down guessing of passwords', about: 'Whoever tries to sign in too often from one address is blocked for a while.', note: 'Change the path to the one that your sign-in form sends to. Many people can share one address, for example in an office.', name: 'Slow down guessing of passwords', groups: [[{ field: PATH, op: 'eq', values: ['/login'] }]], form: { 'ratelimit.requests_per_period': '5', 'ratelimit.period': '10', action: 'block' } },
    { title: 'Protect a form from spam', about: 'A contact form or a sign-up needs only a few requests from one visitor.', note: 'Change the path to the one that your form sends to.', name: 'Protect the contact form', groups: [[{ field: PATH, op: 'eq', values: ['/contact'] }]], form: { 'ratelimit.requests_per_period': '3', 'ratelimit.period': '10', action: 'block' } },
    { title: 'Limit an API', about: 'No single address can keep your API busy.', note: 'Change the path, and set the limit well above what your own app needs.', name: 'Limit the API', groups: [[{ field: PATH, op: 'starts', values: ['/api/'] }]], form: { 'ratelimit.requests_per_period': '100', 'ratelimit.period': '10', action: 'block' } },
  ],
};
