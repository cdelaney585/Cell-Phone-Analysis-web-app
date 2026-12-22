# Cell Phone Analysis web app

Static ArcGIS Maps SDK app for GitHub Pages. It does not require ProWork, `arcctl`, npm, or a build step at runtime. The workspace starts without case data. To switch between light and dark mode, open **Settings** on the right rail. Do not upload or use real case data on a public demo site.

For product research and engineering priorities, see the [product roadmap](docs/product-roadmap.md). The repository's [Product manager agent](.github/agents/product-manager.agent.md) maintains the research and roadmap when assigned.

## Deploy

Commit and push from `C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` to the branch serving `cdelaney585/Cell-Phone-Analysis-web-app`. Pages should deploy from `main` → `/(root)` if using the default setup. After a successful Pages deployment, open `https://cdelaney585.github.io/Cell-Phone-Analysis-web-app/`. Keep `index.html`, the JS and CSS files, and `modules/` in the repository root. Never commit case spreadsheets, job outputs, credentials, or private endpoints.

For local preview: run `py -3 -m http.server 8000 --bind 127.0.0.1 --directory C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` and open `http://127.0.0.1:8000/`. The SDK and basemap need internet access. OAuth requires a registered redirect for the URL used; local preview is not a substitute for testing the deployed redirect.

## ArcGIS Enterprise setup

For a standalone fictional demo, leave the URLs and client ID blank. For an approved Enterprise-connected deployment, register the exact deployed URL, including the trailing slash, as an OAuth browser redirect. In `config.js`, use the portal base URL, the OAuth **client ID** (not the client secret), and the approved full HTTPS task URLs, including the URL-encoded task names. On Pages, these configuration values are publicly readable. Ensure users can reach the Enterprise server, the relevant CORS settings allow the site origin (for this Pages site: `https://cdelaney585.github.io`), and the investigator account can access all five tasks.

## Run the tools

1. **Sign in to Portal** before choosing files, since the sign-in redirect may reload the page.
2. Under **Load towers**, select a tower CSV, then review the mappings and select **Validate tower inputs** in **Confirm spreadsheet columns**. This collapsible section also contains the output WKID controls. The output WKID defaults to Web Mercator (3857). **Refresh from map extent** updates the output WKID immediately. It uses the WGS 84 UTM zone if the entire view fits one standard zone, or Web Mercator otherwise. You can still enter a different projected WKID. The app still reads tower CSV longitude and latitude as WGS 84 (4326).
3. Click **Run tower job**. This loads tower points and sector polygons without creating sector lines.
4. Under **Load call records**, choose a call CSV, review the field mappings and optional parameters, select **Validate parameters**, then select **Run call matching**. The tower job for the same case must have succeeded first. Use the same combined cell IDs as the tower CSV and ISO-style timestamps (for example, `2026-01-15 12:00:00`). If a start or end timestamp has no UTC offset, validation uses **Settings → Time zone**. Explicit offsets take precedence. Common spreadsheet timestamps with AM/PM or numeric dates are also accepted. When the file does not establish Month/Day versus Day/Month, select **Numeric date order** under **Call timing**. With no explicit offset, repeated clock times use the earlier occurrence and skipped clock times move forward by the size of the clock change. Validation reports these adjustments; an explicit offset takes precedence. The app retains the original call rows to review unmatched records and destination details.
5. After **Run call matching** succeeds, the app selects **2D** on the left rail. If configured, **Generate Sector Lines** runs only for sectors returned by call matching. Sector lines on the map follow the timeline. Matched call points are also used to generate track segments and time points where configured. The app stays in 2D; select **3D** to view the time scene once its results are ready. Each panel shows its own results or errors.

Jobs run one at a time in a tab. The status bar shows which tool is running, its job ID when available, and its progress. Successful jobs add all returned layers and zoom to their extent without manual JSON imports. Use fictional data for the first end-to-end Enterprise test. Jobs do not request hosted output services. Publishing is a separate, explicit action.

## Save session to Portal

After the jobs and their follow-ups finish, select **Save session** in the header. Enter a new session name (1–60 letters, numbers, spaces, hyphens or underscores, starting with a letter or number). Review the outputs, then select **Publish private layers**. Your account needs permission to create content and publish hosted feature layers, and the app origin must be allowed by both Portal and its hosting server.

