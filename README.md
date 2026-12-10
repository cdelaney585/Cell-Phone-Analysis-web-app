# Cell Phone Analysis web app

Static ArcGIS Maps SDK app for GitHub Pages. It does not require ProWork, `arcctl`, npm, or a build step at runtime. The workspace starts without case data. Choose **Try fictional example** to load the sample. To switch between light and dark mode, open **Settings** on the right rail. Do not upload or use real case data on a public demo site.

## Deploy

Commit and push from `C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` to the branch serving `cdelaney585/Cell-Phone-Analysis-web-app`. Pages should deploy from `main` → `/(root)` if using the default setup. After a successful Pages deployment, open `https://cdelaney585.github.io/Cell-Phone-Analysis-web-app/`. Keep `index.html`, the JS and CSS files, and `modules/` in the repository root. Never commit case spreadsheets, job outputs, credentials, or private endpoints.

For local preview: run `py -3 -m http.server 8000 --bind 127.0.0.1 --directory C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` and open `http://127.0.0.1:8000/`. The SDK and basemap need internet access. OAuth requires a registered redirect for the URL used; local preview is not a substitute for testing the deployed redirect.

## ArcGIS Enterprise setup

For a standalone fictional demo, leave the URLs and client ID blank. For an approved Enterprise-connected deployment, register the exact deployed URL, including the trailing slash, as an OAuth browser redirect. In `config.js`, use the portal base URL, the OAuth **client ID** (not the client secret), and the approved full HTTPS task URLs, including the URL-encoded task names. On Pages, these configuration values are publicly readable. Ensure users can reach the Enterprise server, the relevant CORS settings allow the site origin (for this Pages site: `https://cdelaney585.github.io`), and the investigator account can access all five tasks.

## Run the tools

1. **Sign in to Portal** before choosing files, since the sign-in redirect may reload the page.
2. Under **Load towers**, select a tower CSV, then review the mappings and select **Validate tower inputs** in **Confirm spreadsheet columns**. This collapsible section also contains the output WKID controls. The output WKID defaults to Web Mercator (3857). **Refresh from map extent** suggests a WGS 84 UTM zone if the current extent fits one standard zone, otherwise it suggests Web Mercator. Select **Use suggested WKID** to apply it, or enter a different projected WKID. The app still reads tower CSV longitude and latitude as WGS 84 (4326).
3. Click **Run tower job**. After it succeeds, the app uses the returned tower points to run **Generate Sector Lines** automatically if that tool is configured. No call data is required for this step.
4. Under **Load call records**, select a call CSV, map its columns and click **Validate columns**, then **Run call matching**. Use the same combined cell IDs as the tower CSV and ISO-style timestamps (for example, `2026-01-15 12:00:00`). If a start or end timestamp has no UTC offset, validation uses **Settings → Time zone**. Explicit offsets take precedence. Common spreadsheet timestamps with AM/PM or numeric dates are also accepted. When the file does not establish Month/Day versus Day/Month, select **Numeric date order** under **Call timing**. With no explicit offset, repeated clock times use the earlier occurrence and skipped clock times move forward by the size of the clock change. Validation reports these adjustments; an explicit offset takes precedence. The app retains the original call rows to review unmatched records and destination details.
5. When **Run call matching** returns matched points, it automatically runs **Track segments** and then **3D by time** if configured. Track segments and time-enabled points are added to the map, and the **3D time view** opens automatically. The tool panels show the individual results or errors; use **Open 3D time view** to reopen the scene without running another job.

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

## Add portal layers

Sign in to the configured portal and open **Add portal layers** at the upper right of the map. Search by name, tag, or item ID, or search with an empty field to browse. Add compatible layers you have permission to access, then show, hide, zoom to, or remove them from the same panel. Layers are for display only: they are not inputs to the case tools, and additions are not saved to the portal.

## Explore the charts

Select **Charts** in the right rail. ArcGIS Charts Components render call totals by sector, tower, destination, hour, or weekday and hour (stacked columns). The timeline filters every chart. In the right rail, open **Settings → Time zone** to follow system time (default), use UTC, or choose a named time zone. The preference is saved in this browser and applies to the timeline, records, chart buckets, pop-ups, and printed reports. It also supplies the time zone for offset-free CSV timestamps at validation. Changing the setting does not reinterpret previously validated inputs until you validate the CSV again. Job diagnostics retain UTC for correlation with server logs. Sector and tower charts count matched calls only; the other charts include all records in the selected range. **View chart data** opens the exact plotted counts. Charts use an in-memory table of aggregates and do not publish a hosted layer.

## Troubleshoot a job

Expand **ArcGIS error details** below the Run button to see the failure stage, the job ID when available, and the messages ArcGIS exposed to the browser. Use **Copy error details** and review the text before sharing it through an approved support channel. Browser blocks or server logging settings may limit what is shown.

If the job succeeded but an output could not be retrieved or validated, the app names the failed output(s). When at least one timing advance distance column is mapped, the app requests **Timing advance bands** and automatically adds them to the map when ArcGIS returns mappable polygons. If only an optional call output is unavailable (timing advance bands or provider-estimated call locations), the app still displays the matched calls and sectors and flags the missing layer. **Retry result retrieval** only fetches the failed outputs from the existing job; it does not submit a new job. Keep the same inputs and tab open. If ArcGIS has already removed the job outputs, they can no longer be retrieved by retrying.
