"""Fictional full-app browser tests; no live basemap, portal, or GP requests.

Run with Playwright for Python and Chromium. Set CHROME_PATH to use a local
Chrome executable instead of `python -m playwright install chromium`.
"""
import os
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


def run(page, base):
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

    sector = show('sector-usage')
    expect(sector).to_contain_text('4 sector IDs on the 2D overlay · 1 counts only')
    assert overlay()['LAB-A-N'] == [2, 'solid', 'polygon'] and 'LAB-UNKNOWN' not in overlay()
    sector.get_by_role('button', name='Show mapped sectors in 2D').click()
    page.wait_for_function('!__esriView.updating')
    assert page.evaluate("async()=>{const l=__esriMap.layers.find(l=>l.title==='Sector usage (review overlay)');return !(await __esriView.whenLayerView(l)).suspended;}")
    timeline(0, 1)
    expect(sector).to_contain_text('2 source events')

    # Exercise both workflows in the real app shell. A multi-input source
    # must neither replace the single-source fixture nor follow its timeline.
    inputs = page.locator('.multi-input-workspace')
    inputs.locator('summary').first.click()
    inputs.get_by_label('Add call CSV').set_input_files({
        'name': 'fictional-multi.csv', 'mimeType': 'text/csv',
        'buffer': b'SyntheticID,EventTime,Subscriber\nMULTI-ONLY,2025-01-02T12:00:00Z,009\n',
    })
    card = inputs.locator('[data-source]').filter(has_text='fictional-multi.csv')
    card.get_by_role('button', name='Validate source').click()
    synchronized = page.locator('.synchronized-review')
    synchronized.locator('summary').first.click()
    expect(page.locator('.synchronized-review-map-notice')).to_be_visible()
    expect(synchronized.locator('[data-review-roster]')).to_contain_text('fictional-multi.csv')
    multi_snapshot = page.evaluate('''() => {
      const s = window.__app['synchronized-review'].snapshot();
      return [s.events.length, s.events[0]?.event.time];
    }''')
    assert multi_snapshot == [1, 1735819200000], multi_snapshot
    expect(page.locator('.review-analyses')).to_contain_text('Single-source review')
    expect(sector).to_contain_text('2 source events')
    expect(sector).not_to_contain_text('MULTI-ONLY')
    timeline(0, 5)
    expect(sector).to_contain_text('6 source events')
    assert page.evaluate("window.__app['synchronized-review'].snapshot().events[0]?.event.time") == multi_snapshot[1]
    synchronized.locator('summary').first.click()
    expect(page.locator('.synchronized-review-map-notice')).to_be_hidden()
    inputs.locator('summary').first.click()
    timeline(0, 1)

    sector.get_by_label('Compare with another period').check()
    sector.get_by_label('Start (UTC)').fill('2026-01-15T12:05:00')
    sector.get_by_label('End (UTC)').fill('2026-01-15T12:05:00')
    assert overlay()['LAB-B-N'] == [0, 'dash', 'polygon']
    sector.locator('[aria-label="View 1 comparison-period source records for sector LAB-B-N"]').click()
    expect(sector.locator('#sector-source-records')).to_contain_text('Example record 6')
    expect(page.locator('#panel-footer')).to_contain_text('2 records in range')

    links = show('links')
    assert not overlay()
    expect(links).to_contain_text('2 records in range')
    expect(links.locator('svg')).to_have_attribute('aria-label', 'Undirected recorded association network')
    assert links.locator('svg g[role=button] path').count() == 4  # two edges, no arrowheads
    links.get_by_role('button', name='Records for 555-0101 — 555-0111 (1)').click()
    expect(links).to_contain_text('Records for selected link')
    timeline(5, 5)
    expect(links).to_contain_text('1 records in range')
    expect(links.get_by_text('Records for selected link')).to_have_count(0)

    timeline(0, 5)
    devices = show('device-comparison')
    devices.get_by_label('Subscriber A').fill('555-0101')
    devices.get_by_label('Subscriber B').fill('555-0102')
    devices.get_by_role('button', name='Compare selected lines').click()
    expect(devices).to_contain_text('1 candidate record pair(s)')
    timeline(0, 1)
    expect(devices).not_to_contain_text('1 candidate record pair(s)')
    expect(devices.get_by_label('Subscriber A')).to_have_value('555-0101')
    devices.get_by_role('button', name='Compare selected lines').click()
    expect(devices).to_contain_text('one or both lines have no usable starts')

    # Replace the example through the regular CSV workflow. Nothing is sent
    # to a service. Leading zeroes and unmapped original fields are preserved.
    page.locator('[data-workflow=calls]').click()
    upload = page.locator('#workflow-calls input[type=file]')
    csv = ('Cell ID,StartTime,Subscriber,Destination,Unmapped note\n'
           'LAB-A-N,2026-01-16T12:00:00Z,001,002,  original field  \n'
           'LAB-A-N,2026-01-16T12:01:00Z,002,001,reciprocal row\n')
    upload.set_input_files({'name': 'fictional.csv', 'mimeType': 'text/csv', 'buffer': csv.encode()})
    expect(devices.get_by_label('Subscriber A')).to_have_value('')
    expect(devices).not_to_contain_text('555-0101')
    page.get_by_text('Validate parameters', exact=True).filter(visible=True).click()
    expect(page.locator('#session-status')).to_contain_text('2 call rows validated')
    devices.get_by_label('Subscriber A').fill('001')
    devices.get_by_label('Subscriber B').fill('002')
    devices.get_by_role('button', name='Compare selected lines').click()
    expect(devices).to_contain_text('no verified sector assignments')
    expect(devices).to_contain_text('reported cell LAB-A-N')
    links = show('links')
    expect(links.locator('table')).to_have_count(0)
    links.get_by_role('checkbox').check()
    expect(links).to_contain_text('1 undirected associations')
    expect(links.get_by_role('button', name='Records for 001 — 002 (2)')).to_be_visible()
    sector = show('sector-usage')
    expect(sector).to_contain_text('0 sector IDs on the 2D overlay · 1 counts only')
    expect(sector.get_by_label('Compare with another period')).not_to_be_checked()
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
    expect(sector).to_contain_text('1 sector IDs on the 2D overlay · 0 counts only')
    assert overlay()['LAB-A-N'] == [2, 'solid', 'polygon']
    page.locator('[data-workflow=sites]').click()
    page.locator('#workflow-sites input[type=file]').set_input_files({
        'name': 'fictional-towers.csv', 'mimeType': 'text/csv',
        'buffer': b'Cell ID,Longitude,Latitude,Azimuth\nLAB-A-N,-118,34,90\n',
    })
    expect(sector).to_contain_text('0 sector IDs on the 2D overlay · 1 counts only')
    assert not overlay()
    page.locator('[data-call-columns] input[type=checkbox]').first.evaluate("el=>{el.checked=!el.checked;el.dispatchEvent(new Event('change',{bubbles:true}));}")
    expect(sector).not_to_contain_text('original field')
    expect(sector).to_contain_text('Load and validate')
    assert not overlay()
    links = show('links')
    expect(links.locator('table')).to_have_count(0)
    page.locator('#load-fictional-example').click()
    expect(links.locator('svg')).to_be_visible()
    sector = show('sector-usage')
    expect(sector).to_contain_text('4 sector IDs on the 2D overlay')
    page.locator('#clear-session').click()
    expect(sector).to_contain_text('Load and validate')
    assert not overlay()
    devices = show('device-comparison')
    expect(devices.get_by_label('Subscriber A')).to_be_disabled()
    assert not errors, errors
    print('PASS: fictional full-app review workflow, geometry guards, window and source lifecycle', flush=True)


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
