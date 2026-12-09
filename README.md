# Cell Phone Analysis web app

Static ArcGIS Maps SDK app for GitHub Pages. It does not require ProWork, `arcctl`, npm, or a build step at runtime. The fictional sample loads on startup. Do not upload or use real case data on a public demo site.

## Deploy

Commit and push from `C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` to the branch serving `cdelaney585/Cell-Phone-Analysis-web-app`. Pages should deploy from `main` → `/(root)` if using the default setup. After a successful Pages deployment, open `https://cdelaney585.github.io/Cell-Phone-Analysis-web-app/`. Keep `index.html`, the JS and CSS files, and `modules/` in the repository root. Never commit case spreadsheets, job outputs, credentials, or private endpoints.

For local preview: run `py -3 -m http.server 8000 --bind 127.0.0.1 --directory C:\CellPhoneAnalysisWebApp\Cell-Phone-Analysis-web-app` and open `http://127.0.0.1:8000/`. The SDK and basemap need internet access. OAuth requires a registered redirect for the URL used; local preview is not a substitute for testing the deployed redirect.

## ArcGIS Enterprise setup

For a standalone fictional demo, leave the URLs and client ID blank. For an approved Enterprise-connected deployment, register the exact deployed URL, including the trailing slash, as an OAuth browser redirect. In `config.js`, use the portal base URL, the OAuth **client ID** (not the client secret), and the approved full HTTPS task URLs, including the URL-encoded task names. On Pages, these configuration values are publicly readable. Ensure users can reach the Enterprise server, the relevant CORS settings allow the site origin (for this Pages site: `https://cdelaney585.github.io`), and the investigator account can access all five tasks.

## Run the tools

1. **Sign in to Portal** before choosing files, since the sign-in redirect may reload the page.
2. Under **Load towers**, select and validate a tower CSV, enter a suitable local projected WKID, and click **Run tower job**. The app maps the returned tower points and sector polygons.
3. **Run sector lines** can use those tower points without call data.
4. Under **Load call records**, select a call CSV, map its columns and click **Validate columns**, then **Run call matching**. Use the same combined cell IDs as the tower CSV and timestamps with an explicit UTC offset. The app retains the original call rows to review unmatched records and destination details.
5. Under **Explore & print**, **Run track segments** and **Run 3D by time** use the matched call points. Open **3D time view** after its job succeeds. The app explicitly requests and checks Z values.

Jobs run one at a time in a tab. Each tool shows its job ID and status, and applies the outputs without a JSON download or upload. Use fictional data for the first end-to-end Enterprise test. Manual result imports remain available if needed. The app does not request hosted output feature services.
