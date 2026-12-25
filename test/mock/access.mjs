/** Made-up block pages and tags of Zero Trust. */
import { createHash } from 'node:crypto';

const uuid = (seed) => createHash('md5').update(`access ${seed}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

const sheet = (title, text) => `<!doctype html>
<html lang="en">
  <head>
    <title>${title}</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-content: center; padding: 2rem; font-family: Georgia, serif; background: #17324d; color: #f4efe6; text-align: center; }
      h1 { font-weight: 400; font-size: 2rem; }
      a { color: #ffd27a; }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    ${text}
  </body>
</html>
`;
export const PAGE = { staff: uuid('page staff'), country: uuid('page country'), old: uuid('page old'), login: uuid('page login') };
const page = (key, name, type, days, custom_html, contract_version) => ({ uid: PAGE[key], name, type, custom_html, created_at: ago(days * 3), updated_at: ago(days), ...(contract_version ? { contract_version } : {}) });
export const PAGES = [
  page('staff', 'Ask the platform team', 'identity_denied', 12, sheet('This one is not for you yet', '<p>{{ user.email }} has no access to {{ app.name }}.</p>\n    <p>Ask in the <a href="https://chat.example.com/platform">platform channel</a>. {% if ray_id %}Your number is {{ ray_id }}.{% endif %}</p>'), 2),
  page('country', 'Not available in your country or on this device', 'forbidden', 40, sheet('Not from here', '<p>{{ app.name }} opens only from the countries where we work, and only on devices that the company looks after.</p>'), 2),
  page('old', 'Old page of the intranet', 'identity_denied', 800, '<h1>Access denied</h1><p>Please call the help desk.</p>'),
  page('login', 'Company sign-in', 'login', 5, sheet('Sign in to {{ app_name }}', '<cf-access-authbox></cf-access-authbox>'), 2),
];

export const TAGS = ['Engineering', 'Human Resources', 'Finance', 'Trial 2025'].map((name, i) => ({ name, created_at: ago(190 - i * 30), updated_at: ago(190 - i * 30) }));

export const ORGANIZATION = {
  name: 'Acme', auth_domain: 'acme-lab.cloudflareaccess.com', session_duration: '24h', auto_redirect_to_identity: false, is_ui_read_only: false,
  login_design: { header_text: 'Sign in to Acme', footer_text: 'Problems? Write to it@example.com', background_color: '#17324d', text_color: '#f4efe6', logo_path: 'https://example.com/logo.png' },
  custom_pages: { forbidden: PAGE.country }, created_at: ago(300), updated_at: ago(12),
};
export const KEYS = { days_until_next_rotation: 17, key_rotation_interval_days: 42, last_key_rotation_at: ago(25), enable_post_quantum_keys: false };
