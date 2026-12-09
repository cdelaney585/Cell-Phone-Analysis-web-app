# Cell Phone Analysis web app

Static port of the Cell Phone Analysis workspace for GitHub Pages. It does not need ProWork, `arcctl`, npm, or a build step at runtime. The fictional example loads on startup. Do not upload or use real case data on the public demo site.

## Publish the fictional demo

1. Sign in to GitHub as `cdelaney585` and create the repository **`Cell-Phone-Analysis-web-app`**. GitHub repository names cannot contain spaces; the site title retains them. Make the repository public only if approved for public demo source; otherwise check whether your GitHub plan supports Pages with your required visibility. A private repository does not guarantee a private site.
2. Upload the contents of `C:\CellPhoneAnalysisWebApp` to the repository root, retaining the `modules/` folder. Upload only the source in this folder, not case spreadsheets, result files, credentials, or internal endpoints.
3. In **Settings → Pages**, set **Source** to **Deploy from a branch**, select `main` and `/(root)`, and save.
4. After Pages reports a successful deployment, open `https://cdelaney585.github.io/Cell-Phone-Analysis-web-app/`. The URL assumes the exact casing above.

For local preview: run `py -3 -m http.server 8000 --bind 127.0.0.1 --directory C:\CellPhoneAnalysisWebApp` and visit `http://127.0.0.1:8000/`. An internet connection is needed for the ArcGIS SDK and basemap.

## Enable live tower jobs in an approved deployment

Leave `config.js` blank for the public fictional demo. For approved use, prefer an agency-managed HTTPS deployment. In the Enterprise portal, register a browser app and add the deployed site URL as an exact redirect URI (including the trailing slash). In `config.js`, set the Portal URL, OAuth **client ID**, and full HTTPS URL of the **Cell Site Records To Feature Class** GP task, with its task name URL-encoded. This source is public on a public site; no client secret, token, or private endpoints belong here.

Verify that the browser can reach the Portal and GP server, that cross-origin requests from the deployment origin are permitted as needed, and that an ordinary investigator can run and retrieve this task. Use fictional data first. Sign in before loading the CSV since OAuth may reload the page. After validation, enter an appropriate local projected WKID and click **Run tower job**. The app reports ArcGIS job progress and applies both tower points and sector polygons to the map when ready. Other GP results are still imported manually. The project is not a substitute for agency data handling, access control, or retention policy.
