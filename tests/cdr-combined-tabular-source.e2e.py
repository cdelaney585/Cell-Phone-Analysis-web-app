"""Fictional combined import regression. All browser requests are intercepted.

Run with Playwright and Chromium (or set CHROME_PATH to an installed Chrome).
"""
import os
import re
from pathlib import Path
from runpy import run_path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'http://combined-fixture.test'
# Reuse the existing test's SDK/GP fakes, not its test scenarios.
BOOT = run_path(str(ROOT / 'tests' / 'match-calls.e2e.py'))['BOOT']
CONFIG = '''import {jobs} from './modules/gp-workflow.js';
export const config={portalUrl:'https://fictional-portal.invalid',oauthClientId:'fixture',
  ...Object.fromEntries(['sites','calls'].map(k=>[jobs[k].url,`https://fictional-gp.invalid/${k}/GPServer/${jobs[k].name}`]))};'''
HEADERS = 'Cell ID,Call Cell,Longitude,Latitude,Azimuth,Half Beamwidth,Radius Meters,StartTime,Subscriber,Direction,Note'
FIRST = 'LAB-001,LAB-001,-118,34,90,30,500,2026-01-16T12:00:00Z,001,  IN  ,"fictional\nnote"'
SECOND = 'LAB-001,LAB-001,-118.0,34.00,90.0,30.0,500.00,2026-01-16T12:00:00Z,001,OUT,fixture'


