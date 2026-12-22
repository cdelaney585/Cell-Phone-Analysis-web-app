"""Offline browser test for the tower import and job controllers.

Run with Playwright for Python and Chromium (or set CHROME_PATH).
Every request is intercepted; only local JS modules and fictional fixtures load.
"""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'http://tower-fixture.test'
FIXTURE = '''<!doctype html><meta charset="utf-8">
<div id="workflow-setup"><section data-step="sites"><div id="workflow-sites">
  <section><div><input type="file" accept=".csv"></div></section>
</div></section></div>
<calcite-button id="clear-session">Clear session</calcite-button>
<div id="gp-progress"><span></span></div>
<script type="module">
import {install as importCoverage} from '/modules/cdr-tower-import-coverage.js';
import {install as installJob} from '/modules/pages-tower-job.js';
import {createCaseSetupStep} from '/modules/case-setup-step.js';
import {JobDiagnostic} from '/modules/job-diagnostics.js';
import {parseCombinedImportCsv} from '/modules/cdr-combined-tabular-source.js';
// Minimal Calcite contracts and workspace upload shell; real coverage and job logic.
customElements.define('calcite-select', class extends HTMLElement {
  get value() { return this.override ?? [...this.children].find(o => o.selected)?.value ?? ''; }
  set value(value) { this.override = value; }
});
window.__app = {};
window.__prowork = {module: id => ({setController: c => __app[id] = c, onTeardown() {}})};
window.__esriView = {};
window.$arcgis = {import: async () => [class {constructor({wkid}){this.isGeographic=wkid===4326;}}]};
const towerReview = createCaseSetupStep('tower-review','3. Review tower parameters and run','Complete steps 1 and 2.');
const columns = document.createElement('div');
columns.dataset.towerColumns = '';
towerReview.body.append(columns);
document.querySelector('#workflow-sites').append(towerReview.element);
let revision = 0;
window.fixture = {submissions: [], applied: 0, retried: 0};
__app['cdr-workspace'] = {
  towerReview, invalidateAnalysisInventory() {}, jobSnapshot: () => ({revision}),
  applyJobResult() { fixture.applied++; revision++; },
  jobGeometryCount: () => 1, zoomToJobResults: async () => true,
};
document.querySelector('input').addEventListener('change', async event => {
  const box = document.querySelector('[data-tower-columns]');
  const form = document.createElement('div');
  form.dataset.towerColumnForm = '';
  const file = event.target.files[0];
  form.towerSource = {role: 'sites', table: parseCombinedImportCsv(await file.text(), file.name)};
  const headers = ['Cell ID','','','','Longitude','Latitude','Azimuth'];
  for (const header of headers) {
    const label = document.createElement('calcite-label');
    const select = document.createElement('calcite-select');
    select.value = header;
    label.append(select); form.append(label);
  }
  box.replaceChildren(form);
  await __app['cdr-tower-import-coverage'].setSource(form);
  __app['pages-tower-job'].sourceChanged(true);
});
document.querySelector('#clear-session').addEventListener('click', () => {
  __app['pages-tower-job'].sourceChanged(false);
  __app['cdr-tower-import-coverage'].clearSource();
  document.querySelector('[data-tower-columns]').replaceChildren();
});
const enterprise = {
  available: kind => kind === 'sites',
  async run(input, wkid, onStatus) {
    if (fixture.signedOut) throw Error('Sign in to ArcGIS Enterprise before running this tool.');
    fixture.submissions.push({input, wkid});
    onStatus('Mock submission in progress');
    return new Promise((resolve, reject) => {
      fixture.complete = () => resolve({});
      fixture.failRetrieval = () => {
        const error = new JobDiagnostic('Mock result retrieval failed.', {tool:'Tower job', stage:'Result retrieval'});
        error.retry = async () => { fixture.retried++; return {}; };
        reject(error);
      };
    });
  },
};
await importCoverage('cdr-tower-import-coverage', {});
await installJob('pages-tower-job', {enterprise: location.search ? undefined : enterprise});
</script>'''