The app saves the full analysis outputs, regardless of the timeline filter, to a new private folder of that name in **My Content**. Published items are named `Sites_<name>`, `Sectors_<name>`, `Calls_By_Site_<name>`, `Calls_By_Sector_<name>`, `TA_Bands_<name>`, `Sector_Lines_<name>`, `Sequence_Points_<name>` (3D by time; Z is analytical time height, not elevation), and `Sequence_Lines_<name>` (Track segments; lines show order, not travel routes). Service URLs use underscores in place of spaces and hyphens. Missing or empty outputs are listed and skipped; raw CSVs, map annotations, display settings, portal reference layers, and provider-estimated locations are not published by this workflow. This saves datasets, not a restorable app workspace.

An existing folder or service name blocks the save rather than overwriting content. If publishing stops partway through, the app lists verified items and any known incomplete item. Review the folder in Portal before trying again: partial items may remain, and the app does not delete or overwrite them. Keep the tab open until publishing finishes.

## Manage CSV field mappings

Open **Settings → CSV field mappings** to edit, duplicate, reset, or create profiles. Each profile has separate **Load towers** and **Call matching** mappings. Enter one possible CSV header per line, in priority order. The built-in **Normalized antenna keys** and report-family profiles are opt-in: select them under **Default profiles for new uploads** for towers, calls, or both. They prefill supported columns but require manual validation. They are not current carrier schemas; duplicate a starter for a specific return and check it against the carrier legend and dated tower inventory. Existing saved profiles and preferences are retained; use **Reset to starter defaults** to adopt the new built-in aliases if you previously edited a starter.

The original 2019 starters are still available. New starters cover AT&T mobility voice (2025 key), T-Mobile CDR with location and Sprint legacy CDMA (2023 guide), UScellular VoLTE and Messaging v4.1 (2025), and the historical Verizon VoLTE form. Verizon’s original legacy CDR starter also accepts `MDN` and `Seizure Dt Tm`. Select a starter in Settings to see its preparation note. These additions do not define native tower-sheet schemas.

Before uploading, resolve each sector against the dated lookup. Use a text `antenna_key` in the tower CSV and matching `first_antenna_key` in the call CSV; preserve leading zeros and original hex. Use `last_antenna_key` only for a verified additional serving sector of the same subscriber, never the opposite party’s sector. The app does not parse packed carrier IDs, translate switch or face codes, or join split date and time columns for these profiles. Stage `start_time` with an explicit UTC offset, `subscriber_phone` for the verified subscriber, `destination_phone` only for the documented called party, and `duration_seconds` after confirming the units. The tower importer expects WGS84 longitude and latitude; reproject other datums (including NAD83) before uploading. Confirm beamwidth format and supply a documented radius or explicitly enter a modeling assumption. There are no built-in profiles for providers without verified headers.

By default the app compares headers on upload and fills the matching columns from a suggested profile or falls back to the generic profile when there is no clear match. You can also choose a preferred profile separately for towers and calls. Review suggestions before validation. Profiles are saved in the current browser and do not store CSV rows or infer units, time zones, or coordinate systems.

## Map views and layers

Select **Map** in the left workflow rail to switch views and manage layers from one panel. Use **2D map layers** to show or hide analysis and reference layers. Visibility changes don’t change the underlying results or the timeline filter. Open a layer’s **Menu → Layer details → Legend** to show or hide its symbols without changing its visibility. The legends for **Call records** and **Call sectors** show the destination colors in the selected time range. After successful call matching, **Tower sites**, **Tower sectors**, and **Sector lines** are hidden. The matched call layers are separate: **Call records** shows calls by site and **Call sectors** shows modeled coverage. Both use the same color for the same destination phone number, including in **3D by time**. Gray indicates no confirmed destination. Timeline filtering does not change a destination’s assigned color. Turn any of these layers back on in the layer list. **Call sectors** labels show destination, start time in the selected time zone, and duration when available. In 2D, calls sharing a label location are grouped; narrow the timeline to see individual calls. In **3D by time**, the matched call sector polygons and their labels appear at the corresponding call heights and follow the timeline filter. These polygons represent modeled coverage, not device locations.

When time results are available, open **Map** and select **3D by time**. Select **2D** in the same panel or **Back to 2D map** above the scene to return without losing your map position. Both views use the same horizontal timeline and playback controls beneath the map area. Switching views pauses playback without resetting the selected range, step interval, or speed. Drag the range handles, use **Previous** and **Next** to step manually, or choose **Play** to advance automatically. Open **Options** for **Step interval**, **Playback speed**, the tower and sector outline filter, and the map key. The step interval selects individual call times or fixed time windows; empty windows are skipped. Playback speed changes how quickly playback advances, not the size of each window. **Full range** restores all calls.

