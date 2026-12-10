import { jobErrorPanel } from './job-diagnostics.js';
import { DEFAULT_OUTPUT_WKID, jobs, makeDerivedParameters } from './gp-workflow.js';
import { suggestProjectedWkid } from './projected-wkid.js';
import { beginGpProgress, showJobOutput } from './gp-progress.js';

export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  if(!enterprise?.available('sites')){m.setController({});return;}
  const root=document.querySelector('#panel-left calcite-block');
  const workspace=window.__app['cdr-workspace'], view=window.__esriView;
  const hasLines=enterprise.available('lines');
  let busy=false, sessionGeneration=0, clearedInput, suggested;
  function make(tag,text,parent){const e=document.createElement(tag);if(text)e.textContent=text;parent.append(e);return e;}
  const host=root.firstElementChild;
  const options=host.querySelector('.tower-options');
  const settings=make('div',null,options);settings.className='enterprise-job';settings.dataset.towerWkid='';
  const pane=make('div',null,host);pane.className='enterprise-job';pane.dataset.job='sites';options.after(pane);
  const prerequisite='Choose a tower CSV and validate its columns, then run.';
  const label=make('calcite-label','Projected output coordinate system (WKID)',settings);
  const wkid=make('calcite-input-number',null,label);wkid.min='1';wkid.step='1';wkid.value=String(DEFAULT_OUTPUT_WKID);
  const outputWkid=()=>String(wkid.value??'').trim()===''?DEFAULT_OUTPUT_WKID:Number(wkid.value);
  const refresh=make('calcite-button','Refresh from map extent',settings);refresh.scale='s';refresh.appearance='outline';
  const suggestion=make('small',null,settings);suggestion.setAttribute('role','status');
  const use=make('calcite-button','Use suggested WKID',settings);use.scale='s';use.appearance='outline';
  function refreshSuggestion(){
    suggested=suggestProjectedWkid(view.extent);
    suggestion.textContent=`Suggested: ${suggested.name} (${suggested.wkid}). ${suggested.local?'The current extent fits one UTM zone.':'No single standard UTM zone fits this view.'}`;
  }
  refresh.onclick=refreshSuggestion;
  use.onclick=()=>{if(suggested)wkid.value=String(suggested.wkid);};
  refreshSuggestion();
  const run=make('calcite-button','Run tower job',pane);run.width='full';run.scale='s';
  make('small',hasLines?'Runs the tower job, then generates sector lines automatically.':'Sector lines are not configured for this deployment.',pane);
  const status=make('small',prerequisite,pane);status.setAttribute('role','status');
  const diagnostics=jobErrorPanel(pane);
  const invalidator=e=>{
    if(!e.composedPath().some(x=>x.localName==='calcite-button'&&['Clear session','Try fictional example'].includes(x.textContent?.trim())))return;
    sessionGeneration++;
    clearedInput=window.__app['cdr-tower-import-coverage']?.getInputs?.();
    diagnostics.clear();status.textContent=prerequisite;
  };
  run.addEventListener('click',async()=>{
    if(busy)return;
    const coverage=window.__app['cdr-tower-import-coverage'];
    const input=coverage?.getInputs?.();
    if(!input||input===clearedInput){status.textContent='Validate your tower CSV first.';if(options.querySelector('[data-tower-column-form]'))options.open=true;return;}
    const wkidValue=outputWkid();
    if(!Number.isSafeInteger(wkidValue)||wkidValue<=0){status.textContent='Enter a projected output WKID.';options.open=true;await wkid.setFocus?.();return;}
    options.open=false;
    const generation=sessionGeneration, context={revision:workspace.jobSnapshot().revision};
    context.unchanged=()=>pane.isConnected&&generation===sessionGeneration&&context.revision===workspace.jobSnapshot().revision&&coverage===window.__app['cdr-tower-import-coverage']&&input===coverage.getInputs()&&wkidValue===outputWkid();
    if(!confirm(`Send the validated tower table to ArcGIS Enterprise${hasLines?' and use the resulting tower points to generate sector lines':''}?`))return;
    await finish('sites',onStatus=>enterprise.run(input,wkidValue,onStatus),context);
  });
  async function finish(kind,operation,context,retrying=false){
    if(busy)return;
    if(!context.unchanged()){diagnostics.clear();status.textContent='The case inputs changed. The old results will not be applied.';return;}
    const progress=beginGpProgress();if(!progress){status.textContent='Another ArcGIS job is already running.';return;}
    let tool=jobs[kind].name;
    const update=message=>{status.textContent=message;progress.update(tool,message);};
    diagnostics.clear();busy=true;run.loading=true;run.disabled=true;wkid.disabled=true;use.disabled=true;diagnostics.busy(true);
    update(retrying?'Retrying result retrieval…':'Starting tower job…');
    const apply=async()=>{
      const results=await operation(update);
      if(!context.unchanged()){status.textContent='The job completed, but the case inputs changed. Results were not applied.';return false;}
      const rendering=showJobOutput(workspace,kind,results,update,kind==='lines'?['sites','lines']:['sites']);
      context.revision=workspace.jobSnapshot().revision;
      const {count,zoomed}=await rendering;
      if(!context.unchanged()){status.textContent='The case inputs changed.';return false;}
      context.count=count;
      if(count)context.zoomed=zoomed;
      return true;
    };
    try{
      if(!await apply())return;
      if(kind==='sites'&&hasLines&&workspace.jobSnapshot().sets.sites?.features.length){
        kind='lines';tool=jobs.lines.name;
        update('Tower points and sectors added. Starting sector lines…');
        const params=makeDerivedParameters(kind,workspace.jobSnapshot().sets);
        operation=onStatus=>enterprise.runJob(kind,params,onStatus);
        if(!await apply())return;
      }
      status.textContent=kind==='lines'?'Tower points, sectors, and sector lines added to the map.':'Tower points and sectors added to the map.';
      if(!context.count)status.textContent=kind==='lines'?'Tower outputs are on the map. The sector-lines job returned no mappable features.':'Tower job finished. No mappable features were returned.';
      if(context.count)status.textContent+=context.zoomed?' Zoomed to the output extent.':' Could not zoom to the output extent. Use Zoom to results to try again.';
    }catch(error){
      const prefix=kind==='lines'?'Tower results were added. Sector lines: ':'';
      if(error?.diagnostic){status.textContent=prefix+error.message;diagnostics.show(error,tool,context.unchanged()?retry=>finish(kind,retry,context,true):null);}
      else if(/^(Sign in to Portal|Enter an appropriate|Another ArcGIS job)/.test(error?.message||'')){status.textContent=prefix+error.message;}
      else{status.textContent=prefix+'Could not apply the results to the workspace.';diagnostics.show(error,tool);}
    }finally{progress.finish(tool,status.textContent);busy=false;run.loading=false;run.disabled=false;wkid.disabled=false;use.disabled=false;diagnostics.busy(false);}
  }
  const sidebar=document.querySelector('#panel-left');
  sidebar.addEventListener('click',invalidator,true);
  m.onTeardown(()=>{settings.remove();pane.remove();sidebar.removeEventListener('click',invalidator,true);});
  m.setController({outputWkid});
}
