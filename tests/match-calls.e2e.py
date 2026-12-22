"""Network-blocked Match calls browser test. Run with Playwright and Chromium.

CHROME_PATH may point to installed Chrome. Keep the real app GP/auth logic,
workspace, and Match calls controller; mock only the SDK and the unused UI.
"""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'http://match-fixture.test'
BOOT = '''<script>
const fixture = window.fixture = {signedIn:true, submissions:[], retrievals:[], fail:[]};
const set = features => ({spatialReference:{wkid:4326}, features});
const site = id => ({geometry:{x:-118,y:34},attributes:{UNIQUEID:id}});
const sector = id => ({geometry:{rings:[[[-118,34],[-118,35],[-117,35],[-118,34]]]},attributes:{UNIQUEID:id}});
fixture.towers = {out_site_feature_class:set(['LAB-001','LAB-002'].map(site)),out_sector_feature_class:set(['LAB-001','LAB-002'].map(sector))};
class Collection extends Array { toArray(){return [...this];} }
class GraphicsLayer {
  constructor(props){Object.assign(this,props);this.graphics=new Collection();}
  addMany(items){this.graphics.push(...items);}
  removeAll(){this.graphics.length=0;}
}
customElements.define('arcgis-map',class extends HTMLElement {
  viewOnReady(){this.view={goTo:async()=>{}};this.map={add(){},addMany(){}};}
});
customElements.define('calcite-select',class extends HTMLElement {
  get value(){return this.override ?? [...this.children].find(o=>o.selected)?.value ?? '';}
  set value(value){this.override=value;}
});
for(const name of ['arcgis-sketch','calcite-button','calcite-panel','calcite-dialog','calcite-block','calcite-slider','calcite-input-number'])
  customElements.define(name,class extends HTMLElement {});
const taskKind = url => new URL(url).pathname.split('/')[1];
const gp = {submitJob:async(url, params)=>{
  const kind=taskKind(url), jobId='MOCK-'+(fixture.submissions.length+1);
  fixture.submissions.push({kind,params,jobId});
  return {jobId, jobStatus:'esriJobSubmitted', waitForJobCompletion:()=>kind==='calls'?new Promise(resolve=>{fixture.complete=resolve;}):Promise.resolve()};
}};
const identity={registerOAuthInfos(){},getCredential:async()=>{},checkSignInStatus:async()=>{
  if(fixture.holdAuth){fixture.holdAuth=false;await new Promise(resolve=>{fixture.resumeAuth=resolve;});}
  if(!fixture.signedIn)throw Error('Mock not signed in');
}};
const request=async url=>{
  const kind=taskKind(url), key=url.split('/').at(-1), jobId=url.split('/').at(-3);
  fixture.retrievals.push({kind,key,jobId});
  if(fixture.fail.includes(key)){fixture.fail=fixture.fail.filter(k=>k!==key);throw Error('Fictional output unavailable');}
  const calls=fixture.submissions.find(job=>job.jobId===jobId)?.params.in_table?.features??[];
  const features=calls.map(({attributes:a})=>({
    geometry:(key==='out_sector_feature_class'?sector:site)(a.SyntheticID).geometry,
    attributes:{OBJECTID:a.OBJECTID,UNIQUEID:a.SyntheticID,SUBSCRIBER:a.Subscriber,STARTTIME:a.EventTime}
  }));
  const value=key==='out_site_feature_class'||key==='out_sector_feature_class'?{...set(features),fields:[{name:'STARTTIME'},{name:'SUBSCRIBER'}]}:set([]);
  return {data:{value}};
};
window.$arcgis={import:async names=>names.map(name=>{
  if(name.includes('GraphicsLayer'))return GraphicsLayer;
  if(name.endsWith('/Graphic.js'))return class {constructor(props){Object.assign(this,props);}};
  if(name.includes('jsonUtils'))return {fromJSON:g=>g};
  if(name.includes('reactiveUtils'))return {watch:()=>({remove(){}})};
  if(name.includes('labelPointOperator'))return {execute:()=>null};
  if(name.includes('OAuthInfo'))return class {};
  if(name.includes('IdentityManager'))return identity;
  if(name.includes('geoprocessor'))return gp;
  if(name.includes('SpatialReference'))return class {};
  if(name.endsWith('/request.js'))return request;
  throw Error('Unexpected SDK import: '+name);
})};
</script>'''
CONFIG = '''import {jobs} from './modules/gp-workflow.js';
export const config={portalUrl:'https://fictional-portal.invalid',oauthClientId:'fixture',
  ...Object.fromEntries(Object.entries(jobs).filter(([k])=>k!=='sites').map(([k,v])=>[v.url,`https://fictional-gp.invalid/${k}/GPServer/${v.name}`]))};'''