def run(browser):
    page = browser.new_page()
    errors, unexpected = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: (errors.append('Unexpected extra confirmation'), dialog.dismiss()))

    def route(request):
        url = request.request.url
        if url in (ORIGIN + '/', ORIGIN + '/?offline'):
            request.fulfill(content_type='text/html', body=FIXTURE)
        elif url.startswith(ORIGIN + '/modules/'):
            path = ROOT / 'modules' / url.rsplit('/', 1)[1]
            request.fulfill(content_type='text/javascript', body=path.read_text(encoding='utf-8'))
        else:
            unexpected.append(url)
            request.abort()

    page.route('**/*', route)
    page.goto(ORIGIN + '/')
    job = page.locator('#workflow-setup #workflow-sites [data-job=sites]')
    run_job = job.get_by_text('Run tower job', exact=True)
    expect(run_job).to_have_count(1)
    expect(page.get_by_text('Validate parameters', exact=True)).to_have_count(0)

    def upload(radius_header, radius=500):
        csv = f'Cell ID,Longitude,Latitude,Azimuth,Half Beamwidth,{radius_header}\nLAB-001,-118,34,90,30,{radius}\n'
        page.locator('input[type=file]').set_input_files({'name': 'fictional-towers.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()})
        expect(page.locator('[data-coverage-mapping]')).to_have_count(1)

    def set_control(control, value, event):
        control.evaluate('''(el, [value, event]) => {
          el.value = value; el.dispatchEvent(new CustomEvent(event, {bubbles:true}));
        }''', [value, event])

    expect(run_job).to_be_hidden()
    upload('Radius Meters', radius=-1)
    expect(run_job).to_be_hidden()
    wkid = page.locator('[data-tower-wkid] calcite-input-number')
    expect(page.locator('#tower-location')).to_be_visible()
    set_control(wkid, '32611', 'calciteInputNumberInput')
    run_job.click()
    expect(job).to_contain_text('Row 2: radius must be greater than 0')
    assert page.evaluate('fixture.submissions.length') == 0
    upload('Radius')
    run_job.click()
    expect(job).to_contain_text('1 required field is missing')
    expect(page.locator('#tower-review-toggle')).to_have_attribute('aria-expanded', 'true')
    unit = page.locator('[data-coverage-mapping] calcite-select').last
    expect(unit).to_have_attribute('aria-invalid', 'true')
    assert page.evaluate('fixture.submissions.length') == 0
    set_control(unit, 'METERS', 'calciteSelectChange')

    page.evaluate('fixture.signedOut = true')
    run_job.click()
    expect(job).to_contain_text('Sign in to ArcGIS Enterprise')
    assert page.evaluate('fixture.submissions.length') == 0
    page.evaluate('fixture.signedOut = false')

    run_job.click()  # No separate validation click or confirmation.
    expect(job).to_contain_text('Mock submission in progress')
    expect(run_job).to_have_js_property('loading', True)
    expect(run_job).to_have_js_property('disabled', True)
    run_job.evaluate('el => el.click()')  # Exercise the JS guard even if a click slips through.
    assert page.evaluate('''() => {
      const [job] = fixture.submissions;
      const row = job.input.in_table.features[0].attributes;
      return fixture.submissions.length === 1 && job.wkid === 32611 &&
        row.SyntheticID === 'LAB-001' && row.Beamwidth === 60 && row.Radius === 500 && job.input.radius_unit === 'Meters';
    }''')
    page.evaluate('fixture.complete()')
    expect(job).to_contain_text('Tower points and sectors added to the map')

    # Editing after validation clears the preview and invalidates in-flight results.
    run_job.click()
    expect(job).to_contain_text('Mock submission in progress')
    set_control(unit, '', 'calciteSelectChange')
    page.evaluate('fixture.complete()')
    expect(job).to_contain_text('Results were not applied')
    run_job.click()
    expect(job).to_contain_text('1 required field is missing')
    assert page.evaluate('[fixture.submissions.length, fixture.applied]') == [2, 1]

    set_control(unit, 'METERS', 'calciteSelectChange')
    run_job.click()
    expect(job).to_contain_text('Mock submission in progress')
    page.evaluate('fixture.failRetrieval()')
    expect(job).to_contain_text('Mock result retrieval failed')
    job.get_by_text('Retry result retrieval', exact=True).click()
    expect(job).to_contain_text('Tower points and sectors added to the map')
    assert page.evaluate('[fixture.submissions.length, fixture.retried, fixture.applied]') == [3, 1, 2]

    run_job.click()
    expect(job).to_contain_text('Mock submission in progress')
    page.locator('#clear-session').click()
    page.evaluate('fixture.complete()')
    expect(job).to_contain_text('Results were not applied')
    expect(run_job).to_be_hidden()
    expect(page.locator('[data-coverage-mapping]')).to_have_count(0)
    assert page.evaluate('[fixture.submissions.length, fixture.applied]') == [4, 2]

    page.goto(ORIGIN + '/?offline')
    expect(run_job).to_have_count(0)
    upload('Radius Meters')
    set_control(wkid, '32611', 'calciteInputNumberInput')
    job.get_by_text('Validate tower inputs', exact=True).click()
    expect(job).to_contain_text('You can preview and copy them in step 3')
    expect(page.get_by_text('Copy tower job inputs', exact=True)).to_have_js_property('disabled', False)
    assert page.evaluate('fixture.submissions.length') == 0
    assert not errors, errors
    assert not unexpected, unexpected
    print('PASS: invalid inputs never submit; one-click submission; duplicate guard; stale edits and clear; retrieval-only retry; offline validation')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), args=['--disable-background-networking'])
        try:
            run(browser)
        finally:
            browser.close()
