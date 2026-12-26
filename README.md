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
| Overview | Requests, visitors, bandwidth, cache, errors, countries and Workers traffic of the whole account compared with the time before, a table of all domains with CSV export, bills that are not paid, and what you pinned |
| Domains | An overview of each domain with what needs attention. Analytics of traffic, security, cache, speed, Workers and real visitors, with filters. Security events with search and export, AI crawlers, custom rules, rate limits, managed rules with their overrides, bots, DDoS protection, security insights, leaked passwords and `security.txt`. DNS records (also one change for many of them), DNS analytics, DNSSEC and zone transfers. Certificates, client certificates and ciphers. Redirects, rewrites, header, cache, origin, compression and Cloud Connector rules, page rules, snippets, error pages. Load balancing, health checks and waiting rooms with their logs. Email routing with received mail, DMARC and SPF. Custom and regional hostnames, Spectrum, API Shield, Zaraz, Web3 gateways, pay per crawl, Logpush. |
| Compute | Workers with metrics, errors, live and stored logs, a code editor, builds from Git, deploy hooks, versions with gradual deployments, bindings, routes, cron triggers, sign-in and runtime settings. Observability with events, issues and traces of all Workers. Pages with uploads of finished sites, live logs of Functions, previews, build settings and cleaning up. Queues, Workflows with a diagram and the steps of each run, Durable Objects with their data, Containers with logs, Workers for Platforms, sending email, and Browser Run with crawls and open browsers. |
| Storage | R2 files and whole folders, up and down, also files over 300 MB, with pause and resume, and metrics, event notifications, lifecycle, CORS, domains, storage class and the data catalog of a bucket. KV keys and values, with metrics, export and import. D1 tables with rows that you can edit, SQL console, metrics with the most expensive queries, export, import and Time Travel. Hyperdrive, Secrets Store, Pipelines with streams and sinks, and copying from S3, Google Cloud Storage or R2. |
| AI | AI Gateway with figures, logs, users, costs, provider keys, routes, policies, firewall and credits. Workers AI with usage and models to try, fine-tuned models, files to Markdown. AI Search and Vectorize with a search to try. MCP portals and servers. Runs and conversations of agents. |
| Media | Images and Stream with a page for each picture, video and live input, analytics, captions, signed links and transformations, video uploads up to 30 GB, and Realtime |
| Zero Trust | An overview of what needs a look. Access applications, policies with all kinds of rules, a test of who gets in, groups, people and seats, login methods, sign-ins, block pages. Gateway with figures, logs, policies, lists, DNS locations, certificates and apps. Tunnels with live logs, traffic, public hostnames and private networks, Mesh nodes. Devices with profiles, split tunnels and checks, device tests, data loss prevention, email security. |
| Security | Turnstile with figures, IP rules and lists, bulk redirects, security insights, Trace, URL Scanner, domain and IP lookup, brand protection, abuse reports, load balancing pools and monitors |
| Account | Members and groups, also with rights for chosen domains only. API tokens that you can create, change and renew. Billing with costs by day and product, receipts, budget alerts and spending limits. Audit log with filters and the history of an item, notifications, account settings and your profile, registered domains, Web Analytics, Logpush, and networks (tunnels, static routes and IP prefixes of Magic Transit and Magic WAN). |
| Everything else | The API explorer lists every non-deprecated endpoint in Cloudflare's OpenAPI schema and sends JSON requests to them |

Some things are only shown, or open the Cloudflare dashboard: buying anything, paying a bill, moving a domain to Cloudflare Registrar, building Pages Functions, creating containers, Zaraz tools of other vendors, encrypted lists for data loss prevention, D1 imports over 300 MB, and members with rights for single products.

You can choose a light or a dark theme in the settings, or let the app follow Windows.

Figures come from Cloudflare's analytics. Many of them are estimates from samples, arrive a few minutes late, and go back only as far as your plan allows.

Cloudflare's link cannot fill in every permission. The connect page lists the ones to add by hand under "More permissions", with the pages that need them. A page that lacks a permission says which one.

Workers KV can show changes up to a minute late, so avoid editing a key that a Worker is writing at the same moment.

Shortcuts: `Ctrl K` to jump anywhere, `F5` to refresh, `Ctrl Enter` to run SQL.

## How the token is protected

- It is encrypted with Windows DPAPI for your user account, in `%APPDATA%\Slopflare\credentials.bin`. If encryption is unavailable or the file cannot be written, it is kept in memory only.
- You can save several logins and switch between them. They are all in this one file. Requests of one login never use the token of another. When you open the list of logins, the app asks Cloudflare whether each saved token still works.
- Only the main process holds it. The interface gets the last four characters, runs sandboxed, and cannot make network requests.
- The token only goes to `api.cloudflare.com`, and redirects are refused. Requests without the token go to two other places: to GitHub, which is asked for new versions of the app, without anything about you or your account, and to Cloudflare's public servers for pictures and videos (`imagedelivery.net`, `videodelivery.net` and `cloudflarestream.com`), which deliver small pictures of your images and videos. The parts of a large video go to the address that Cloudflare names for the upload, and another host never gets the token. The same is true for the SQL file of a D1 export or import: it is at an address with its own signature, which Slopflare neither shows nor saves. Paths that would resolve to a different resource, such as an R2 object named `..`, are rejected.
- Live logs come over a connection of their own. For Workers and Pages, Cloudflare names its address. For a tunnel it is `management.argotunnel.com`, the same server that `cloudflared tail` uses. It gets a short-lived access that Cloudflare makes for the log of this one tunnel, and never your token.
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
