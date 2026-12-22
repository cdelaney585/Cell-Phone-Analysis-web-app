"""Network-blocked integration test for Case setup. Run with Playwright and Chromium.

Set CHROME_PATH to an installed Chrome if needed. Mocks the SDK and unrelated review UI;
runs the real navigation, workspace, and tower and call controllers.
"""
import os
import re
import runpy
from base64 import b64decode
from xml.sax.saxutils import escape
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'http://case-setup-fixture.test'
BOOT = '''<script>
const fixture = window.fixture = {submissions: []};
customElements.define('arcgis-map', class extends HTMLElement {
  viewOnReady(){this.view={goTo:async()=>{}};this.map={add(){},addMany(){}};}
});
customElements.define('calcite-select', class extends HTMLElement {
  get value(){return this.override ?? [...this.children].find(o=>o.selected)?.value ?? '';}
  set value(value){this.override=value;}
});
for(const name of ['arcgis-sketch','calcite-button','calcite-panel','calcite-dialog','calcite-block','calcite-slider','calcite-input-number'])
  customElements.define(name, class extends HTMLElement {});
class Collection extends Array { toArray(){return [...this];} }
class GraphicsLayer {
  constructor(props){Object.assign(this,props);this.graphics=new Collection();}
  addMany(items){this.graphics.push(...items);}
  removeAll(){this.graphics.length=0;}
}
const taskKind = url => new URL(url).pathname.split('/')[1];
const gp = {submitJob: async url => {
  const kind=taskKind(url);
  if(kind==='sites' && fixture.rejectTower){fixture.rejectTower=false;throw Error('Fictional tower submission failed');}
  const jobId='MOCK-'+(fixture.submissions.length+1);
  fixture.submissions.push({kind});
  return {jobId, jobStatus:'esriJobSubmitted', waitForJobCompletion:()=>kind==='calls'?
    new Promise(resolve=>{fixture.complete=resolve;}):Promise.resolve()};
}};
const request = async url => {
  const kind=taskKind(url), key=url.split('/').at(-1);
  const spatialReference={wkid:4326};
  const geometry=key==='out_sector_feature_class'?{rings:[[[-118,34],[-118,35],[-117,35],[-118,34]]]}:{x:-118,y:34};
  const attributes={OBJECTID:1,UNIQUEID:'LAB-001',SUBSCRIBER:'6305550100',STARTTIME:Date.UTC(2026,0,16,12)};
  return {data:{value:{spatialReference,fields:[{name:'STARTTIME'},{name:'SUBSCRIBER'}],
    features:kind==='sites'&&fixture.emptyTowers?[]:[{geometry,attributes}]}}};
};
const identity={registerOAuthInfos(){},checkSignInStatus:async()=>{
  if(fixture.holdAuth){fixture.holdAuth=false;await new Promise(resolve=>{fixture.resumeAuth=resolve;});}
}};
window.$arcgis={import:async names=>names.map(name=>{
  if(name.includes('GraphicsLayer'))return GraphicsLayer;
  if(name.endsWith('/Graphic.js'))return class {constructor(props){Object.assign(this,props);}};
  if(name.includes('jsonUtils'))return {fromJSON:g=>g};
  if(name.includes('reactiveUtils'))return {watch:()=>({remove(){}})};
  if(name.includes('labelPointOperator'))return {execute:()=>null};
  if(name.includes('OAuthInfo')||name.includes('SpatialReference'))return class {};
  if(name.includes('IdentityManager'))return identity;
  if(name.includes('geoprocessor'))return gp;
  if(name.endsWith('/request.js'))return request;
  throw Error('Unexpected SDK import: '+name);
})};
</script>'''
CONFIG = '''import {jobs} from './modules/gp-workflow.js';
export const config={portalUrl:'https://fictional-portal.invalid',oauthClientId:'fixture',
  ...Object.fromEntries(['sites','calls'].map(k=>[jobs[k].url,`https://fictional-gp.invalid/${k}/GPServer/${jobs[k].name}`]))};'''
MODULES = ['cdr-workspace', 'cdr-tower-import-coverage', 'pages-tower-job',
           'pages-derived-jobs', 'review-analyses', 'pages-analysis-rail']