## Add portal layers

Sign in to the configured portal and open **Map** on the left rail. **Browse portal layers** loads accessible layers without a search. Narrow the list to **My content**, **My groups**, or **My organization**, or search by title, tag, or item ID. Check the layers you want and choose **Add selected**. Use the layer list to control visibility, and **Added reference layers** to zoom to or remove a layer. Reference layers are for display in the 2D map only; they are not analysis inputs and are not saved to the portal.

## Explore the charts

Select **Charts** in the right rail. ArcGIS Charts Components render call totals by sector, tower, destination, and hour. **Calls by weekday and hour** uses a calendar heat chart with weekday rows and hour columns, showing exact counts in the cells. The timeline filters every chart. In the right rail, open **Settings → Time zone** to follow system time (default), use UTC, or choose a named time zone. The preference is saved in this browser and applies to the timeline, records, chart buckets, pop-ups, and printed reports. It also supplies the time zone for offset-free CSV timestamps at validation. Changing the setting does not reinterpret previously validated inputs until you validate the CSV again. Job diagnostics retain UTC for correlation with server logs. Sector and tower charts count matched calls only; the other charts include all records in the selected range. **View chart data** opens the exact plotted counts. Charts use an in-memory table of aggregates and do not publish a hosted layer.

## Review sector usage, communication links, and devices

Open **Load fictional example** in the header to try all three views in the right rail. It replaces the active session data and annotations after confirmation. Alternatively, validate a call CSV in **Match calls**. The three views use the active single-source records, not counts of returned map features. They follow the inclusive timeline window for that source. The Multi-input workspace and Synchronized source review use separate inputs and a separate review window. Replacing a source, editing its mappings, or clearing the session invalidates old analysis; validate again after edits. The views do not submit jobs or publish anything.

- **Sector usage** counts source call starts by exact reported sector ID, including records without a tower match. Open the 2D overlay with **Show mapped sectors in 2D**. Count shading and the dashed comparison-only style are explained in the panel. The fictional example uses its own illustrative inventory. For an uploaded CSV, only unambiguous IDs with one-to-one corroboration in the current match results and an exact footprint match against the current tower output are painted; other IDs stay in the table. This deliberately skips cases such as duplicate IDs, duplicate timestamp/subscriber/sector tuples, missing geometry, or differences in output encoding. The overlay disappears outside this view. It represents modeled coverage, not device locations or verified assignments.
- In **Sector usage**, enable **Compare with another period** and enter UTC boundaries, independently of the timeline. Counts and differences are raw starts, not rates; overlapping periods can count the same record twice across periods. Select a nonzero count to inspect its original records (including source CSV fields when uploaded). Comparison records can be outside the timeline without changing the active window. Source references use CSV record numbering, which may differ from physical line numbers when there are blank or multiline rows.
- **Communication links** shows **undirected** recorded identifier pairs, with row counts and a drilldown. For a CSV, confirm against the provider documentation that the mapped subscriber and destination fields actually identify the two endpoints in those rows. If no endpoint is mapped or its meaning is unclear, leave the confirmation off. The graph shows up to 12 pairs and the table includes the rest. No direction, unique call count, personal identity, or relationship is inferred. Missing or placeholder endpoints are omitted.
- **Device comparison** compares two exact subscriber IDs that you enter from the same session. Select an inclusive timeline window of up to 31 days, then select **Compare selected lines**. After moving the window, run the comparison again. Compare `555-0101` and `555-0102` in the fictional example to see a candidate pair with the default five-minute gap. Two sector assignments are verified only within that constructed fixture. Uploaded records show side-by-side starts and reported IDs, with no same-sector leads computed: neither a raw ID nor a GP match is independent verification. A line is not necessarily a device or person, and a candidate pair does not establish co-location.

### Test the review workspace locally

From the repo root, install the test-only dependency with `python -m pip install playwright`, then run `python -m playwright install chromium` and `python tests/review-analyses.e2e.py`. To use an installed Chrome instead, set `CHROME_PATH` to its executable. The runner serves the app on a temporary localhost port, runs the three standalone module tests, and exercises the review workspace with fictional CSV rows and inline geometry. It loads the existing SDK, Calcite, and font assets from their CDNs, but substitutes a blank basemap and blocks live portal and geoprocessing requests. It does not validate an Enterprise deployment or the geometry encoding of live job outputs.

## Troubleshoot a job

