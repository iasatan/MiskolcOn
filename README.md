# Miskolc Programok

Hungarian, mobile-first event discovery for Miskolc. The frontend is plain HTML/CSS/JavaScript, served unchanged by GitHub Pages. A small Cloudflare Worker retrieves allowlisted public sources; adapters, date filtering, normalization and deduplication run in the browser.

**No database, frontend framework, build step, GitHub Actions workflow, paid API, account system, analytics or fictional event data.** Wrangler is a development/deployment dependency only.

## Start locally

Use Node.js 22 or later:

```powershell
npm ci
npm test
npm run serve
```

Open `http://127.0.0.1:4173`. Without a configured Worker, the site explicitly reports that discovery is not configured; it does not substitute sample events.

In a second terminal:

```powershell
npm run worker:dev
```

For this local test only, set `workerUrl` in [site/config.js](site/config.js) to `http://127.0.0.1:8787`. The local Wrangler environment allows only `http://127.0.0.1:4173`. HTTP proxy URLs are accepted **only** for these exact loopback development hosts/port; production requires HTTPS. Restore the deployed HTTPS URL before publishing.

## Deploy: Cloudflare Worker

1. Create a free Cloudflare account.
2. `FRONTEND_ORIGIN` in [worker/wrangler.toml](worker/wrangler.toml) is configured as `https://iasatan.github.io` for [the published site](https://iasatan.github.io/MiskolcOn/). The origin must not include `/MiskolcOn/` or a trailing slash. For a custom Pages domain, use that exact origin instead.
3. Install the declared dependencies and log in:

   ```powershell
   npm ci
   npx wrangler login
   npm run worker:check
   npm run worker:deploy
   ```

   Deploy the **top-level** environment, not `local`. Wrangler may warn that multiple environments exist; the top-level configuration is intentional.

4. Copy the printed `https://miskolc-programok-proxy.<account>.workers.dev` URL into `workerUrl` in [site/config.js](site/config.js).
5. Both native rate-limit bindings must be present. They are declared in Wrangler and need no KV, database, Durable Object or API secret. Missing bindings fail closed.
6. For a custom Worker domain, add its exact HTTPS origin to the `connect-src` CSP in [site/index.html](site/index.html). The default CSP already permits `*.workers.dev`.

Cloudflare's free plan quotas still apply. A large audience can exhaust request quotas; the site reports failures rather than claiming a complete collection. Consult the current Cloudflare dashboard for plan limits. No paid products are required.

## Deploy: GitHub Pages (no workflow)

For the current repository, use **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: main → Folder: /(root)** (or select your actual default branch). Commit and push the root `index.html` and `.nojekyll` along with the `site` directory.

The root entry page opens `site/` and preserves selected-date query parameters and fragment links. This prevents GitHub Pages from displaying the README as the homepage. The application is also directly accessible at [https://iasatan.github.io/MiskolcOn/site/](https://iasatan.github.io/MiskolcOn/site/).

Alternatively, to publish only frontend files, publish the **contents of `site`** at the root of a `gh-pages` branch. Do not select an unsupported `site` publishing folder in GitHub settings. From the repository root, after committing the source:

```powershell
git subtree push --prefix site origin gh-pages
```

For this alternative, select **Branch: gh-pages → Folder: /(root)** in Pages settings.

The included `.nojekyll` disables Jekyll processing. There is no Actions workflow to create or schedule. Frontend paths are relative, so `https://alice.github.io/repository-name/` works without rewriting. For future releases, commit frontend changes and run the same subtree command. Do not force-push an unrelated branch.

**The frontend origin is configured, but Worker deployment is still required.** The checked-in Worker URL is empty. Deploy the Worker to your Cloudflare account and supply its HTTPS URL before real discovery works on the published site.

## Source verification and coverage

Public endpoints and crawler rules were checked on **14 December 2026**, using real HTTP responses. Availability can change; the Worker checks `robots.txt` at runtime and adapters report format changes explicitly.

| Source / adapter | Verified public interface | Coverage and limitations |
| --- | --- | --- |
| [VisitMiskolc](https://www.visitmiskolc.hu/hu/esemenyek) / `visit` | `/hu/esemenyek`, advertised `/hu/esemenyek/rss.xml`, detail pages with JSON-LD `Event` | RSS description contains event dates; RSS `pubDate` is **not** an event date. Listing and RSS are combined. `robots.txt` forbids `page=` requests, so those pages are not fetched. Theatre season ranges are skipped in favour of actual theatre occurrences. |
| [Miskolci Kulturális Központ](https://miskolcikultkozpont.hu/programok) / `mkk` | Structured program cards, `/program/<slug>` details, `/get-programs-ajax` date/offset GET fragment used by the site's own calendar script | Exact-date requests, up to 8 pages/day; ongoing events also come from the public first list page. Details supply verified prices, venues and ticket links. Includes MÜHA and community cultural venues. This is a verified public HTML interface, not a claimed public API contract. |
| [Programradar](https://programradar.hu/programok/miskolc) / `radar` | Server-rendered city list and `/api/events/<16-hex-id>` details, verified from the site's own script and live responses | City list advertises at most 200 events over approximately two months. Only candidate events for the chosen day fetch details. Its nationwide event API was verified but deliberately **not** integrated: a captured response exceeded 4 MB. Details confirm locality and cancellation; disappearing or ambiguous theatre records are not invented. Includes advertised concerts, clubs, markets, sports, community and gallery programs. |
| [Programradar mozi](https://programradar.hu/mozi/miskolc) / `cinema` | `/api/mozi?tol=YYYY-MM-DD&ig=YYYY-MM-DD`; verified `mozik`, `filmek`, `vetitesek` response | Every returned screening at a cinema explicitly identified as Miskolc; separate start times remain separate events. The compact `/api/mozi/telepules/Miskolc` preview was checked but is **not** used because it lists only a few example films. Film duration does not establish the screening's end time. Direct cinema integration is not claimed. |
| [II. Rákóczi Ferenc Könyvtár](https://www.rfmlib.hu/events/?ical=1) / `library` | Advertised iCalendar feed `/events/?ical=1` | Miskolc library branches in the published feed. Supports dates, times, explicit multi-day end bounds, unfolded lines, cancellations, RDATE, EXDATE and recurrence overrides; bounded daily/weekly RRULE support. Unsupported rules or other named timezones are reported and omitted, not guessed. The feed is not an archive or guaranteed full future calendar. |
| [Miskolci Nemzeti Színház](https://mnsz.hu/hu/musor) / `mnsz` | Structured monthly performance cards, individual dates, theatre rooms and ticket links | Each performance is a distinct occurrence. The requested initial domain `miskolcinemzetiszinhaz.hu` failed transport checks; the verified current official domain is `mnsz.hu`, also linked by VisitMiskolc. Archived months are PDFs, not automatically parsed. |
| [Miskolci Szimfonikus Zenekar](https://mso.hu/koncertnaptar) / `mso` | Official concert calendar's mobile table; full dates in detail links | Only explicitly identifiable Miskolc venues; guest concerts in Kisvárda, Emőd and Felsőzsolca are excluded. No invented calendar API. |
| [DVTK](https://dvtk.eu/merkozesek) / `dvtk` | Upcoming match table with full dates, teams, venue and detail links | Only verified Miskolc home venues. Away matches and dates without a published day are excluded/reported. Do not fetch `/uploads/`, which robots prohibits; this adapter does not load club images. |

### Investigated but not claimed as direct integrations

- **Jegy.hu:** `/city/miskolc` and crawler rules were reachable. A sufficiently reliable complete date-specific parser was not established. Its 20-second crawl delay is not bypassed: there is no direct Jegy.hu proxy adapter. Verified ticket links from official schedules are provided; Programradar contributes advertised ticketed events.
- **Cine-Mis:** the official `cinemis.hu` site was discoverable, but direct page and `robots.txt` checks failed transport access. No endpoints were guessed. Cinema City screenings come through the verified Programradar interface.
- **Herman Ottó Múzeum / galleries:** `hermuz.hu` returned HTTP 403. No access restriction is bypassed. Gallery/museum events can appear only if published by an integrated public calendar.
- **Helynekem, Rockwell, independent community venues:** coverage through their events advertised in Programradar, not unsupported direct or Facebook integrations. Facebook links can identify the same advertised event for deduplication; Facebook is **never fetched**.
- **Miskolci Városi Szabadidőközpont / Generali Aréna:** investigated as a relevant venue; no independently verified machine-readable event feed is claimed. Advertised events may be covered by the city/cultural/sports aggregators.

Robots permission is not a blanket content licence. This application extracts factual event metadata and short descriptions, attributes every source and links back. It does not republish full articles or scrape login-only content. Before public operation, review the sources' current terms and image-reuse permissions; disable any adapter whose operator disallows aggregation. Remove its entry in `SOURCES` and the corresponding Worker resource mapping. Images are optional, original-source URLs loaded lazily without a separate image proxy. No source is treated as permanently accessible.

## Data behaviour

- Europe/Budapest is used regardless of the visitor's timezone. Dates without an offset remain Budapest wall times. Unknown times, prices, addresses, indoor/outdoor and family suitability remain `null`.
- A chosen weekend includes Saturday and Sunday. A continuous multi-day event is shown once, with an ongoing-program label rather than an invented daily time. Explicit dated program headings become separate occurrences; an initial kickoff time is not copied to subsequent dates. Published closure dates override duplicate broad date ranges.
- Date-only iCalendar `DTEND` is exclusive; ordinary published date ranges are inclusive. Midnight end times do not add an extra day.
- Duplicate titles at different times or venues are preserved. Conservative accent/case normalization and known MÜHA aliases combine matching occurrences. Explicit shared source/event links merge continuous multi-day programs even when advertised kickoff times differ. Official fields take priority, all source links survive, and cancellation notices are never lost.
- Filters are local and cause no new network requests. Unknown attributes do not match verified-only filters. An ongoing interval's initial kickoff time is not used as the current day's time-of-day.
- Three source adapters and at most four requests run concurrently. Each adapter fetches detail pages sequentially; the default is at most 48 candidate detail pages/source/search. Reaching a bound reports incomplete collection.
- Results render progressively. Success, still loading, unavailable, cached/stale and incomplete collection are distinct states. An empty list is **not** proof that no Miskolc event exists.
- Browser storage retains processed per-source/per-date results for at most seven days with five-minute reuse and bounded entries. Older entries display while refreshing. Storage failures are visible. No cookies, user profiles or database.
- The refresh button bypasses processed browser reuse; the Worker can still serve its labelled cache with the original verification timestamp.

## Worker contract and safeguards

`GET /fetch?source=<adapter-id>&resource=<resource>` accepts only predefined resource mappings. `detail` permits a validated source-specific slug/ID; date calendars permit validated 2000–2100 dates, with `page=0..7` only for the cultural centre. There is **no `url` parameter**.

- Exact HTTPS domain allowlist; no IP literals, internal hosts, custom ports, credentials, path traversal or user-chosen destinations.
- All redirects are refused, including redirects to otherwise allowed domains. A changed canonical source URL requires an explicit configuration review.
- Only the configured frontend Origin can make GET/OPTIONS requests. No wildcard CORS, credential forwarding, request body forwarding or arbitrary headers.
- Native per-client limit: 120 requests/minute. Native per-source-domain limit: 60 upstream requests/minute, including uncached event requests. Native limits are Cloudflare locality-scoped, not a guaranteed global quota.
- `robots.txt` cached for one hour, matched for the declared `MiskolcProgramok/1.0` agent using Allow/Disallow precedence and wildcard rules. Unavailable/unreadable robots policies fail closed; HTTP 404 means no published policy. Unexpected redirects also fail closed.
- At least one second between same-domain requests in an isolate, increased for published crawl delays. Isolate pacing is best-effort across concurrent Cloudflare isolates; native limits additionally bound abuse. Sources requiring delays above 30 seconds are refused. There is no distributed database-backed scheduler.
- Twelve-second upstream/body timeout; 2 MiB streamed response cap; 64 KiB robots cap; text/HTML/JSON/XML/calendar response types (including feeds labelled `application/octet-stream`).
- Cloudflare Cache API: ten-minute fresh period, up to one-day stale retention. Stale-while-revalidate preserves the old verification time. A failed refresh does not relabel old content as newly verified.
- Cached payloads are origin-independent; CORS headers are attached per validated request and are never used to expose cached content to an unauthorized origin.

## Adapter architecture

[site/adapters/index.js](site/adapters/index.js) registers each adapter's ID, official source URL and `load(context)` function. Source-specific extraction lives in separate modules; [shared.js](site/adapters/shared.js) provides inert HTML/JSON-LD parsing and bounded detail collection. [discovery.js](site/lib/discovery.js) handles concurrency, errors, normalization and progressive callbacks.

An adapter uses `context.request({ resource, ...validatedParameters })` rather than fetching external URLs itself. It calls `context.emit(rawEvents, verifiedAt)` with factual metadata and returns `{ warnings, coverage }`. Unknown values are omitted/null. Errors remain source-specific. To add a source, first verify its public interface, crawler rules and terms; then add its fixed Worker resource mapping, parser, registry entry and focused tests.

Normalized records contain `id`, `title`, `description`, `startDate`, `startTime`, `endDate`, `endTime`, `timezone`, `venue`, `address`, `category`, `price`, `isFree`, `environment`, `familyFriendly`, `imageUrl`, `sourceUrl`, `ticketUrl`, `sourceName`, `sourceId`, `verifiedAt`, `status` and all contributing `sources`. Explicit `occurrenceDates`/`excludedDates` retain published schedule restrictions until cross-source deduplication; selected-day expansion then supplies individual occurrences. Original links always remain available.

## Validation

```powershell
npm test
npm run worker:check
npm run serve
```

With the local frontend running, open `http://127.0.0.1:4173/__tests/browser.html` for the dependency-free browser adapter checks. Tests are outside `site` and are **not** published by the optional Pages subtree.

Verification completed during implementation:

- 25 Node tests: Pages entry-point redirects with preserved date/fragment links, date/timezone boundaries, recurrence, filtering, conservative deduplication, explicit program days and closures, cancellation, corrupted browser-cache handling, concurrency, Worker request validation, CORS, rate-limit binding failure, streaming limits and redirect refusal.
- 7 browser adapter checks: inert parsing, actual source HTML shapes, theatre occurrences, sports locality, cinema time separation, explicit parser failures and cultural-centre date restrictions.
- All eight adapter interfaces were fetched successfully in the integrated browser; a real-data replay for **2026-12-14** produced **33 distinct published events/screenings**, including three library programs and the Maestro concert. Diósgyőri Advent's four actual dates are preserved instead of falsely counting it on 14 December. Counts are a verification observation, **not a bundled data file or guarantee**.
- Layout widths 320, 390, 768 and 1280 pixels: no horizontal overflow with the discovered cards. Category, exact keyword, free-price filters and details/ticket dialog verified. A simulated library-source HTTP 503 did not prevent other real events/screenings from rendering; incomplete collection and the failed source were explicit.
- Wrangler production dry-run succeeded. The local Worker started and rejected arbitrary URLs; upstream fetching in this machine's local Worker failed because of the environment's external network configuration. Live source responses were tested independently in the browser. A deployed Cloudflare-account smoke test remains an operator deployment step.

After deployment, test one current date, a future date, an empty/uncertain date, a source failure, two theatre performances of the same production, the weekend control, phone layouts and keyboard navigation. Check source timestamps and limits instead of expecting a fixed number of events.
