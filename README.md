# Cell Phone Analysis web app

Static ArcGIS Maps SDK app for GitHub Pages. It does not require ProWork, `arcctl`, npm, or a build step at runtime. The fictional sample loads on startup. Do not upload or use real case data on a public demo site.

## Deploy

Commit and push from `C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` to the branch serving `cdelaney585/Cell-Phone-Analysis-web-app`. Pages should deploy from `main` → `/(root)` if using the default setup. After a successful Pages deployment, open `https://cdelaney585.github.io/Cell-Phone-Analysis-web-app/`. Keep `index.html`, the JS and CSS files, and `modules/` in the repository root. Never commit case spreadsheets, job outputs, credentials, or private endpoints.

For local preview: run `py -3 -m http.server 8000 --bind 127.0.0.1 --directory C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` and open `http://127.0.0.1:8000/`. The SDK and basemap need internet access. OAuth requires a registered redirect for the URL used; local preview is not a substitute for testing the deployed redirect.

## ArcGIS Enterprise setup

For a standalone fictional demo, leave the URLs and client ID blank. For an approved Enterprise-connected deployment, register the exact deployed URL, including the trailing slash, as an OAuth browser redirect. In `config.js`, use the portal base URL, the OAuth **client ID** (not the client secret), and the approved full HTTPS task URLs, including the URL-encoded task names. On Pages, these configuration values are publicly readable. Ensure users can reach the Enterprise server, the relevant CORS settings allow the site origin (for this Pages site: `https://cdelaney585.github.io`), and the investigator account can access all five tasks.

## Run the tools

1. **Sign in to Portal** before choosing files, since the sign-in redirect may reload the page.
2. Under **Load towers**, select and validate a tower CSV, and click **Run tower job**. The output WKID defaults to Web Mercator (3857) and can be overridden. Tower CSV longitude and latitude are still read as WGS 84 (4326); the output setting does not reinterpret input coordinates. The Run controls are shown even before files are loaded; they tell you which inputs are missing. The app maps the returned tower points and sector polygons.
3. **Run sector lines** can use those tower points without call data.
4. Under **Load call records**, select a call CSV, map its columns and click **Validate columns**, then **Run call matching**. Use the same combined cell IDs as the tower CSV and timestamps with an explicit UTC offset. The app retains the original call rows to review unmatched records and destination details.
5. Under **Explore & print**, **Run track segments** and **Run 3D by time** use the matched call points. Open **3D time view** after its job succeeds. The app explicitly requests and checks Z values.

Jobs run one at a time in a tab. Each tool shows its job ID and status, and applies the outputs without a JSON download or upload. Use fictional data for the first end-to-end Enterprise test. The app does not request hosted output feature services.

## Add portal layers

Sign in to the configured portal and open **Add portal layers** at the upper right of the map. Search by name, tag, or item ID, or search with an empty field to browse. Add compatible layers you have permission to access, then show, hide, zoom to, or remove them from the same panel. Layers are for display only: they are not inputs to the case tools, and additions are not saved to the portal.

## Explore the charts

Select **Charts** in the right rail. ArcGIS Charts Components render call totals by sector, tower, destination, hour, or weekday and hour (stacked columns). The timeline filters every chart. In the right rail, open **Settings → Time zone** to follow system time (default), use UTC, or choose a named time zone. The preference is saved in this browser and applies to the timeline, records, chart buckets, pop-ups, and printed reports. It does not change source timestamps or job inputs. Job diagnostics retain UTC for correlation with server logs. Sector and tower charts count matched calls only; the other charts include all records in the selected range. **View chart data** opens the exact plotted counts. Charts use an in-memory table of aggregates and do not publish a hosted layer.

## Troubleshoot a job

Expand **ArcGIS error details** below the Run button to see the failure stage, the job ID when available, and the messages ArcGIS exposed to the browser. Use **Copy error details** and review the text before sharing it through an approved support channel. Browser blocks or server logging settings may limit what is shown.

If the job succeeded but an output could not be retrieved or validated, the app names the failed output(s). **Retry result retrieval** only fetches the failed outputs from the existing job; it does not submit a new job. Keep the same inputs and tab open. If ArcGIS has already removed the job outputs, they can no longer be retrieved by retrying.