def run(browser):
    page = browser.new_page(service_workers='block')
    errors, unexpected = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: (errors.append('Unexpected confirmation'), dialog.dismiss()))

    def route(intercept):
        url = intercept.request.url
        if url in (ORIGIN + '/', ORIGIN + '/?offline'):
            html = (ROOT / 'index.html').read_text(encoding='utf-8')
            html = re.sub(r'^.*https://js\.arcgis\.com/.*\n', '', html, flags=re.M)
            html = html.replace('<script type="module" src="./app.js"></script>', BOOT + '<script type="module" src="./app.js"></script>')
            html = html.replace('id="panel-right"', 'hidden id="panel-right"')  # Skip remote chart widgets.
            intercept.fulfill(content_type='text/html', body=html)
        elif url == ORIGIN + '/config.js':
            offline = page.url.endswith('?offline')
            intercept.fulfill(content_type='text/javascript', body='export const config={};' if offline else CONFIG)
        elif url == ORIGIN + '/app.js':
            app = (ROOT / 'app.js').read_text(encoding='utf-8')
            app, count = re.subn(r'const modules = \[.*?\];', "const modules = ['cdr-workspace','pages-derived-jobs'];", app, flags=re.S)
            assert count == 1
            intercept.fulfill(content_type='text/javascript', body=app)
        elif url.startswith(ORIGIN + '/modules/'):
            path = ROOT / 'modules' / url.rsplit('/', 1)[1]
            intercept.fulfill(content_type='text/javascript', body=path.read_text(encoding='utf-8'))
        elif url in (ORIGIN + '/styles.css', ORIGIN + '/theme-navy-gold.css', ORIGIN + '/favicon.ico'):
            intercept.fulfill(body='')
        else:
            unexpected.append(url)
            intercept.abort()

    page.route('**/*', route)
    page.goto(ORIGIN + '/')
    page.wait_for_function("document.querySelector('#startup-status').hidden || document.querySelector('#startup-status').textContent.includes('could not start')")
    assert page.locator('#startup-status').is_hidden(), errors
    calls = page.locator('#workflow-calls')
    options = calls.locator('[data-call-options]')
    job = calls.locator('[data-job=calls]')
    status = job.locator('small')
    run_job = job.get_by_text('Run call matching', exact=True)
    retry = job.get_by_text('Retry result retrieval', exact=True)
    expect(calls.locator(':scope > .tower-step > :is(h3, summary)')).to_have_text([
        '1. Choose call spreadsheet', '2. Review call parameters', '3. Run tool'])
    expect(run_job).to_have_count(1)
    expect(run_job).to_be_visible()
    expect(calls.get_by_text('Validate parameters', exact=True)).to_have_count(0)
    expect(calls.get_by_text('Validate call inputs', exact=True)).to_have_count(0)

    def upload(timestamp='2026-01-16T12:00:00Z', sub='001'):
        csv = f'Cell ID,StartTime,Subscriber,Direction,Alt,Duration,ProviderX,ProviderY\nLAB-001,{timestamp},{sub},  00mT  ,Incoming,25,-118,34\n'
        calls.locator('input[type=file]').set_input_files({'name':'fictional.csv','mimeType':'text/csv','buffer':csv.encode()})
        expect(options.locator('[data-call-direction]')).to_have_js_property('value', 'Direction')

    def remap(control, value, event='calciteSelectChange'):
        control.evaluate('(el,[value,type])=>{el.value=value;el.dispatchEvent(new Event(type,{bubbles:true}));}', [value, event])

    def submitted(kinds):
        assert page.evaluate('fixture.submissions.map(job=>job.kind)') == kinds

    def towers():
        page.evaluate("__app['cdr-workspace'].applyTowerResult(fixture.towers)")

    run_job.click()
    expect(status).to_contain_text('Complete step 1')
    upload('not-a-timestamp')
    run_job.click()
    expect(status).to_contain_text('CSV row 2: invalid or ambiguous start timestamp')
    upload(sub='0'*256)
    run_job.click()
    expect(status).to_contain_text('CSV row 2:')
    expect(status).to_contain_text('255 characters')
    upload()
    subscriber = options.locator('calcite-label').filter(has_text=re.compile('^Subscriber')).locator('calcite-select')
    remap(subscriber, '')
    options.evaluate('el=>el.open=false')
    run_job.click()
    expect(status).to_contain_text('1 required field is missing')
    expect(options).to_have_js_property('open', True)
    expect(subscriber).to_have_attribute('aria-invalid', 'true')
    remap(subscriber, 'Subscriber')
    option_x = options.get_by_label('Estimated location X', exact=True)
    option_x.select_option('ProviderX')
    run_job.click()
    expect(status).to_contain_text('1 required field is missing')
    option_x.select_option('')
    run_job.click()
    expect(status).to_contain_text('Run the tower job for the same case')
    submitted([])

    towers()
    page.evaluate('fixture.signedIn=false')
    run_job.click()
    expect(status).to_contain_text('Sign in to ArcGIS Enterprise')
    submitted([])
    page.evaluate("fixture.signedIn=true; document.querySelector('#portal-sign-in').click()")
    expect(page.locator('#portal-sign-in')).to_have_text('Signed in to ArcGIS Enterprise')
    direction = options.locator('[data-call-direction]')
    remap(direction, 'Alt')
    options.get_by_label('Duration (seconds)', exact=True).select_option('Duration')

    # Do not send stale inputs if the case changes while the auth check is pending.
    page.evaluate('fixture.holdAuth=true')
    run_job.click()
    page.wait_for_function("typeof fixture.resumeAuth === 'function'")
    run_job.evaluate('el=>el.click()')
    remap(direction, 'Direction')
    page.evaluate('fixture.resumeAuth()')
    expect(status).to_contain_text('No job was submitted')
    submitted([])

    run_job.click()
    expect(status).to_contain_text('Job MOCK-1 submitted')
    expect(run_job).to_have_js_property('loading', True)
    expect(run_job).to_have_js_property('disabled', True)
    run_job.evaluate('el=>el.click()')
    submitted(['calls'])
    assert page.evaluate('''() => {
      const s=__app['cdr-workspace'].analysisSnapshot(), p=fixture.submissions[0].params;
      const row=p.in_table.features[0].attributes;
      return s.rows[0].directionRaw==='  00mT  ' && s.directionColumn==='Direction' &&
        row.Subscriber==='001' && row.SyntheticID==='LAB-001' && row.DurationSeconds===25 &&
        !/direction|00mT|Incoming/i.test(JSON.stringify(p)) && p.in_site_features.features.length===2 && p.in_sector_features.features.length===2;
    }''')
    page.evaluate("fixture.fail=['out_sector_feature_class']; fixture.complete()")
    expect(status).to_contain_text('could not be retrieved')
    expect(retry).to_be_visible()
    submitted(['calls'])
    retry.click()
    expect(status).to_contain_text('1 matched call points')
    expect(run_job).to_have_js_property('loading', False)
    submitted(['calls','lines','tracks','time'])
    assert page.evaluate("fixture.retrievals.filter(r=>r.kind==='calls').map(r=>[r.jobId,r.key])") == [
        ['MOCK-1','out_site_feature_class'], ['MOCK-1','out_sector_feature_class'], ['MOCK-1','out_sector_feature_class']]
    assert page.evaluate("fixture.submissions[1].params.in_site_features.features.map(f=>f.attributes.UNIQUEID)") == ['LAB-001']

    run_job.click()
    expect(status).to_contain_text('Job MOCK-5 submitted')
    remap(direction, 'Alt')
    page.evaluate('fixture.complete()')
    expect(status).to_contain_text('Results were not applied')
    assert page.evaluate("!__app['cdr-workspace'].jobSnapshot().sets.calls")

    run_job.click()
    expect(status).to_contain_text('Job MOCK-6 submitted')
    page.evaluate("fixture.fail=['out_site_feature_class']; fixture.complete()")
    expect(retry).to_be_visible()
    page.locator('#clear-session').click()
    before_retry = page.evaluate('fixture.retrievals.length')
    retry.click()
    expect(status).to_contain_text('Case inputs changed')
    assert page.evaluate('fixture.retrievals.length') == before_retry
    submitted(['calls','lines','tracks','time','calls','calls'])
    run_job.click()
    expect(status).to_contain_text('Complete step 1')

    # Old tower graphics are not eligible after their inputs have changed.
    upload()
    towers()
    page.evaluate("__app['cdr-workspace'].invalidateAnalysisInventory()")
    run_job.click()
    expect(status).to_contain_text('Run the tower job for the same case')
    submitted(['calls','lines','tracks','time','calls','calls'])

    # A missing optional output must not remove the match or rerun follow-ups.
    towers()
    options.get_by_label('Estimated location X', exact=True).select_option('ProviderX')
    options.get_by_label('Estimated location Y', exact=True).select_option('ProviderY')
    run_job.click()
    expect(status).to_contain_text('Job MOCK-7 submitted')
    page.evaluate("fixture.fail=['out_call_points']; fixture.complete()")
    expect(status).to_contain_text('Optional output unavailable')
    expect(run_job).to_have_js_property('loading', False)
    assert page.evaluate("__app['cdr-workspace'].inspect().matched") == 1
    kinds = ['calls','lines','tracks','time','calls','calls','calls','lines','tracks','time']
    submitted(kinds)
    retry.click()
    expect(status).to_contain_text('Optional outputs retrieved')
    submitted(kinds)
    assert page.evaluate("fixture.retrievals.filter(r=>r.jobId==='MOCK-7').map(r=>r.key)") == [
        'out_site_feature_class','out_sector_feature_class','out_call_points','out_call_points']

    page.goto(ORIGIN + '/?offline')
    expect(run_job).to_have_count(0)
    validate = job.get_by_text('Validate call inputs', exact=True)
    expect(validate).to_be_visible()
    upload('bad')
    validate.click()
    expect(status).to_contain_text('CSV row 2: invalid')
    upload()
    remap(direction, '')
    validate.click()
    expect(status).to_contain_text('Ready for local review. Nothing was submitted.')
    assert page.evaluate("__app['cdr-workspace'].analysisSnapshot().rows.every(r=>!Object.hasOwn(r,'directionRaw'))")
    submitted([])
    assert not errors, errors
    assert not unexpected, unexpected
    print('PASS: Match calls invalid inputs, auth/tower prerequisites, one click, duplicate/stale guards, retrieval-only retry, follow-ons, and offline review')


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), args=['--disable-background-networking'])
        try:
            run(browser)
        finally:
            browser.close()
