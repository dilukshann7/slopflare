# Slopflare

An unofficial Windows desktop client for Cloudflare, built with Electron, React and TypeScript. It talks to Cloudflare's public API with a token that you create. It is not made or endorsed by Cloudflare.

![The overview page with made-up data](docs/overview.jpg)

## Install

Download `Slopflare-Setup-….exe` from the [latest release](https://github.com/dilukshann7/slopflare/releases/latest) and run it. It needs 64-bit Windows 10 or 11.

The installer is not signed, so Windows shows "Windows protected your PC". Choose **More info**, then **Run anyway**. Computers with Smart App Control turned on may refuse it. The installers are built by [GitHub Actions](.github/workflows/release.yml) from the code in this repository.

The first screen links to Cloudflare with the needed permissions already filled in. You choose between "View and edit" and "View only".

Start with "View only" if you just want to look around. Most of the app was tested against a mock of Cloudflare's API and not with every kind of account, so try changes on something unimportant first, and please [report](https://github.com/dilukshann7/slopflare/issues) what does not work. Never put your token into an issue.

### Updates

Slopflare asks GitHub for a new version when it starts and twice a day, and shows a button if there is one. It downloads and installs nothing before you say so. You can turn this off with the ⓘ button at the top.

## What it covers

| Area | What you can do |
| --- | --- |
| Overview | Requests, bandwidth and Workers traffic compared with the days before, and a table of all domains with CSV export |
| Domains | Traffic charts, DNS records (add, edit, delete, proxy, import, export, scan), DNSSEC, certificates, security events, custom rules, rate limits, managed rules, bots, redirects, URL rewrites, header, cache, origin and compression rules, page rules, snippets, Worker routes, caching, speed and network settings, speed tests, email routing, sending domains, DMARC and SPF, DNS settings and zone transfers, API Shield, Zaraz, leaked passwords, `security.txt`, load balancing, custom hostnames, Logpush |
| Compute | Workers with metrics, live and stored logs, a code editor, builds from Git, deployments, rollback, variables, secrets, bindings, cron triggers and domains. Pages with uploads of finished sites, build logs, variables, bindings and domains. Queues with waiting messages and consumers, Workflows with the steps of each run, Workers for Platforms, Durable Objects, Containers, and sending email. |
| Storage | R2 files, usage, lifecycle, CORS and domains (uploads up to 300 MB per file, set by the API). KV keys and values. D1 tables, SQL console and backups. Hyperdrive, Secrets Store, Pipelines with streams and sinks, and copying from S3, Google Cloud Storage or R2. |
| AI | Try the models of Workers AI, AI Gateway with its logs, Vectorize, AI Search |
| Media | Images, Stream with video uploads up to 30 GB, Realtime |
| Zero Trust | Tunnels with public hostnames, Access applications, policies, groups, login methods and sign-ins, Gateway policies and lists, private networks, devices, posture checks, data loss prevention, device tests |
| Security | Turnstile, IP rules and lists, bulk redirects, security insights, Trace, URL Scanner, load balancing pools and monitors |
| Account | Members, audit log, notifications, API tokens, billing, spending limits, registered domains, Web Analytics, Logpush |
| Everything else | The API explorer lists every non-deprecated endpoint in Cloudflare's OpenAPI schema and sends JSON requests to them |

Some things are only shown, or open the Cloudflare dashboard: buying anything, building Pages Functions, creating containers, Zaraz tools of other vendors, encrypted lists for data loss prevention, and members whose access is limited to single domains.

Cloudflare's link cannot fill in every permission. The connect page lists the ones to add by hand under "More permissions", with the pages that need them. A page that lacks a permission says which one.

Workers KV can show changes up to a minute late, so avoid editing a key that a Worker is writing at the same moment.

Shortcuts: `Ctrl K` to jump anywhere, `F5` to refresh, `Ctrl Enter` to run SQL.

## How the token is protected

- It is encrypted with Windows DPAPI for your user account, in `%APPDATA%\Slopflare\credentials.bin`. If encryption is unavailable or the file cannot be written, it is kept in memory only.
- Only the main process holds it. The interface gets the last four characters, runs sandboxed, and cannot make network requests.
- The token only goes to `api.cloudflare.com`, and redirects are refused. The only other requests ask GitHub for new versions of the app, without anything about you or your account. The parts of a large video go to the address that Cloudflare names for the upload, and another host never gets the token. Paths that would resolve to a different resource, such as an R2 object named `..`, are rejected.
- Downloaded files carry Windows' mark for files from the internet, and secrets copied with a copy button stay out of the clipboard history.
- Uninstalling deletes the saved token from the computer. It does not revoke it, so also delete it at Cloudflare if you no longer need it.

## Development

```
npm install
npx install-electron
npm run dev
```

To look around without an account, run `npm run dev:mock`. It uses made-up data and prints a token to connect with.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript |
| `npm test` | Unit tests |
| `npm run build` then `npm run test:e2e` | Drives the real app against a mock API. Screenshots go to `test/e2e/shots`. |
| `npm run test:pages` | Opens every page in two window sizes and reports errors, cut content and missing names |
| `npm run dist` | Windows installer in `dist` |
| `node test/e2e/packaged.mjs` | Checks the packaged app against the real API |
| `node test/e2e/installer.mjs` | Installs, updates and uninstalls the app. Only runs on GitHub, because it would replace your own copy. |
| `node scripts/check-resources.mjs <openapi.json>` | Compares the product definitions with Cloudflare's schema |
| `npm run icon` | Draws the app icon |
| `npm run notices` | Updates `THIRD-PARTY-NOTICES.md` after a change of libraries |
| `node scripts/build-endpoints.mjs` | Updates the API explorer from Cloudflare's current schema |

`src/main` holds the token and all network access, `src/preload` is the bridge, and `src/renderer` is the interface.

For a release, set the version in `package.json`, write `docs/release-notes.md`, and push a tag such as `v0.3.0`. GitHub runs all tests, builds the installer and publishes it.

## License

[MIT](LICENSE). The licenses of the libraries and fonts in the app are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Cloudflare is a trademark of Cloudflare, Inc.
