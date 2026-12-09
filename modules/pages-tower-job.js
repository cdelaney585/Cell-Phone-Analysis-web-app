import { jobErrorPanel } from './job-diagnostics.js';
import { DEFAULT_OUTPUT_WKID, jobs } from './gp-workflow.js';
export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const root=document.querySelector('#panel-left calcite-block');
  if(!enterprise?.available('sites')) { m.setController({}); return; }
  let busy=false, sessionGeneration=0, clearedInput;
  function make(tag,text,parent){ const e=document.createElement(tag); if(text)e.textContent=text; parent.append(e); return e; }
  const host=root.firstElementChild;
  const pane=make('div',null,host);
  pane.className='enterprise-job';
  pane.dataset.job='sites';
  host.firstElementChild.after(pane);
  const prerequisite='Choose a tower CSV and validate its columns, then run. The output defaults to Web Mercator (3857).';
  const label=make('calcite-label','Projected output coordinate system (WKID)',pane);
  const wkid=make('calcite-input-number',null,label); wkid.min='1'; wkid.step='1'; wkid.value=String(DEFAULT_OUTPUT_WKID);
  const outputWkid=()=>String(wkid.value??'').trim()===''?DEFAULT_OUTPUT_WKID:Number(wkid.value);
  const run=make('calcite-button','Run tower job',pane);
  run.width='full'; run.scale='s';
  const status=make('small',prerequisite,pane); status.setAttribute('role','status');
  const invalidator=e=>{
    if(!e.composedPath().some(x=>x.localName==='calcite-button'&&['Clear session','Try fictional example'].includes(x.textContent?.trim())))return;
    sessionGeneration++;
    clearedInput=window.__app['cdr-tower-import-coverage']?.getInputs?.();
    diagnostics.clear();
    status.textContent=prerequisite;
  };
  const diagnostics=jobErrorPanel(pane);
  const workspace=window.__app['cdr-workspace'];
  run.addEventListener('click',async()=>{
    if(busy){status.textContent='Another tower job is in progress in this tab.';return;}
    const coverage=window.__app['cdr-tower-import-coverage'];
    const input=coverage?.getInputs?.();
    if(!input||input===clearedInput){status.textContent='Validate your tower CSV first.';return;}
    const wkidValue=outputWkid();
    if(!Number.isSafeInteger(wkidValue)||wkidValue<=0){status.textContent='Enter a projected output WKID.';await wkid.setFocus?.();return;}
    const generation=sessionGeneration, revision=workspace.jobSnapshot().revision;
    const unchanged=()=>pane.isConnected&&generation===sessionGeneration&&revision===workspace.jobSnapshot().revision&&coverage===window.__app['cdr-tower-import-coverage']&&input===coverage.getInputs()&&wkidValue===outputWkid();
    if(!confirm('Send the validated tower table to the configured ArcGIS Enterprise service?')) return;
    diagnostics.clear();
    await finish(onStatus=>enterprise.run(input,wkidValue,onStatus),unchanged);
  });
  async function finish(operation,unchanged,retrying=false){
    if(busy)return;
    if(retrying&&!unchanged()){diagnostics.clear();status.textContent='The case inputs changed. The old results will not be applied.';return;}
    busy=true;run.loading=true;run.disabled=true;diagnostics.busy(true);
    status.textContent=retrying?'Checking Portal sign-in and retrying result retrieval…':'Checking your Portal session and submitting…';
    try {
      const results=await operation(message=>status.textContent=message);
      if(!unchanged()) {
        diagnostics.clear();status.textContent='The job completed, but the tower inputs or session changed. The results were not applied.';return;
      }
      workspace.applyTowerResult(results);
      diagnostics.clear();status.textContent='Tower points and sectors added to the map.';
    } catch(error) {
      if(error?.diagnostic){status.textContent=error.message;diagnostics.show(error,jobs.sites.name,unchanged()?retry=>finish(retry,unchanged,true):null);}
      else if(/^(Sign in to Portal|Enter an appropriate|Another ArcGIS job)/.test(error?.message||'')){status.textContent=error.message;}
      else {status.textContent='Could not apply the tower results to the workspace.';diagnostics.show(error,jobs.sites.name);}
    } finally {busy=false;run.loading=false;run.disabled=false;diagnostics.busy(false);}
  }
  const sidebar=document.querySelector('#panel-left');
  sidebar.addEventListener('click',invalidator,true);
  m.onTeardown(()=>{pane.remove();sidebar.removeEventListener('click',invalidator,true);});
  m.setController({outputWkid});
}