def run(browser):
    page = browser.new_page(service_workers='block')
    errors, unexpected = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: (errors.append('Unexpected confirmation'), dialog.dismiss()))

    def route(intercept):
        path = intercept.request.url.removeprefix(ORIGIN)
        if path == '/':
            html = (ROOT / 'index.html').read_text(encoding='utf-8')
            html = re.sub(r'^.*https://js\.arcgis\.com/.*\n', '', html, flags=re.M)
            html = html.replace('<script type="module" src="./app.js"></script>', BOOT + '<script type="module" src="./app.js"></script>')
            html = html.replace('id="panel-right"', 'hidden id="panel-right"')
            intercept.fulfill(content_type='text/html', body=html)
        elif path == '/config.js':
            intercept.fulfill(content_type='text/javascript', body=CONFIG)
        elif path == '/app.js':
            app = (ROOT / 'app.js').read_text(encoding='utf-8')
            app, count = re.subn(r'const modules = \[.*?\];', "const modules = ['cdr-workspace','cdr-tower-import-coverage','pages-tower-job','pages-derived-jobs'];", app, flags=re.S)
            assert count == 1
            intercept.fulfill(content_type='text/javascript', body=app)
        elif path.startswith('/modules/'):
            intercept.fulfill(content_type='text/javascript', body=(ROOT / 'modules' / path.rsplit('/', 1)[1]).read_text(encoding='utf-8'))
        elif path in ('/styles.css', '/theme-navy-gold.css', '/favicon.ico'):
            intercept.fulfill(body='')
        else:
            unexpected.append(intercept.request.url)
            intercept.abort()

    page.route('**/*', route)
    page.goto(ORIGIN + '/')
    expect(page.locator('#startup-status')).to_be_hidden()
    sites, calls = page.locator('#workflow-sites'), page.locator('#workflow-calls')
    tower_job = sites.get_by_text('Run tower job', exact=True)
    call_job = calls.get_by_text('Run call matching', exact=True)
    tower_status, call_status = sites.locator('[data-job=sites] small'), calls.locator('[data-job=calls] small')
    opt_in = sites.get_by_role('checkbox', name='Allow reuse of this spreadsheet for calls')
    reuse = calls.get_by_text('Use tower spreadsheet for calls', exact=True)
    opt_in_state = lambda: opt_in.evaluate('(el) => [el.disabled, el.checked]')
    reuse_disabled = lambda: reuse.evaluate('(el) => el.disabled')
    tower_maps = sites.locator('[data-tower-column-form] > calcite-label calcite-select')
    call_maps = calls.locator('[data-call-columns] > div > calcite-label calcite-select')
    coverage = sites.locator('[data-coverage-mapping]')

    def upload(scope, name, content):
        scope.locator('input[type=file]').set_input_files({'name': name, 'mimeType': 'text/csv', 'buffer': content.encode()})

    def combined(second=SECOND):
        upload(sites, 'fictional-combined.csv', f'{HEADERS}\n{FIRST}\n\n{second}\n')
        expect(coverage).to_have_count(1)

    def set_control(control, value, event='calciteSelectChange'):
        control.evaluate('(el,[value,event])=>{el.value=value;el.dispatchEvent(new CustomEvent(event,{bubbles:true}));}', [value, event])

    assert opt_in_state() == [True, False]
    assert reuse_disabled()
    set_control(sites.locator('[data-tower-wkid] calcite-input-number'), '32611', 'calciteInputNumberInput')
    combined()
    assert opt_in_state() == [False, False]
    assert reuse_disabled()
    expect(call_maps).to_have_count(0)
    tower_job.click()
    expect(tower_status).to_contain_text('Row 5: duplicate cell ID LAB-001')
    assert page.evaluate('fixture.submissions.length') == 0

    opt_in.check()
    assert not reuse_disabled()
    expect(sites).to_contain_text('Tower inventory: fictional-combined.csv · 2 source rows')
    expect(call_maps).to_have_count(0)
    reuse.click()
    expect(calls).to_contain_text('Call records: fictional-combined.csv · 2 source rows · Reused from Load towers')
    set_control(call_maps.first, 'Call Cell')
    assert tower_maps.first.evaluate('(el)=>el.value') == 'Cell ID'
    set_control(call_maps.nth(4), '')
    call_job.click()
    expect(call_status).to_contain_text('required field is missing')
    set_control(call_maps.nth(4), 'StartTime')
    call_job.click()
    expect(call_status).to_contain_text('Run the tower job for the same case')
    assert page.evaluate('fixture.submissions.length') == 0

    tower_job.click()
    expect(tower_status).to_contain_text('Tower points and sectors added')
    expect(coverage).to_contain_text('Collapsed 1 identical tower definition from 2 source rows')
    towers = page.evaluate('fixture.submissions[0].params.in_table.features.map(f=>f.attributes)')
    assert len(towers) == 1 and towers[0]['OBJECTID'] == 1 and towers[0]['SyntheticID'] == 'LAB-001' and towers[0]['Beamwidth'] == 60
    call_job.click()
    page.wait_for_function('typeof fixture.complete === "function"')
    call_input = page.evaluate('fixture.submissions[1].params.in_table.features.map(f=>f.attributes)')
    assert len(call_input) == 2 and [f['OBJECTID'] for f in call_input] == [1, 2]
    assert all(f['Subscriber'] == '001' and f['SyntheticID'] == 'LAB-001' for f in call_input)
    assert call_input[0]['EventTime'] == call_input[1]['EventTime']
    assert 'Direction' not in call_input[0] and 'Longitude' not in call_input[0]
    assert page.evaluate("""() => {
      const snapshot=__app['cdr-workspace'].analysisSnapshot();
      return JSON.stringify(snapshot.rows.map(r=>r.row))==='[2,5]' &&
        snapshot.originals[0][9]==='  IN  ' && snapshot.originals[3][9]==='OUT';
    }""")
    page.evaluate('fixture.complete()')
    expect(call_status).to_contain_text('matched')

    # Coverage edits do not replace call mappings but make the tower result stale.
    set_control(coverage.locator('calcite-select').last, 'KILOMETERS')
    assert not page.evaluate("__app['cdr-workspace'].jobSnapshot().towersReady")
    assert call_maps.first.evaluate('(el)=>el.value') == 'Call Cell'

    # Replacing towers clears only a dependent reused source. Conflict reports both
    # physical CSV rows even with a multi-line field and an intervening blank line.
    combined(SECOND.replace('34.00', '35'))
    assert opt_in_state() == [False, False] and reuse_disabled()
    expect(call_maps).to_have_count(0)
    opt_in.check()
    tower_job.click()
    expect(tower_status).to_contain_text('fictional-combined.csv: conflicting tower definitions for LAB-001 at rows 2 and 5 (Latitude)')
    assert page.evaluate('fixture.submissions.length') == 2

    # No row-role inference: an explicitly reused row with no call timestamp is an
    # error, not a tower-only row to discard. Independent input survives opt-out.
    combined(SECOND.replace('2026-01-16T12:00:00Z', ''))
    opt_in.check()
    reuse.click()
    call_job.click()
    expect(call_status).to_contain_text('CSV row 5: invalid or ambiguous start timestamp')
    upload(calls, 'fictional-calls.csv', 'Cell ID,StartTime,Subscriber\nLAB-001,2026-01-16T12:00:00Z,002\n')
    expect(calls).to_contain_text('Call records: fictional-calls.csv · 1 source row')
    opt_in.uncheck()
    assert reuse_disabled()
    expect(call_maps).not_to_have_count(0)
    upload(sites, 'fictional-separate-towers.csv', 'Cell ID,Longitude,Latitude,Azimuth,Half Beamwidth,Radius Meters\nLAB-001,-118,34,90,30,500\n')
    tower_job.click()
    expect(tower_status).to_contain_text('Tower points and sectors added')
    expect(calls).to_contain_text('fictional-calls.csv')
    assert page.evaluate('fixture.submissions.length') == 3

    # Worksheet adapters bypass CSV parsing but still use the same forms and roles.
    page.evaluate("""() => __app['cdr-workspace'].loadParsedInput('calls',{
        name:'fictional.xlsx / Calls',headers:['Cell ID','StartTime','Subscriber'],
        rows:[['LAB-001','2026-01-16T12:00:00Z','003']],rowNumbers:[42]
    })""")
    expect(calls).to_contain_text('fictional.xlsx / Calls')
    call_job.click()
    page.wait_for_function('fixture.submissions.length === 4')
    assert page.evaluate("__app['cdr-workspace'].analysisSnapshot().rows[0].row") == 42
    page.evaluate('fixture.complete()')
    expect(call_status).to_contain_text('matched')
    page.evaluate("""() => __app['cdr-workspace'].loadParsedInput('sites',{
        name:'fictional.xlsx / Towers',
        headers:['Cell ID','Longitude','Latitude','Azimuth','Half Beamwidth','Radius Meters'],
        rows:[['LAB-001','-118','34','360','30','500'],['LAB-001','-118','34','0','30','500']],
        rowNumbers:[12,20]
    })""")
    opt_in.check()
    tower_job.click()
    expect(tower_status).to_contain_text('Tower points and sectors added')
    assert page.evaluate('fixture.submissions[4].params.in_table.features.map(f=>f.attributes.Azimuth)') == [0]
    reuse.click()
    expect(calls).to_contain_text('fictional.xlsx / Towers')
    opt_in.uncheck()
    expect(call_maps).to_have_count(0)
    assert not page.evaluate("__app['cdr-workspace'].jobSnapshot().towersReady")
    page.locator('#clear-session').click()
    assert opt_in_state() == [True, False] and reuse_disabled()
    expect(call_maps).to_have_count(0)
    expect(coverage).to_have_count(0)
    assert not errors, errors
    assert not unexpected, unexpected
    print('PASS: explicit combined reuse, separate mappings, conflicts/row lineage, separate files, parsed rows, and one-click mock jobs')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), args=['--disable-background-networking'])
        try:
            run(browser)
        finally:
            browser.close()
