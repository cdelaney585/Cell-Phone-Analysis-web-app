"""Publish UI with real Calcite, fictional outputs and an in-memory Portal.

Run with Playwright for Python and Chromium (optional CHROME_PATH).
Only Calcite CDN assets and the local fixture are allowed onto the network.
"""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://publish-fixture.test/'
CALCITE = 'https://js.arcgis.com/calcite-components/5.1.1/'
BOOT = '''<script type="module">
import {install} from './modules/pages-save-session.js';
import {beginGpProgress} from './modules/gp-progress.js';
const set={spatialReference:{wkid:4326},features:[{
  attributes:{OBJECTID:1, Example:'Fictional'},geometry:{x:-118,y:34}
}]};
const f=window.fixture={signed:false,demo:false,sets:{},revision:0,requests:[],loads:0};
const listeners=new Set();
f.change=patch=>{Object.assign(f,patch);listeners.forEach(fn=>fn());};
f.output=()=>f.change({sets:{sites:set,estimated:set,calls:{features:[]}},revision:f.revision+1});
f.start=()=>{const p=beginGpProgress();f.finish=()=>p.finish('Mock job','Complete');};
window.__app={'cdr-workspace':{
  jobSnapshot:()=>({sets:{...f.sets},demo:f.demo,revision:f.revision}),
  subscribeAnalysis(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
}};
window.__prowork={module:()=>({onTeardown(){}})};
const folder='a'.repeat(32), item='b'.repeat(32), service='https://mock.invalid/rest/services/Sites/FeatureServer';
const request=async (url,{method,query})=>{
  const path=new URL(url).pathname, endpoint=path.split('/').at(-1);
  f.requests.push({endpoint,method});
  let data;
  if(endpoint==='tester')data={folders:[]};
  else if(endpoint==='isServiceNameAvailable'){
    if(f.holdPreflight)await new Promise(r=>{f.resume=r;});
    data={available:!f.collision};
  }else if(endpoint==='createFolder')data={success:true,folder:{id:folder}};
  else if(endpoint==='createService'){f.title=query.title;data={success:true,itemId:item,serviceUrl:service};}
  else if(['update','addToDefinition'].includes(endpoint))data={success:true};
  else if(endpoint===item)data={access:f.shared?'org':'private',owner:'tester',ownerFolder:folder,title:f.title};
  else if(endpoint==='0')data={geometryType:'esriGeometryPoint'};
  else if(endpoint==='addFeatures')data={addResults:JSON.parse(query.features).map(()=>({success:true}))};
  else if(endpoint==='query')data={count:1};
  else throw Error('Unexpected fixture request');
  return {data};
};
window.$arcgis={import:async ()=>[class {
  async load(){f.loads++;this.user={username:'tester',privileges:f.restricted?['portal:user:createItem']:
    ['portal:user:createItem','portal:publisher:publishFeatures']};}
},request]};
await Promise.all(['calcite-button','calcite-panel','calcite-dialog'].map(tag=>customElements.whenDefined(tag)));
const mode=location.search;
install('pages-save-session',{enterprise:mode==='?offline'||mode==='?failed'?undefined:
  {portalUrl:'https://mock.invalid',isSignedIn:()=>f.signed},authConfigured:mode!=='?offline'});
// Mount the real rail against minimal placeholders for the other controllers.
const {install:installRail}=await import('./modules/pages-analysis-rail.js');
const body=document.querySelector('#panel-left .panel-body');
for(const key of ['sites','calls','tracks','time','explore']){
  const section=document.createElement('section');section.id='workflow-'+key;body.append(section);
}
window.__prowork={module:()=>({onTeardown(){},setController(){}})};
Object.assign(__app['cdr-workspace'],{setReviewMode(){},review(){}});
__app['review-analyses']={show(){}};
document.querySelector('#workspace').hidden=false;
installRail('pages-analysis-rail');
document.querySelector('#startup-status').hidden=true;
</script>'''