Expand **ArcGIS error details** below the Run button to see the failure stage, the job ID when available, and the messages ArcGIS exposed to the browser. Use **Copy error details** and review the text before sharing it through an approved support channel. Browser blocks or server logging settings may limit what is shown.

If the job succeeded but an output could not be retrieved or validated, the app names the failed output(s). When at least one timing advance distance column is mapped, the app requests **Timing advance bands** and automatically adds them to the map when ArcGIS returns mappable polygons. If only an optional call output is unavailable (timing advance bands or provider-estimated call locations), the app still displays the matched calls and sectors and flags the missing layer. **Retry result retrieval** only fetches the failed outputs from the existing job; it does not submit a new job. Keep the same inputs and tab open. If ArcGIS has already removed the job outputs, they can no longer be retrieved by retrying.

## Multi-input workspace

The **Multi-input workspace** is a separate, in-memory workflow alongside the
existing single-source workflow. Add labeled call and inventory CSVs, review
each source's mappings and settings, validate, and explicitly associate each
call source with an inventory. Run the inventory job before call matching.
Changing or removing an input clears its dependent results; other inputs remain.
Clear session removes multi-input sources and their map layers as well.

The multi-input workflow currently submits only sector ID, subscriber,
timestamp and optional destination from calls. Other call fields remain local.
Use explicit time zones and offsets; ambiguous or nonexistent local times are
rejected for correction. Inventory dates and modeling assumptions require
review. Invalid rows are shown locally; duplicate inventory IDs block the tower
job. The existing 8 MB input limit applies.
When using separate site, sector and network columns, component values cannot
contain `|`; combined ID columns are used as supplied.

GP results are attributed to the source job, but the service's output-to-row
identity has not been verified. Therefore valid call rows remain **unresolved**,
not inferred matched or unmatched; rejected rows retain their reasons.
Subscribers are not verified people or devices. Tower/sector geometry is not a
device location and a sequence is not a route. Existing single-source records,
reports and Portal publication do not include multi-input sources or their
outputs. Hide multi-input map layers before printing a single-source report.
Source cards flag missing or unrenderable geometries by output kind; returned
source results are retained even when some geometries cannot be drawn.
GP submission requires confirmation and sends selected data to the configured
Enterprise services; retention and permissions are deployment-dependent and
not verified by the workspace. Do not
use real records in a public demo.

### Synchronized source-row review

Open **Synchronized source review (records)** alongside the multi-input
workspace. Validated call sources are included independently; select or exclude
each source without changing another. The source roster shows full-input status
counts, while the review table counts only included sources within its shared
inclusive window. Rejected rows with independently valid times remain in the
window; unavailable, invalid or DST-ambiguous times are listed separately,
outside the window count. Validate a source before its rows are available for
review. Record buttons show the source, original row values, validation status,
input time zone and known reasons. A subscriber value is not a verified device
or person; an unresolved row is not a confirmed match or non-match.

Enter window bounds with explicit UTC offsets, or use **Full range** and the
previous/next event-time buttons. Equal instants are grouped and empty intervals
are skipped when stepping. The display time-zone setting changes formatting,
not the source's previously normalized instants. An empty interval does not
establish that no activity occurred.

**Partial implementation:** the current service does not provide verified
feature-to-row lineage or a verified common 3D time basis. This review therefore
does not synchronize its records with the 2D map, 3D scene, legacy timeline,
legacy charts or legacy records, and cannot select a map feature from a row.
While the review is open, multi-input layers are removed from the map to avoid
presenting unfiltered results as synchronized; the visible map/scene may still
contain legacy or reference data. A persistent notice identifies that
distinction. Close review to restore the multi-input layers. The roster's
separate **Show source results outside review** control shares the source-level
visibility preference with the multi-input card; individual layer-list
visibility can also affect what is shown after review closes. Source inclusion
does not change that map preference. Close review before printing: the existing
report is single-source only and never includes multi-input review records.

The shared window and source selections are in-memory only; clear session
removes them. No source data is uploaded or persisted by opening review.
Unmatched or unresolved rows remain accessible when supplied, without a
fabricated reason or map association. A sector is not a measured location;
shared sectors do not establish co-location, identity, communication or a
route.

For review integration, `window.__app['multi-input-workspace'].snapshot()`
returns source IDs, versions, associations, counts, visibility and unverified lineage.
`describe(id, version)` and `readRows(id, version)` return copies only for the
current validated version, otherwise `null`. Rows and source descriptions can
contain sensitive data; this in-page API is not an authorization boundary and
does not establish output-to-row lineage.
