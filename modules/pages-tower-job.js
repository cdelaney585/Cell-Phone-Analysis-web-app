import { jobErrorPanel } from './job-diagnostics.js';
import { jobs } from './gp-workflow.js';
export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const root=document.querySelector('#panel-left calcite-block');
  if(!enterprise) { m.setController({}); return; }
  let target, section, busy=false, sessionGeneration=0;
  const invalidator=e=>{if(e.composedPath().some(x=>x.localName==='calcite-button'&&['Clear session','Try fictional example'].includes(x.textContent?.trim())))sessionGeneration++;};
  document.querySelector('#panel-left').addEventListener('click',invalidator,true);
  function make(tag,text,parent){ const e=document.createElement(tag); if(text)e.textContent=text; parent.append(e); return e; }
  function attach(){
    const host=root.querySelector('[data-coverage-mapping]');
    if(!host||host===target)return;
    section?.remove(); target=host;
    const pane=section=make('div',null,host);
    make('p','Run sends the validated tower table to the configured ArcGIS Enterprise service. Sign in before opening a CSV.',pane);
    const label=make('calcite-label','Projected output coordinate system (WKID)',pane);
    const wkid=make('calcite-input-number',null,label); wkid.min='1'; wkid.step='1';
    const run=make('calcite-button','Run tower job',pane);
    const status=make('p',null,pane); status.setAttribute('role','status');
    const diagnostics=jobErrorPanel(pane);
    const workspace=window.__app['cdr-workspace'];
    run.addEventListener('click',async()=>{
      if(busy){status.textContent='Another tower job is in progress in this tab.';return;}
      const coverage=window.__app['cdr-tower-import-coverage'];
      const input=coverage?.getInputs?.();
      if(!input){status.textContent='Validate your tower CSV first.';return;}
      const generation=sessionGeneration, revision=workspace.jobSnapshot().revision, wkidValue=Number(wkid.value);
      const unchanged=()=>pane.isConnected&&generation===sessionGeneration&&revision===workspace.jobSnapshot().revision&&coverage===window.__app['cdr-tower-import-coverage']&&input===coverage.getInputs()&&wkidValue===Number(wkid.value);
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
  }
  const observer=new MutationObserver(attach);
  observer.observe(root,{subtree:true,childList:true}); attach();
  m.onTeardown(()=>{observer.disconnect();section?.remove();document.querySelector('#panel-left').removeEventListener('click',invalidator,true);});
  m.setController({});
}
