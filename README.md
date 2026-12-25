# Slopflare

An unofficial Windows desktop client for Cloudflare, built with Electron, React and TypeScript. It talks to Cloudflare's public API with a token that you create. It is not made or endorsed by Cloudflare.

![The overview page with made-up data](docs/overview.jpg)

## Install

Download `Slopflare-Setup-….exe` from the [latest release](https://github.com/dilukshann7/slopflare/releases/latest) and run it. It needs 64-bit Windows 10 or 11.

The installer is not signed, so Windows shows "Windows protected your PC". Choose **More info**, then **Run anyway**. Computers with Smart App Control turned on may refuse it. The installers are built by [GitHub Actions](.github/workflows/release.yml) from the code in this repository.

The first screen links to Cloudflare with the needed permissions already filled in. You choose between "View and edit" and "View only".

Start with "View only" if you just want to look around. Most of the app was tested against a mock of Cloudflare's API and not with every kind of account, so try changes on something unimportant first, and please [report](https://github.com/dilukshann7/slopflare/issues) what does not work. Never put your token into an issue.

### Updates

Slopflare asks GitHub for a new version when it starts and twice a day, and shows a button if there is one. It downloads and installs nothing before you say so. You can turn this off in the settings, behind the gear at the top.

### Tray and notifications

All of this is off until you turn it on in the settings. Slopflare can stay in the tray when you close its window, and start there with Windows. It can also show Windows notifications, and you choose which:

- a new version of a Pages site or a Worker is live, or Cloudflare sent you an alert
- a build failed, a Worker keeps failing, a website has server errors, or a tunnel went down
- a certificate, or a domain that you registered with Cloudflare, expires soon, or a domain no longer points to Cloudflare

The bell at the top lists the latest ones. For all of this, Slopflare asks Cloudflare every few minutes, and less often about what changes slowly. It only reads, and only watches the login in use. What it told you already is kept in `%APPDATA%\Slopflare\watch.json`, as IDs and times without names or tokens.

### Quick access

The pin beside the name of a page, and in each row of a list, puts it into your quick access: a domain, a Worker, a deployment, a file, a DNS record and nearly everything else. You find it on the overview, behind the pin at the top, and first in `Ctrl K`.

## What it covers

| Area | What you can do |
| --- | --- |
| Overview | Requests, bandwidth and Workers traffic compared with the days before, a table of all domains with CSV export, and the domains, Workers, buckets and other things that you pinned |
| Domains | Traffic charts, DNS records (add, edit, delete, proxy, import, export, scan, and one change for many of them), DNSSEC, certificates, security events, custom rules, rate limits, managed rules, bots, redirects, URL rewrites, header, cache, origin and compression rules, page rules, snippets, Worker routes, caching, speed and network settings, speed tests, email routing, sending domains, DMARC and SPF, DNS settings and zone transfers, API Shield, Zaraz, leaked passwords, `security.txt`, load balancing, custom and regional hostnames, Web3 gateways, keyless certificates, pay per crawl, Logpush |
| Compute | Workers with metrics, live and stored logs, a code editor, builds from Git, versions with gradual deployments, rollback, variables, secrets, bindings, cron triggers and domains. Pages with uploads of finished sites, build logs, cleaning up old deployments, variables, bindings and domains. Queues with waiting messages and consumers, Workflows with the steps of each run, Workers for Platforms, Durable Objects, Containers, sending email, and Browser Run with pictures, PDFs and text of web pages. |
| Storage | R2 files and whole folders, up and down, also files over 300 MB, with pause and resume. Usage, lifecycle, CORS, domains, unfinished uploads and the data catalog of a bucket. KV keys and values, with export and import as JSON. D1 tables, SQL console, export and import as SQL, and Time Travel. Hyperdrive, Secrets Store, Pipelines with streams and sinks, and copying from S3, Google Cloud Storage or R2. |
| AI | Try the models of Workers AI, fine-tuned models, files to Markdown, AI Gateway with its logs, Vectorize, AI Search |
| Media | Images, Stream with video uploads up to 30 GB, Realtime |
| Zero Trust | Tunnels with public hostnames, Mesh nodes, Access applications, policies, groups, login methods, sign-ins, tags, block pages and the look of the sign-in page, Gateway policies and lists, private networks, devices, posture checks, data loss prevention, device tests, email security |
| Security | Turnstile, IP rules and lists, bulk redirects, security insights, Trace, URL Scanner, domain and IP lookup, brand protection, abuse reports, load balancing pools and monitors |
| Account | Members and groups, also with rights for chosen domains only, networks (tunnels, static routes and IP prefixes of Magic Transit and Magic WAN), audit log, notifications, API tokens, billing, spending limits, registered domains, Web Analytics, Logpush |
| Everything else | The API explorer lists every non-deprecated endpoint in Cloudflare's OpenAPI schema and sends JSON requests to them |

Some things are only shown, or open the Cloudflare dashboard: buying anything, building Pages Functions, creating containers, Zaraz tools of other vendors, encrypted lists for data loss prevention, D1 imports over 300 MB, and members with rights for single products.

You can choose a light or a dark theme in the settings, or let the app follow Windows.

Cloudflare's link cannot fill in every permission. The connect page lists the ones to add by hand under "More permissions", with the pages that need them. A page that lacks a permission says which one.

Workers KV can show changes up to a minute late, so avoid editing a key that a Worker is writing at the same moment.

Shortcuts: `Ctrl K` to jump anywhere, `F5` to refresh, `Ctrl Enter` to run SQL.

## How the token is protected

- It is encrypted with Windows DPAPI for your user account, in `%APPDATA%\Slopflare\credentials.bin`. If encryption is unavailable or the file cannot be written, it is kept in memory only.
- You can save several logins and switch between them. They are all in this one file. Requests of one login never use the token of another. When you open the list of logins, the app asks Cloudflare whether each saved token still works.
- Only the main process holds it. The interface gets the last four characters, runs sandboxed, and cannot make network requests.
- The token only goes to `api.cloudflare.com`, and redirects are refused. The only other requests ask GitHub for new versions of the app, without anything about you or your account. The parts of a large video go to the address that Cloudflare names for the upload, and another host never gets the token. The same is true for the SQL file of a D1 export or import: it is at an address with its own signature, which Slopflare neither shows nor saves. Paths that would resolve to a different resource, such as an R2 object named `..`, are rejected.
- R2 has a second address, `<account ID>.r2.cloudflarestorage.com`, for programs that speak S3. Buckets with a jurisdiction have their own, such as `<account ID>.eu.r2.cloudflarestorage.com`. Slopflare uses it for three things that the normal API cannot do or limits: files over 300 MB, more than 200 files at once, and finding and deleting unfinished uploads. The token is never sent there, and neither is its hash. What goes there with each request is the ID of the token, the time, the names of the bucket and the file, the type and the content of the file or its parts, and a signature, besides the headers that every browser sends. The signature is made on your computer with the SHA-256 hash of the token, as Cloudflare documents it, and the token cannot be found out from it. The interface sees none of this.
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

For a release, set the version in `package.json`, write `docs/release-notes.md`, and push a tag such as `v0.4.0`. GitHub runs all tests, builds the installer and publishes it.

## License

[MIT](LICENSE). The licenses of the libraries and fonts in the app are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Cloudflare is a trademark of Cloudflare, Inc.
