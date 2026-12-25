# Slopflare

An unofficial Windows desktop client for Cloudflare, built with Electron, React and TypeScript. It talks to Cloudflare's public API with a token that you create. It is not made or endorsed by Cloudflare.

## Start

```
npm install
npx install-electron
npm run dev
```

The first screen links to Cloudflare with the needed permissions already filled in. You choose between "View and edit" and "View only".

To look around without an account, run `npm run dev:mock`. It uses made-up data and prints a token to connect with.

## What it covers

| Area | What you can do |
| --- | --- |
| Overview | Requests, bandwidth and Workers traffic compared with the days before, and a table of all domains with CSV export |
| Domains | Traffic charts, DNS records (add, edit, delete, proxy, import, export, scan), DNSSEC, certificates, security events, custom rules, rate limits, managed rules, bots, redirects, URL rewrites, header, cache, origin and compression rules, page rules, Worker routes, caching, speed and network settings, email routing, load balancing, custom hostnames |
| Compute | Workers with metrics, live and stored logs, a code editor, builds from Git, deployments, rollback, variables, secrets, bindings, cron triggers and domains. Pages with build logs, variables, bindings and domains. Queues, Workflows, Durable Objects and Containers. |
| Storage | R2 files, usage, lifecycle, CORS and domains (uploads up to 300 MB per file, set by the API). KV keys and values. D1 tables, SQL console and backups. Hyperdrive, Secrets Store and Pipelines. |
| AI | Try the models of Workers AI, AI Gateway with its logs, Vectorize, AI Search |
| Media | Images, Stream, Realtime |
| Zero Trust | Tunnels with public hostnames, Access applications, policies, groups, login methods and sign-ins, Gateway policies and lists, private networks, devices |
| Security | Turnstile, IP rules and lists, bulk redirects, security insights, load balancing pools and monitors |
| Account | Members, audit log, notifications, API tokens, billing, registered domains, Web Analytics, Logpush |
| Everything else | The API explorer lists every non-deprecated endpoint in Cloudflare's OpenAPI schema and sends JSON requests to them |

Some things are only shown, or open the Cloudflare dashboard: buying anything, uploading files to Pages, snippets, and members whose access is limited to single domains.

Cloudflare's link cannot fill in every permission. The connect page lists the ones to add by hand under "More permissions", with the pages that need them. A page that lacks a permission says which one.

Workers KV can show changes up to a minute late, so avoid editing a key that a Worker is writing at the same moment.

Shortcuts: `Ctrl K` to jump anywhere, `F5` to refresh, `Ctrl Enter` to run SQL.

## How the token is protected

- It is encrypted with Windows DPAPI for your user account, in `%APPDATA%\Slopflare\credentials.bin`. If encryption is unavailable or the file cannot be written, it is kept in memory only.
- Only the main process holds it. The interface gets the last four characters, runs sandboxed, and cannot make network requests.
- Requests only go to `api.cloudflare.com`, and redirects are refused. Paths that would resolve to a different resource, such as an R2 object named `..`, are rejected.
- Downloaded files carry Windows' mark for files from the internet, and secrets copied with a copy button stay out of the clipboard history.
- Uninstalling deletes the saved token from the computer. It does not revoke it, so also delete it at Cloudflare if you no longer need it.

## Development

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript |
| `npm test` | Unit tests |
| `npm run build` then `npm run test:e2e` | Drives the real app against a mock API. Screenshots go to `test/e2e/shots`. |
| `npm run test:pages` | Opens every page in two window sizes and reports errors, cut content and missing names |
| `npm run dist` | Windows installer in `dist` |
| `node test/e2e/packaged.mjs` | Checks the packaged app against the real API |
| `node scripts/check-resources.mjs <openapi.json>` | Compares the product definitions with Cloudflare's schema |
| `npm run icon` | Draws the app icon |
| `node scripts/build-endpoints.mjs` | Updates the API explorer from Cloudflare's current schema |

`src/main` holds the token and all network access, `src/preload` is the bridge, and `src/renderer` is the interface.
