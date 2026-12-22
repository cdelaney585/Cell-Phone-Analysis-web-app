"""Fictional full-app browser tests; no live basemap, portal, or GP requests.

Run with Playwright for Python and Chromium. Set CHROME_PATH to use a local
Chrome executable instead of `python -m playwright install chromium`.
"""
import os
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SDK_ASSETS = (
    'https://js.arcgis.com/5.1/',
    'https://js.arcgis.com/calcite-components/5.1.1/',
    'https://static.arcgis.com/fonts/',
)

# Test-only boot: keep the real SDK, MapView, app modules and review UI. The
# blank local layer supplies a spatial reference, and scale avoids tile LODs.
BLANK_MAP = '''<script type="module">
await customElements.whenDefined('arcgis-map');
const [Map,Basemap,FeatureLayer] = await $arcgis.import([
  '@arcgis/core/Map.js','@arcgis/core/Basemap.js','@arcgis/core/layers/FeatureLayer.js'
]);
const el = document.querySelector('arcgis-map');
const blank = new FeatureLayer({source:[],objectIdField:'OID',fields:[{name:'OID',type:'oid'}],
  geometryType:'point',spatialReference:{wkid:3857}});
el.map = new Map({basemap:new Basemap({baseLayers:[blank]})});
el.spatialReference = {wkid:3857};
el.center = {type:'point',longitude:-117.75,latitude:34.22,spatialReference:{wkid:4326}};
el.scale = 288895;
await import('./app.js');
</script>'''


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def route_fixture(page, base):
    def route(request):
        url = request.request.url
        if url == base + '/':
            html = (ROOT / 'index.html').read_text(encoding='utf-8')
            html = html.replace(' basemap="dark-gray-vector"', '')
            html = html.replace('<arcgis-basemap-gallery></arcgis-basemap-gallery>', '')
            html = html.replace('<script type="module" src="./app.js"></script>', BLANK_MAP)
            request.fulfill(content_type='text/html', body=html)
        elif url == base + '/config.js':
            request.fulfill(content_type='text/javascript', body='export const config = {};')
        elif url.startswith((base + '/', *SDK_ASSETS)):
            request.continue_()
        elif url.startswith('https://www.arcgis.com/sharing/rest/portals/self?'):
            request.fulfill(json={'id': 'fixture', 'name': 'Fixture', 'isPortal': False, 'helperServices': {}},
                            headers={'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true'})
        else:
            request.abort()

    page.route('**/*', route)