def run(browser):
    page = browser.new_page(viewport={'width': 1000, 'height': 800}, service_workers='block')
    errors, unexpected = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: (errors.append('Unexpected confirmation'), dialog.dismiss()))

    def route(request):
        url = request.request.url
        path = url.removeprefix(ORIGIN + '/').partition('?')[0]
        if not url.startswith(ORIGIN + '/'):
            unexpected.append(url)
            request.abort()
        elif not path:
            html = (ROOT / 'index.html').read_text(encoding='utf-8')
            html = re.sub(r'^.*https://js\.arcgis\.com/.*\n', '', html, flags=re.M)
            html = html.replace('<script type="module" src="./app.js"></script>',
                                BOOT + '<script type="module" src="./app.js"></script>')
            request.fulfill(content_type='text/html', body=html)
        elif path == 'config.js':
            request.fulfill(content_type='text/javascript', body='export const config={};' if page.url.endswith('?offline') else CONFIG)
        elif path == 'app.js':
            app = (ROOT / path).read_text(encoding='utf-8')
            app, count = re.subn(r'const modules = \[.*?\];', f'const modules = {MODULES};', app, flags=re.S)
            assert count == 1
            request.fulfill(content_type='text/javascript', body=app)
        elif path == 'modules/review-analyses.js':
            request.fulfill(content_type='text/javascript', body="export function install(id){__app[id]={show(){}};}")
        elif path.startswith('modules/') or path in ('styles.css', 'theme-navy-gold.css'):
            request.fulfill(path=str(ROOT / path))
        elif path == 'favicon.ico':
            request.fulfill(status=204)
        else:
            unexpected.append(url)
            request.abort()

    def upload(scope, name, csv):
        scope.locator('input[type=file]').set_input_files(
            {'name': name, 'mimeType': 'text/csv', 'buffer': csv.encode()})

    def submitted(*kinds):
        assert page.evaluate('fixture.submissions.map(job=>job.kind)') == list(kinds)

    page.route('**/*', route)
    page.goto(ORIGIN + '/')
    page.wait_for_function("document.querySelector('#startup-status').hidden || document.querySelector('#startup-status').textContent.includes('could not start')")
    assert page.locator('#startup-status').is_hidden(), errors
    page.set_viewport_size({'width': 1440, 'height': 900})
    rail = page.get_by_role('navigation', name='Case workflows')
    setup = rail.get_by_role('button', name='Case setup')
    pane = page.locator('#workflow-setup')
    towers = page.locator('#workflow-sites')
    calls = page.locator('#workflow-calls')
    readiness = page.locator('#case-setup-readiness')
    expect(setup).to_have_attribute('aria-expanded', 'true')
    expect(pane.get_by_role('heading', level=2)).to_have_text(['1. Load towers', '2. Match calls'])
    expect(readiness).to_contain_text('No current tower inventory')
    for step in (towers, calls):
        expect(step).to_be_visible()
        expect(step.locator('input[type=file]')).to_have_count(1)
        expect(step.locator('input[type=file]')).to_have_js_property('multiple', False)

    # Keyboard jumps move focus to the announced step, without running anything.
    jump = pane.get_by_role('button', name='Jump to Match calls')
    back = pane.get_by_role('button', name='Back to Load towers')
    jump.press('Enter')
    expect(pane.get_by_role('heading', name='2. Match calls')).to_be_focused()
    back.press('Space')
    expect(pane.get_by_role('heading', name='1. Load towers')).to_be_focused()
    submitted()

    run_calls = calls.get_by_text('Run call matching', exact=True)
    run_towers = towers.get_by_text('Run tower job', exact=True)
    tower_status = towers.locator('[data-job=sites] small[role=status]')
    call_status = calls.locator('[data-job=calls] small[role=status]')
    expect(run_calls).to_have_count(1)
    expect(run_towers).to_have_count(1)
    call_csv = 'Cell ID,StartTime,Subscriber,Direction\nLAB-001,2026-01-16T12:00:00Z,6305550100,Outgoing\n'
    upload(calls, 'fictional-calls.csv', call_csv)
    expect(calls.locator('[data-call-direction]')).to_have_js_property('value', 'Direction')
    run_calls.click()
    expect(call_status).to_contain_text('Run the tower job for the same case')
    submitted()

    upload(towers, 'fictional-towers.csv', 'Cell ID,Longitude,Latitude,Azimuth,Beamwidth,Radius Meters\nLAB-001,-118,34,90,60,500\n')
    expect(towers.locator('[data-coverage-mapping]')).to_have_count(1)
    wkid = towers.locator('[data-tower-wkid] calcite-input-number')
    wkid.evaluate("el=>{el.value='32611';el.dispatchEvent(new Event('calciteInputNumberInput',{bubbles:true}));}")
    # Changing this case during the authorization check must stop submission.
    page.evaluate('fixture.holdAuth=true')
    run_towers.click()
    page.wait_for_function("typeof fixture.resumeAuth === 'function'")
    towers.get_by_text('Allow reuse of this spreadsheet for calls').click()
    page.evaluate('fixture.resumeAuth()')
    expect(tower_status).to_contain_text('No job was submitted')
    submitted()
    towers.get_by_text('Allow reuse of this spreadsheet for calls').click()

    page.evaluate('fixture.rejectTower=true')
    run_towers.click()
    expect(tower_status).to_contain_text('No job ID was returned')
    expect(readiness).to_contain_text('check the status in Load towers')
    submitted()
    page.evaluate('fixture.emptyTowers=true')
    run_towers.click()
    expect(tower_status).to_contain_text('no mappable features')
    expect(readiness).to_contain_text('did not return both sites and sectors')
    submitted('sites')
    page.evaluate('fixture.emptyTowers=false')
    run_towers.click()
    expect(tower_status).to_contain_text('Tower points and sectors added')
    expect(readiness).to_contain_text('Tower inventory ready')
    submitted('sites', 'sites')

    # Switching panes keeps the same elements, CSV mappings and current inventory.
    page.evaluate("window.forms = ['workflow-sites','workflow-calls'].map(id=>document.getElementById(id))")
    for label in ('Map', 'Print'):
        control = rail.get_by_role('button', name=label)
        control.click()
        expect(control).to_have_attribute('aria-expanded', 'true')
        expect(setup).to_have_attribute('aria-expanded', 'false')
        expect(pane).to_be_hidden()
    setup.click()
    assert page.evaluate('forms.every(el=>document.getElementById(el.id)===el)')
    expect(wkid).to_have_js_property('value', '32611')
    expect(calls.locator('[data-call-direction]')).to_have_js_property('value', 'Direction')
    expect(readiness).to_contain_text('Tower inventory ready')

    run_calls.click()
    expect(call_status).to_contain_text('Job MOCK-3 submitted')
    page.evaluate('fixture.complete()')
    expect(call_status).to_contain_text('1 matched call points')
    expect(call_status).to_contain_text('Timing advance bands were not requested')
    expect(run_calls).to_have_js_property('loading', False)
    expect(setup).to_have_attribute('aria-expanded', 'true')
    submitted('sites', 'sites', 'calls')

    wkid.evaluate("el=>{el.value='3857';el.dispatchEvent(new Event('calciteInputNumberInput',{bubbles:true}));}")
    expect(readiness).to_contain_text('Tower inputs have changed')
    run_calls.click()
    expect(call_status).to_contain_text('Run the tower job for the same case')
    submitted('sites', 'sites', 'calls')
    page.get_by_text('Clear session', exact=True).click()
    expect(readiness).to_contain_text('No current tower inventory')

    page.set_viewport_size({'width': 320, 'height': 640})
    jump.press('Enter')
    expect(pane.get_by_role('heading', name='2. Match calls')).to_be_focused()
    expect(back).to_be_in_viewport()
    # Navigation and pane fit the compact grid without lateral scrolling.
    assert page.locator('#panel-left').evaluate('el=>el.scrollWidth<=el.clientWidth')
    back.press('Enter')
    expect(pane.get_by_role('heading', name='1. Load towers')).to_be_focused()

    page.goto(ORIGIN + '/?offline')
    expect(readiness).to_contain_text('No tower job or sign-in is needed')
    upload(calls, 'fictional-calls.csv', call_csv)
    calls.get_by_text('Validate call inputs', exact=True).click()
    expect(call_status).to_contain_text('Ready for local review. Nothing was submitted.')
    submitted()
    # Actual XLSX bytes through both role controls. Nothing is bound until a
    # worksheet is confirmed. Each row in Combined carries both kinds of data.
    def sheet(rows):
        return ''.join(
            f'<row r="{r}">' + ''.join(
                f'<c r="{chr(65+c)}{r}" t="inlineStr"><is><t xml:space="preserve">{escape(v)}</t></is></c>'
                for c, v in enumerate(values)) + '</row>' for r, values in rows)

    fixture = runpy.run_path(str(ROOT / 'tests/tabular-xlsx.e2e.py'))['fixture']
    headers = ['Cell ID', 'Longitude', 'Latitude', 'Azimuth', 'Beamwidth', 'Radius Meters',
               'StartTime', 'Subscriber', 'Direction', 'Original note']
    combined_row = ['LAB-001', '-118', '34', '90', '60', '500',
                    '2026-01-16T12:00:00Z', '0001', 'Outgoing', '  keep spaces  ']
    payload = fixture(worksheets=[
        ('Combined', sheet([(1, headers), (2, combined_row), (4, combined_row)])),
        ('Calls only', sheet([(1, ['Cell ID', 'StartTime', 'Subscriber']),
                              (5, ['LAB-001', '2026-01-16T12:00:00Z', '0002'])])),
        ('Bad duration', sheet([(1, ['Cell ID', 'StartTime', 'Subscriber', 'DurationSeconds']),
                                 (7, ['LAB-001', '2026-01-16T12:00:00Z', '0003', '-1'])])),
    ])
    workbook = {'name': 'fictional-case.XLSX',
                'mimeType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'buffer': b64decode(payload['data'])}

    def choose_xlsx(scope):
        control = scope.locator('input[type=file]')
        expect(control).to_have_attribute('accept', '.csv,.xlsx')
        control.set_input_files(workbook)
        picker = scope.locator('[data-xlsx-worksheet-picker]')
        expect(picker).to_have_count(1)
        expect(picker.get_by_role('button', name='Use this worksheet')).to_be_disabled()
        return picker

    tower_picker = choose_xlsx(towers)
    expect(towers.locator('[data-tower-column-form]')).to_have_count(0)
    tower_picker.get_by_role('combobox').select_option(label='Combined')
    expect(tower_picker.locator('tbody th')).to_have_text(['2', '4'])
    tower_picker.get_by_role('button', name='Use this worksheet').click()
    expect(towers).to_contain_text('fictional-case.XLSX / Combined · 2 source rows')
    towers.get_by_label('Allow reuse of this spreadsheet for calls').check()
    calls.get_by_text('Use tower spreadsheet for calls', exact=True).click()
    expect(calls).to_contain_text('fictional-case.XLSX / Combined · 2 source rows · Reused from Load towers')
    wkid.evaluate("el=>{el.value='32611';el.dispatchEvent(new Event('calciteInputNumberInput',{bubbles:true}));}")
    towers.get_by_text('Validate tower inputs', exact=True).click()
    expect(towers).to_contain_text('Collapsed 1 identical tower definition')
    validate = calls.get_by_text('Validate call inputs', exact=True)
    validate.click()
    assert page.evaluate("""() => {
        const {worksheet,rows,originals}=__app['cdr-workspace'].analysisSnapshot();
        return worksheet==='Combined' && rows.length===2 && rows[1].row===4 &&
          rows[1].sub==='0001' && originals[2].at(-1)==='  keep spaces  ';
    }""")

    picker = choose_xlsx(calls)
    picker.get_by_role('combobox').select_option(label='Calls only')
    expect(picker.locator('tbody th')).to_have_text(['5'])
    picker.get_by_role('button', name='Cancel').click()
    expect(calls).to_contain_text('Reused from Load towers')
    assert page.evaluate("__app['cdr-workspace'].analysisSnapshot().rows.length") == 2

    picker = choose_xlsx(calls)
    # Supersede with new XLSX (the older chooser must go away), then close
    # Case setup temporarily without losing either its source or new chooser.
    choose_xlsx(calls)
    rail.get_by_role('button', name='Map', exact=True).click()
    expect(pane).to_be_hidden()
    setup.click()
    expect(picker).to_be_visible()
    picker.get_by_role('combobox').select_option(label='Calls only')
    assert page.locator('#panel-left').evaluate('el=>el.scrollWidth<=el.clientWidth')
    picker.get_by_role('button', name='Use this worksheet').click()
    expect(calls).to_contain_text('fictional-case.XLSX / Calls only · 1 source row')
    expect(towers).to_contain_text('fictional-case.XLSX / Combined')
    validate.click()
    assert page.evaluate("""() => {
        const s=__app['cdr-workspace'].analysisSnapshot();
        return s.worksheet==='Calls only' && s.rows[0].row===5 && s.rows[0].sub==='0002';
    }""")

    picker = choose_xlsx(calls)
    picker.get_by_role('combobox').select_option(label='Bad duration')
    picker.get_by_role('button', name='Use this worksheet').click()
    validate.click()
    expect(call_status).to_contain_text('Worksheet Bad duration row 7: Duration (seconds) must be a nonnegative number')

    choose_xlsx(towers)
    choose_xlsx(calls)
    page.get_by_text('Clear session', exact=True).click()
    expect(pane.locator('[data-xlsx-worksheet-picker]')).to_have_count(0)
    expect(pane.locator('[data-tower-column-form], [data-call-direction]')).to_have_count(0)
    submitted()
    print('PASS: real XLSX in both role controls, sparse row provenance, reuse, Cancel, supersession, retained chooser and session clear')
    assert not errors, errors
    assert not unexpected, unexpected
    print('PASS: ordered Case setup, keyboard jumps, compact layout, tower recovery, retained forms, one-click jobs and offline validation')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), args=['--disable-background-networking'])
        try:
            run(browser)
        finally:
            browser.close()