def run(browser, viewport):
    page = browser.new_page(viewport=viewport, service_workers='block')
    errors, unexpected = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(r):
        url = r.request.url
        path = url.removeprefix(BASE).partition('?')[0]
        if url.startswith((CALCITE, 'https://static.arcgis.com/fonts/')):
            r.continue_()
        elif url.startswith(BASE) and not path:
            html = (ROOT / 'index.html').read_text(encoding='utf-8')
            html = '\n'.join(line for line in html.splitlines() if 'https://js.arcgis.com/5.1/' not in line)
            html = html.replace('<script type="module" src="./app.js"></script>',
                                f'<script type="module" src="{CALCITE}index.js"></script>')
            r.fulfill(content_type='text/html', body=html.replace('</body>', BOOT + '</body>'))
        elif url.startswith(BASE) and (path.startswith('modules/') or path.endswith('.css')):
            r.fulfill(path=str(ROOT / path))
        elif url == BASE + 'favicon.ico':
            r.fulfill(status=204)
        else:
            unexpected.append(url)
            r.abort()

    page.route('**/*', route)
    rail = page.get_by_role('button', name='Publish', exact=True)
    panel = page.locator('#workflow-publish')
    reason = page.locator('#publish-availability')
    opener = page.get_by_role('button', name='Publish layers to Portal', exact=True)
    dialog = page.locator('#publish-dialog')
    modal = page.get_by_role('dialog', name='Publish layers to Portal')
    name = page.get_by_role('textbox', name='New Portal folder name')
    confirm = page.get_by_role('button', name='Publish private layers')
    close = dialog.locator('calcite-button').filter(has_text='Close')
    writes = "fixture.requests.filter(r=>r.method==='post').map(r=>r.endpoint)"

    for mode, text in [('offline', 'No Portal is configured'), ('failed', 'configured Portal is unavailable'),
                       ('signed-out', 'Sign in to Portal')]:
        page.goto(f'{BASE}?{mode}')
        expect(page.locator('#startup-status')).to_be_hidden()
        expect(page.locator('#workflow-rail button')).to_have_text(['Case setup', 'Map', 'Print', 'Publish'])
        expect(page.locator('body > header')).not_to_contain_text('Save session')
        rail.focus()
        page.keyboard.press('Enter')
        expect(panel).to_be_visible()
        expect(reason).to_contain_text(text)
        expect(opener).to_be_disabled()
        expect(modal).to_be_hidden()
        assert page.evaluate('fixture.loads === 0 && fixture.requests.length === 0')

    for key in ('setup', 'map', 'explore'):
        control = page.locator(f'[data-workflow={key}]')
        control.click()
        expect(control).to_have_attribute('aria-expanded', 'true')
        expect(panel).to_be_hidden()
        expect(modal).to_be_hidden()
    rail.click()
    expect(page.locator('#panel-left calcite-panel')).to_have_js_property('heading', 'Publish layers to Portal')
    if os.environ.get('PUBLISH_QA_DIR'):
        page.screenshot(path=str(Path(os.environ['PUBLISH_QA_DIR']) / f"publish-unavailable-{viewport['width']}.png"))
    page.evaluate('fixture.change({signed:true,demo:true})')
    expect(reason).to_contain_text('fictional example cannot be published')
    page.evaluate('fixture.change({demo:false})')
    expect(reason).to_contain_text('No eligible analysis outputs')
    page.evaluate('fixture.output();fixture.start()')
    expect(reason).to_contain_text('Wait for the ArcGIS job')
    expect(opener).to_be_disabled()
    page.evaluate('fixture.finish()')
    expect(opener).to_be_enabled()
    opener.press('Enter')
    expect(modal).to_be_visible()
    expect(name).to_be_focused()
    expect(dialog).to_contain_text('regardless of the timeline filter or map layer visibility')
    expect(dialog).to_contain_text('not save a restorable workspace')
    expect(dialog).to_contain_text('Sites_FolderName — 1 feature')
    expect(dialog).to_contain_text('Calls_By_Site_FolderName — skipped (missing or empty)')
    name.fill('Fictional release')
    name.press('Enter')
    assert page.evaluate('fixture.loads === 0 && fixture.requests.length === 0')
    if os.environ.get('PUBLISH_QA_DIR'):
        page.screenshot(path=str(Path(os.environ['PUBLISH_QA_DIR']) / f"publish-{viewport['width']}.png"))
    name.press('Escape')
    expect(modal).to_be_hidden()
    expect(opener).to_be_focused()
    opener.click()
    page.evaluate('fixture.change({signed:false})')
    expect(dialog).to_contain_text('Sign in to Portal')
    expect(confirm).to_be_disabled()
    page.get_by_role('button', name='Cancel', exact=True).click()
    expect(rail).to_be_focused()

    page.evaluate('fixture.change({signed:true,restricted:true})')
    opener.click()
    name.fill('!')
    confirm.click()
    expect(dialog).to_contain_text('Start with a letter or number')
    assert page.evaluate('fixture.loads === 0')
    name.fill('Fictional release')
    confirm.click()
    expect(dialog).to_contain_text('needs permission')
    assert not page.evaluate(writes)
    page.evaluate('fixture.change({restricted:false,holdPreflight:true})')
    confirm.click()
    page.wait_for_function("typeof fixture.resume === 'function'")
    expect(reason).to_contain_text('Publishing is in progress')
    expect(page.get_by_role('button', name='Loading', exact=True)).to_be_disabled()
    page.keyboard.press('Escape')
    expect(modal).to_be_visible()
    page.evaluate('fixture.change({revision:fixture.revision+1,holdPreflight:false});fixture.resume()')
    expect(dialog).to_contain_text('case changed before publishing')
    assert not page.evaluate(writes)

    page.evaluate('fixture.change({collision:true})')
    confirm.click()
    expect(dialog).to_contain_text('service name Sites_Fictional_release is unavailable')
    assert not page.evaluate(writes)
    page.evaluate('fixture.change({collision:false,shared:true})')
    confirm.click()
    expect(dialog).to_contain_text('No features were uploaded to this item')
    expect(confirm).to_be_disabled()
    assert page.evaluate(writes) == ['createFolder', 'createService', 'update']
    close.click()
    expect(opener).to_be_focused()
    page.evaluate('fixture.change({shared:false,requests:[]})')
    opener.click()
    name.fill('Fictional second')
    confirm.press('Enter')
    expect(dialog).to_contain_text('Published 1 private hosted feature layer')
    expect(dialog.get_by_role('link', name='Sites_Fictional second (1 feature)')).to_be_visible()
    expect(confirm).to_be_disabled()
    assert page.evaluate(writes) == ['createFolder', 'createService', 'update', 'addToDefinition', 'addFeatures', 'query']
    close.click()
    expect(opener).to_be_focused()
    assert not errors and not unexpected, (errors, unexpected)
    print(f'PASS: {viewport} Publish UI, focus, scopes, availability, and mocked confirmation guards', flush=True)
    page.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'))
        try:
            for viewport in ({'width': 1440, 'height': 900}, {'width': 360, 'height': 740}):
                run(browser, viewport)
        finally:
            browser.close()