def run(page, base):
    route_fixture(page, base)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    for path, result in (
        ('tests/analysis-sector-usage.test.html', '#result'),
        ('tests/analysis-communication-links.test.html', '#test-result'),
        ('test-analysis-device-comparison.html', '#test-status'),
    ):
        page.goto(f'{base}/{path}')
        page.wait_for_function('(selector) => document.querySelector(selector)?.textContent.startsWith("PASS")', arg=result)
        print(path, page.locator(result).inner_text(), flush=True)

    page.goto(base + '/', wait_until='domcontentloaded')
    page.wait_for_function("document.querySelector('#startup-status').hidden", timeout=45000)
    page.on('dialog', lambda dialog: dialog.accept())
    page.locator('#load-fictional-example').click()

    def show(key):
        page.locator(f'[data-panel="{key}"]').click()
        return page.locator(f'#review-{key}')

    def timeline(low, high):
        page.locator('#panel-footer calcite-slider').evaluate('''(slider,[lo,hi])=>{
          slider.minValue=lo; slider.maxValue=hi;
          slider.dispatchEvent(new CustomEvent('calciteSliderChange',{bubbles:true}));
        }''', [low, high])

    def overlay():
        return page.evaluate('''() => Object.fromEntries(__esriMap.layers.find(l=>l.title==='Sector usage (review overlay)')
          .graphics.toArray().map(g=>[g.attributes.sectorId,[g.attributes.selectedCount,g.symbol.outline.style,g.geometry.type]]))''')

    # Both retired entry points used to appear outside the four switched panels.
    # Check the entire DOM (including hidden nodes), registered controllers and layers.
    expect(page.locator('[class*="multi-input"], [class*="synchronized-review"]')).to_have_count(0)
    for retired in ('Multi-input workspace', 'Synchronized source review (records)'):
        expect(page.get_by_text(retired, exact=True)).to_have_count(0)
    assert page.evaluate("""() => ['multi-input-workspace', 'synchronized-review']
      .every(id => !Object.hasOwn(__app, id)) &&
      !__esriMap.layers.some(layer => layer.title.startsWith('Multi-input '))""")

    def workflow(key):
        control = page.locator(f'[data-workflow="{"setup" if key in ("sites", "calls") else key}"]')
        if control.get_attribute('aria-expanded') != 'true':
            control.click()
        expect(control).to_have_attribute('aria-expanded', 'true')
        panel = page.locator('#' + control.get_attribute('aria-controls'))
        expect(panel).to_be_visible()
        return panel.locator(f'#workflow-{key}') if key in ('sites', 'calls') else panel

    setup = page.locator('#workflow-setup')
    expect(page.locator('[data-workflow=sites], [data-workflow=calls]')).to_have_count(0)
    for key, steps in (
        ('sites', ['1. Choose tower spreadsheet', '2. Select where the tower data is located',
                   '3. Review tower parameters and run']),
        ('calls', ['1. Choose call spreadsheet', '2. Review call parameters and run']),
    ):
        panel = workflow(key)
        expect(panel.locator(':scope > .tower-step > h3')).to_have_text(steps)
        expect(panel.locator('input[type=file]')).to_have_count(1)
    expect(setup.get_by_role('heading', level=2)).to_have_text(['1. Load towers', '2. Match calls'])

    map_panel = workflow('map')
    expect(map_panel.get_by_role('button', name='2D', exact=True)).to_have_attribute('aria-pressed', 'true')
    three_d = map_panel.get_by_role('button', name='3D by time', exact=True)
    expect(three_d).to_be_enabled()
    expect(map_panel.locator('#show-call-labels')).to_be_visible()
    expect(map_panel.locator('#analysis-layer-list')).to_be_visible()
    # Verify the 3D control routes to the existing scene workflow without
    # bringing up a SceneView that can depend on remote ground services.
    expect(three_d).to_have_attribute('aria-controls', 'analysis-scene')
    expect(page.locator('#analysis-scene')).to_have_attribute('inert', '')
    page.evaluate("""() => {
      const rail = __app['pages-analysis-rail'];
      const show3D = rail.show3D;
      rail.show3D = () => { rail.show3D = show3D; document.body.dataset.testSceneRequested = 'true'; };
    }""")
    three_d.click()
    expect(page.locator('body')).to_have_attribute('data-test-scene-requested', 'true')

    show('records')  # Ordinary record table follows the existing timeline.
    timeline(0, 1)
    expect(page.locator('#panel-right table:visible tbody tr')).to_have_count(2)
    expect(page.locator('#panel-right')).to_contain_text('2 in range')
    expect(page.locator('#panel-footer')).to_contain_text('2 records in range')

    print_panel = workflow('explore')
    title = 'Fictional test report'
    print_panel.get_by_label('Report title').fill(title)
    print_panel.get_by_label('Notes').fill('Fictional test note')
    # Keep real report generation and map capture; only intercept the OS dialog.
    page.evaluate('''() => {
      const observer = new MutationObserver(() => {
        const frame = document.querySelector('iframe[title="Printable case review"]');
        if (!frame) return;
        observer.disconnect();
        frame.contentWindow.print = () => { frame.dataset.printed = 'true'; };
      });
      observer.observe(document.body, {childList:true});
    }''')
    print_panel.get_by_text('Print map & records', exact=True).click()
    report = page.locator('iframe[title="Printable case review"]')
    expect(report).to_have_attribute('data-printed', 'true', timeout=25000)
    body = report.content_frame
    expect(body.locator('h1')).to_have_text(title)
    expect(body.locator('tbody tr')).to_have_count(2)
    expect(body.get_by_text('Fictional test note', exact=True)).to_have_count(1)
    assert body.locator('figure img').evaluate('(image) => image.naturalWidth > 0')
    report.evaluate("frame => frame.contentWindow.dispatchEvent(new Event('afterprint'))")
    expect(report).to_have_count(0)
    print('PASS: consolidated Case setup, retired entry points absent, map controls, timeline records and Print', flush=True)
    timeline(0, 5)

    sector = show('sector-usage')
    expect(sector).to_contain_text('modeled coverage do not locate handsets or verify assignments')
    expect(sector).to_contain_text('4 mapped · 1 table only')
    assert overlay()['LAB-A-N'] == [2, 'solid', 'polygon'] and 'LAB-UNKNOWN' not in overlay()
    sector.get_by_role('button', name='Zoom to sectors').click()
    page.wait_for_function('!__esriView.updating')
    assert page.evaluate("async()=>{const l=__esriMap.layers.find(l=>l.title==='Sector usage (review overlay)');return !(await __esriView.whenLayerView(l)).suspended;}")
    timeline(0, 1)
    expect(sector).to_contain_text('2 call starts')

    expect(page.locator('.review-analyses')).to_contain_text('Single-source review')
    timeline(0, 5)
    expect(sector).to_contain_text('6 call starts')
    timeline(0, 1)

    sector.get_by_label('Compare periods').press('Space')
    expect(sector.get_by_label('Compare periods')).to_be_checked()
    sector.get_by_label('Start (UTC)').fill('2026-01-15T12:05:00')
    sector.get_by_label('End (UTC)').fill('2026-01-15T12:05:00')
    assert overlay()['LAB-B-N'] == [0, 'dash', 'polygon']
    expect(sector.get_by_text('Dashed gold:', exact=False)).to_be_visible()
    sector.locator('[aria-label="View 1 comparison-period source records for sector LAB-B-N"]').click()
    expect(sector.locator('#sector-source-records')).to_contain_text('Example record 6')
    expect(sector.locator('#sector-source-records h3')).to_be_focused()
    expect(page.locator('#panel-footer')).to_contain_text('2 records in range')

    links = show('links')
    assert not overlay()
    expect(links).to_contain_text('2 rows in range')
    expect(links.locator('svg[role=group]')).to_have_attribute('aria-label', 'Directed link network, from left to right')
    expect(links.locator('calcite-checkbox, input[type=checkbox]')).to_have_count(0)
    expect(links.locator('svg g[role=button] path')).to_have_count(6)  # two links, each with an arrowhead
    expect(links.get_by_role('columnheader', name='From')).to_be_visible()
    expect(links.get_by_role('columnheader', name='To')).to_be_visible()
    expect(links.get_by_role('cell', name='Outgoing', exact=True)).to_be_visible()
    links.get_by_role('button', name='555-0122 → 555-0101, 1 record').press('Enter')
    expect(links.get_by_role('button', name='Records for 555-0122 → 555-0101 (1)')).to_have_attribute('aria-pressed','true')
    expect(links.locator('#recorded-link-rows')).to_contain_text('Incoming')
    timeline(5, 5)
    expect(links).to_contain_text('1 row in range')
    expect(links.get_by_text('Records: 555-0122 → 555-0101')).to_have_count(0)

    timeline(0, 5)
    devices = show('device-comparison')
    devices.get_by_label('Subscriber A').fill('555-0101')
    devices.get_by_label('Subscriber B').fill('555-0102')
    devices.get_by_label('Subscriber B').press('Enter')
    expect(devices).to_contain_text('1 candidate record pair · Not proof of co-location.')
    time = devices.locator('.device-comparison-results time').first
    instant, prior_display = time.get_attribute('datetime'), time.inner_text()
    page.evaluate("async () => (await import('/modules/display-time.js')).setTimeZonePreference('Pacific/Honolulu')")
    expect(time).not_to_have_text(prior_display)
    expect(time).to_have_attribute('datetime', instant)
    expect(devices).to_contain_text('1 candidate record pair · Not proof of co-location.')
    timeline(0, 1)
    expect(devices).not_to_contain_text('1 candidate record pair')
    expect(devices.get_by_label('Subscriber A')).to_have_value('555-0101')
    devices.get_by_role('button', name='Compare').click()
    expect(devices).to_contain_text('Both lines need starts')

    # Replace the example through the regular CSV workflow. Nothing is sent
    # to a service. Leading zeroes and unmapped original fields are preserved.
    workflow('calls')
    upload = page.locator('#workflow-calls input[type=file]')
    csv = ('Cell ID,StartTime,Subscriber,Destination,Unmapped note\n'
           'LAB-A-N,2026-01-16T12:00:00Z,001,002,  original field  \n'
           'LAB-A-N,2026-01-16T12:01:00Z,002,001,reciprocal row\n')
    upload.set_input_files({'name': 'fictional.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()})
    expect(devices.get_by_label('Subscriber A')).to_have_value('')
    expect(devices).not_to_contain_text('555-0101')
    page.get_by_text('Validate call inputs', exact=True).filter(visible=True).click()
    expect(page.locator('#session-status')).to_contain_text('2 call rows validated')
    expect(page.locator('[data-call-direction]')).to_have_js_property('value', '')
    assert page.evaluate("""() => {
      const s=__app['cdr-workspace'].analysisSnapshot();
      return !s.directionColumn && s.rows.every(row => !Object.hasOwn(row,'directionRaw'));
    }""")
    devices.get_by_label('Subscriber A').fill('001')
    devices.get_by_label('Subscriber B').fill('002')
    devices.get_by_role('button', name='Compare').click()
    expect(devices).to_contain_text('No verified sector assignments. Timelines only.')
    expect(devices).to_contain_text('reported cell LAB-A-N')
    links = show('links')
    expect(links.locator('table')).to_have_count(0)
    expect(links).to_contain_text('In Match calls, map Direction.')
    expect(links.locator('calcite-checkbox, input[type=checkbox]')).to_have_count(0)
    sector = show('sector-usage')
    expect(sector).to_contain_text('0 mapped · 1 table only')
    expect(sector.get_by_label('Compare periods')).not_to_be_checked()
    sector.locator('[aria-label="View 2 selected-window source records for sector LAB-A-N"]').click()
    sector.get_by_text('Source CSV fields').first.click()
    assert sector.locator('#sector-source-records dd').nth(4).text_content() == '  original field  '

    # Use only inline fictional output shapes to exercise the exact map join.
    # In particular, one duplicate ID in the inventory must remove the overlay.
    assert page.evaluate('''async () => {
      const {indexSectorGeometry}=await import('/modules/review-analyses.js');
      const rows=[{cell:'001',sub:'A',ts:10}];
      const geometry={rings:[[[0,0],[0,1],[1,1],[0,0]]]};
      const feature={attributes:{UNIQUEID:'001'},geometry};
      const match={attributes:{UNIQUEID:'001',SUBSCRIBER:'A',STARTTIME:10},geometry};
      const set=features=>({spatialReference:{wkid:4326},features});
      const find=(inv,matched,source=rows,id='001')=>indexSectorGeometry({inventory:set(inv),callSectors:set(matched),rows:source})(id,rows);
      return find([feature],[match])===feature && !find([feature,feature],[match]) &&
        !find([feature],[match,match]) && !find([feature],[match],[...rows,...rows]) &&
        !find([feature],[match],rows,'1') && !find([feature],[{...match,geometry:{rings:[[[0,0],[0,2],[2,2],[0,0]]]}}]);
    }''')
    page.evaluate('''() => {
      const workspace=__app['cdr-workspace'];
      const geometry={rings:[[[-118,34],[-118,35],[-117,35],[-118,34]]]};
      const sector={attributes:{UNIQUEID:'LAB-A-N'},geometry};
      const set=features=>({spatialReference:{wkid:4326},features});
      workspace.applyTowerResult({out_site_feature_class:set([]),out_sector_feature_class:set([sector])});
      const matches=workspace.analysisSnapshot().rows.map(({cell,sub,ts},i)=>({
        attributes:{OBJECTID:i+1,UNIQUEID:cell,SUBSCRIBER:sub,STARTTIME:ts},geometry
      }));
      workspace.applyJobResult('calls',{out_site_feature_class:set([]),out_sector_feature_class:set(matches)});
    }''')
    expect(sector).to_contain_text('1 mapped')
    assert overlay()['LAB-A-N'] == [2, 'solid', 'polygon']
    workflow('sites')
    page.locator('#workflow-sites input[type=file]').set_input_files({
        'name': 'fictional-towers.csv', 'mimeType': 'text/csv',
        'buffer': b'Cell ID,Longitude,Latitude,Azimuth\nLAB-A-N,-118,34,90\n',
    })
    expect(sector).to_contain_text('0 mapped · 1 table only')
    assert not overlay()
    page.locator('[data-call-columns] input[type=checkbox]').first.evaluate("el=>{el.checked=!el.checked;el.dispatchEvent(new Event('change',{bubbles:true}));}")
    expect(sector).not_to_contain_text('original field')
    expect(sector).to_contain_text('Load the example or validate a call CSV.')
    assert not overlay()
    links = show('links')
    expect(links.locator('table')).to_have_count(0)
    page.locator('#load-fictional-example').click()
    expect(links.locator('svg[role=group]')).to_be_visible()
    sector = show('sector-usage')
    expect(sector).to_contain_text('4 mapped')
    page.locator('#clear-session').click()
    expect(sector).to_contain_text('Load the example or validate a call CSV.')
    assert not overlay()
    devices = show('device-comparison')
    expect(devices.get_by_label('Subscriber A')).to_be_disabled()
    expect(page.locator('#review-heading')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#panel-right')).to_be_hidden()
    expect(page.get_by_role('button', name='Compare devices (Device comparison)')).to_be_focused()
    test_direction(page, show, workflow)
    assert not errors, errors
    print('PASS: fictional full-app review workflow, geometry guards, window and source lifecycle', flush=True)


def test_direction(page, show, workflow):
    show('settings')
    page.get_by_role('button', name='CSV field mappings', exact=False).click()
    dialog = page.get_by_role('dialog', name='CSV field mappings')
    dialog.get_by_role('button', name='Duplicate profile').click()
    dialog.get_by_label('Profile name').fill('Fictional direction profile')
    dialog.get_by_role('button', name='Call matching', exact=True).click()
    dialog.get_by_label('Direction (optional)', exact=True).fill('Provider status')
    dialog.get_by_role('button', name='Save profile').click()
    expect(dialog).to_contain_text('Profile saved.')
    dialog.get_by_text('Default profiles for new uploads').click()
    dialog.get_by_label('Call CSV profile').select_option(label='Fictional direction profile')
    dialog.get_by_role('button', name='Close', exact=True).click()

    calls = workflow('calls')
    csv = ('Cell ID,StartTime,Subscriber,DestinationPhone,Provider status,Direction,Peer Number\n'
           'LAB-D,2026-01-18T12:00:00Z,001,002,  00mT  ,Incoming,003\n'
           'LAB-D,2026-01-18T12:01:00Z,001,002,,Outgoing,004\n'
           'LAB-D,2026-01-18T12:02:00Z,001,002,,007,004\n'
           'LAB-D,2026-01-18T12:03:00Z,001,002,,,004\n'
           'LAB-D,2026-01-18T12:04:00Z,001,,,Incoming,005\n'
           'LAB-D,2026-01-18T12:05:00Z,555-0101,(555) 0101,,Outgoing,006\n')
    calls.locator('input[type=file]').set_input_files({
        'name': 'fictional-direction.csv', 'mimeType': 'text/csv', 'buffer': csv.encode(),
    })
    direction = calls.locator('[data-call-direction]')
    expect(direction.get_by_role('combobox')).to_have_accessible_name('Direction (optional)')
    expect(direction).to_have_attribute('aria-description', re.compile('relative to the mapped subscriber phone'))
    expect(direction).to_have_js_property('value', 'Provider status')
    expect(direction).not_to_have_attribute('data-missing-parameter', '')
    validate = calls.get_by_text('Validate call inputs', exact=True)
    expect(calls.get_by_text('Validate parameters', exact=True)).to_have_count(0)
    expect(calls.get_by_text('Run call matching', exact=True)).to_have_count(0)
    validate.click()
    expect(page.locator('#session-status')).to_contain_text('6 call rows validated')
    assert page.evaluate("""() => {
      const app=__app['cdr-workspace'], a=app.analysisSnapshot(), j=app.jobSnapshot();
      window.testDirectionRevision = [a.caseKey,j.revision];
      return a.directionColumn==='Provider status' && j.callOptions.directionColumn===a.directionColumn &&
        a.rows===j.rows && a.rows[0].directionRaw==='  00mT  ' && a.rows[1].directionRaw==='' &&
        a.rows.every(row=>!Object.hasOwn(row,'direction') && !Object.hasOwn(row,'counterparty'));
    }""")
    show('records')
    expect(page.get_by_role('columnheader', name='Direction (source)')).to_be_visible()
    expect(page.get_by_role('cell', name='00mT', exact=True)).to_be_visible()
    sector = show('sector-usage')
    sector.locator('[aria-label="View 6 selected-window source records for sector LAB-D"]').click()
    expect(sector.locator('#sector-source-records')).to_contain_text('Direction (source): 00mT')
    links = show('links')
    expect(links.locator('svg[role=group]')).to_have_count(0)
    expect(links).to_contain_text('Direction unavailable', ignore_case=True)
    expect(links.get_by_role('cell', name='00mT', exact=True)).to_be_visible()

    # Apply a fictional GP result. Only the client graphic gets the source
    # value, and the custom tower/sector record drilldown reads that value.
    assert page.evaluate("""() => {
      const app=__app['cdr-workspace'];
      const geometry={rings:[[[-118,34],[-118,35],[-117,35],[-118,34]]]};
      const features=app.analysisSnapshot().rows.map(({cell,sub,ts},i)=>({
        geometry, attributes:{OBJECTID:i+1,UNIQUEID:cell,SUBSCRIBER:sub,STARTTIME:ts}
      }));
      const set=features=>({spatialReference:{wkid:4326},features});
      app.applyJobResult('calls',{out_site_feature_class:set([]),out_sector_feature_class:set(features)});
      const graphic=__esriLayers['Call sectors'].graphics.at(0);
      const records=__app['cdr-local-workspace'].locationInfo(graphic,'sector').found;
      return records[0].dir==='  00mT  ' && records[1].dir==='' &&
        features.every(f=>!Object.hasOwn(f.attributes,'SourceDirection'));
    }""")

    def remap(column, control=direction):
        control.evaluate("""(el, value) => {
          el.value=value;
          el.dispatchEvent(new CustomEvent('calciteSelectChange',{bubbles:true}));
        }""", column)

    remap('Direction')
    expect(page.locator('#session-status')).to_contain_text('Use the action in step 2')
    assert page.evaluate("""() => {
      const app=__app['cdr-workspace'], a=app.analysisSnapshot(), j=app.jobSnapshot();
      return !a.rows && !a.directionColumn && !a.originals && !j.rows && !j.callOptions && !j.sets.callSectors &&
        a.caseKey > testDirectionRevision[0] && j.revision > testDirectionRevision[1];
    }""")
    expect(links.get_by_text('00mT', exact=True)).to_have_count(0)
    expect(links).to_contain_text('Check the current call inputs in Match calls step 2.')
    validate.click()
    expect(page.locator('#session-status')).to_contain_text('6 call rows validated')
    assert page.evaluate("""() => {
      const a=__app['cdr-workspace'].analysisSnapshot();
      return a.linkColumns.join('|')==='Subscriber|DestinationPhone|Direction' &&
        a.rows.map(r=>r.directionRaw).join('|')==='Incoming|Outgoing|007||Incoming|Outgoing';
    }""")
    expect(links.get_by_role('button', name='Records for 002 → 001 (1)')).to_be_visible()
    expect(links.get_by_role('button', name='Records for 001 → 002 (1)')).to_be_visible()
    expect(links.locator('svg g[role=button]')).to_have_count(2)
    expect(links.get_by_role('cell', name='007', exact=True)).to_be_visible()
    expect(links.get_by_role('cell', name='Direction unavailable', exact=True)).to_have_count(2)
    expect(links.get_by_role('cell', name='Endpoint unavailable', exact=True)).to_be_visible()
    expect(links.get_by_role('cell', name='Subscriber and destination are the same', exact=True)).to_be_visible()

    destination = calls.locator('calcite-label').filter(has_text=re.compile('^Destination')).locator('calcite-select')
    subscriber = calls.locator('calcite-label').filter(has_text=re.compile('^Subscriber')).locator('calcite-select')
    remap('Peer Number', destination)
    expect(links.locator('table')).to_have_count(0)
    validate.click()
    expect(links.get_by_role('button', name='Records for 003 → 001 (1)')).to_be_visible()
    expect(links.get_by_role('button', name='Records for 001 → 004 (1)')).to_be_visible()
    expect(links.locator('svg g[role=button]')).to_have_count(4)
    expect(links.get_by_role('cell', name='007', exact=True)).to_be_visible()
    links.get_by_role('button', name='Records for 003 → 001 (1)').click()
    expect(links.locator('#recorded-link-rows')).to_contain_text('Incoming')
    remap('', subscriber)
    remap('', destination)
    expect(links).to_contain_text('In Match calls, map Subscriber, Destination.')
    expect(links.locator('table')).to_have_count(0)
    remap('Subscriber', subscriber)
    expect(links).to_contain_text('In Match calls, map Destination.')
    validate.click()
    expect(links.locator('table')).to_have_count(0)
    remap('DestinationPhone', destination)
    remap('')
    expect(links).to_contain_text('In Match calls, map Direction.')
    validate.click()
    expect(page.locator('#session-status')).to_contain_text('6 call rows validated')
    show('records')
    expect(page.get_by_role('columnheader', name='Direction (source)')).to_have_count(0)
    assert page.evaluate("__app['cdr-workspace'].analysisSnapshot().rows.every(row=>!Object.hasOwn(row,'directionRaw'))")
    print('PASS: optional Direction mapping, saved profile, raw values, supported flows and revalidation', flush=True)

    # Check the real Calcite controls as well as the network-blocked setup fixture:
    # their intrinsic button widths are different from the stub's text widths.
    sites = workflow('sites')
    sites.locator('input[type=file]').set_input_files({
        'name': 'fictional-towers.csv', 'mimeType': 'text/csv',
        'buffer': b'Cell ID,Longitude,Latitude,Azimuth,Beamwidth,Radius Meters\nLAB-001,-118,34,90,60,500\n',
    })
    expect(sites.locator('#tower-location-toggle')).to_have_attribute('aria-expanded', 'true')
    wkid = sites.locator('#tower-location calcite-input-number input')
    wkid.fill('4326')
    expect(sites.locator('#tower-review-toggle')).to_have_attribute('aria-disabled', 'true')
    wkid.fill('32611')
    expect(sites.locator('#tower-review-toggle')).to_have_attribute('aria-expanded', 'true')
    expect(wkid).to_be_focused()
    for width in (1440, 800, 320):
        page.set_viewport_size({'width': width, 'height': 840})
        for selector in ('#panel-left', '#workflow-setup', '#workflow-sites', '#workflow-calls'):
            assert page.locator(selector).evaluate('el=>el.scrollWidth<=el.clientWidth'), (width, selector)
    print('PASS: real Calcite Case setup controls fit at 1440/800/320px; WKID editing retains focus', flush=True)


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'),
                args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            try:
                page = browser.new_page(viewport={'width':1450, 'height':950})
                run(page, f'http://127.0.0.1:{server.server_port}')
            finally:
                browser.close()
    finally:
        server.shutdown()
