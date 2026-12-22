import { recordSessionAction } from './session-log.js';
import { parameterHelp } from './parameter-help.js';
import { jobErrorPanel } from './job-diagnostics.js';
import { DEFAULT_OUTPUT_WKID, jobs } from './gp-workflow.js';
import { suggestProjectedWkid } from './projected-wkid.js';
import { beginGpProgress, showJobOutput } from './gp-progress.js';
import { createCaseSetupStep } from './case-setup-step.js';

export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const available=Boolean(enterprise?.available('sites'));
  const workspace=window.__app['cdr-workspace'], view=window.__esriView;
  const [SpatialReference]=await $arcgis.import(['@arcgis/core/geometry/SpatialReference.js']);
  let busy=false, sessionGeneration=0, hasSource=false;
  function make(tag,text,parent){const e=document.createElement(tag);if(text)e.textContent=text;parent.append(e);return e;}
  const review=workspace.towerReview;
  const location=createCaseSetupStep('tower-location','2. Select where the tower data is located','Complete step 1: choose a tower spreadsheet.');
  const settings=location.body;
  settings.dataset.towerWkid='';
  review.element.before(location.element);
  make('p','Search for the city or area covered by your tower data, or pan and zoom the 2D map. Then click Set WKID from map. If you know the projected WKID, you can enter it directly.',settings).className='tower-step-help';
  const search=document.createElement('arcgis-search');
  search.id='address-search';
  search.setAttribute('reference-element','analysis-map');
  search.setAttribute('all-placeholder','Search city or address');
  search.setAttribute('suggestions-disabled','');
  settings.append(search);
  const pane=make('div',null,review.body);pane.className='enterprise-job';pane.dataset.job='sites';
  const action=available?'Run tower job':'Validate tower inputs';
  const prerequisite=available?'Choose a tower spreadsheet, set the output WKID, and review the tower parameters.':'The tower tool is not configured for this deployment. You can still validate and copy the tower inputs.';
  if(available)make('p','Run tower job checks the current inputs and, if valid, sends the tower table to the configured ArcGIS Enterprise service.',pane).className='tower-step-help';
  const label=make('calcite-label','Projected output coordinate system (WKID)',settings);
  const wkid=make('calcite-input-number',null,label);wkid.min='1';wkid.step='1';wkid.placeholder=String(DEFAULT_OUTPUT_WKID);
  parameterHelp(wkid,'The ArcGIS ID of the projected coordinate system used for the tower job output. This does not change how the input longitude and latitude are read.');
  const outputWkid=()=>String(wkid.value??'').trim()===''?DEFAULT_OUTPUT_WKID:Number(wkid.value);
  const locationReady=()=>{
    const value=outputWkid();
    return String(wkid.value??'').trim()!==''&&Number.isSafeInteger(value)&&value>0&&!new SpatialReference({wkid:value}).isGeographic;
  };
  const syncSteps=()=>{
    location.setAvailable(hasSource);
    review.setAvailable(hasSource&&locationReady());
  };
  const sourceChanged=accepted=>{hasSource=accepted;syncSteps();inputsChanged();};
  const inputsChanged=()=>{
    if(!busy){diagnostics.clear();status.textContent=prerequisite;}
  };
  const invalidateParameters=()=>{
    window.__app['cdr-tower-import-coverage']?.invalidate?.();
    syncSteps();
    inputsChanged();
  };
  const refresh=make('calcite-button','Set WKID from map',settings);refresh.scale='s';refresh.appearance='outline';
  const suggestion=make('small',null,settings);suggestion.setAttribute('role','status');
  refresh.onclick=()=>{
    if(busy||!hasSource)return;
    const suggested=suggestProjectedWkid(view.extent);
    wkid.value=String(suggested.wkid);
    invalidateParameters();
    suggestion.textContent=suggested.local?`Applied ${suggested.name} (${suggested.wkid}).`:`Applied ${suggested.name} (${suggested.wkid}). No single standard UTM zone fits this view. Zoom in and try again, or enter a WKID manually.`;
  };
  for(const event of ['calciteInputNumberInput','calciteInputNumberChange']){
    wkid.addEventListener(event,()=>{
      const value=String(wkid.value??'').trim();
      suggestion.textContent=value&&!locationReady()?'Enter a projected WKID, such as 3857 for Web Mercator.':'';
      invalidateParameters();
    });
  }
  const run=make('calcite-button',action,pane);run.width='full';run.scale='s';
  const status=make('small',prerequisite,pane);status.setAttribute('role','status');status.tabIndex=-1;
  const diagnostics=jobErrorPanel(pane);
  const invalidator=e=>{
    if(!e.composedPath().some(x=>x.localName==='calcite-button'&&x.id==='clear-session'))return;
    sessionGeneration++;
    wkid.value='';suggestion.textContent='';syncSteps();
    diagnostics.clear();status.textContent=prerequisite;
  };
  run.addEventListener('click',async()=>{
    if(busy)return;
    if(!hasSource){status.textContent='Complete step 1: choose a tower spreadsheet.';return;}
    if(!locationReady()){status.textContent='Complete step 2: set a projected output WKID from the map or enter it manually.';return;}
    const coverage=window.__app['cdr-tower-import-coverage'];
    const {input,error}=coverage?.validate?.(available?'select Run tower job again':'validate again')??{error:'Complete step 1: choose a tower spreadsheet.'};
    if(!input){
      status.textContent=error;
      status.focus();
      return;
    }
    if(!available){
      status.textContent='Tower inputs validated. You can preview and copy them in step 3.';
      return;
    }
    const wkidValue=outputWkid();
    const generation=sessionGeneration, context={revision:workspace.jobSnapshot().revision};
    context.unchanged=()=>pane.isConnected&&generation===sessionGeneration&&context.revision===workspace.jobSnapshot().revision&&coverage===window.__app['cdr-tower-import-coverage']&&input===coverage.getInputs()&&locationReady()&&wkidValue===outputWkid();
    await finish((onStatus,isCurrent)=>enterprise.run(input,wkidValue,onStatus,isCurrent),context);
  });
  async function finish(operation,context,retrying=false){
    if(busy)return;
    if(!context.unchanged()){diagnostics.clear();status.textContent='Case inputs changed. Results will not be applied.';return;}
    const progress=beginGpProgress();if(!progress){status.textContent='Another ArcGIS job is already running.';return;}
    const tool=jobs.sites.name;
    const update=message=>{status.textContent=message;progress.update(tool,message);};
    diagnostics.clear();busy=true;run.loading=true;run.disabled=true;wkid.disabled=true;refresh.disabled=true;diagnostics.busy(true);
    update(retrying?'Retrying result retrieval…':'Starting tower job…');
    const apply=async()=>{
      const results=await operation(update,context.unchanged);
      if(!context.unchanged()){status.textContent='Case inputs changed during the job. Results were not applied.';return false;}
      const rendering=showJobOutput(workspace,'sites',results,update);
      context.revision=workspace.jobSnapshot().revision;
      const {count,zoomed}=await rendering;
      if(!context.unchanged()){status.textContent='The case inputs changed.';return false;}
      recordSessionAction('ArcGIS jobs',`${tool}: ${count?'results applied':'no mappable output'}`);
      context.count=count;
      if(count)context.zoomed=zoomed;
      return true;
    };
    try{
      if(!await apply())return;
      status.textContent=context.count?'Tower points and sectors added to the map.':'The tower job returned no mappable features.';
      if(context.count)status.textContent+=context.zoomed?' Zoomed to results.':' Could not zoom automatically.';
    }catch(error){
      recordSessionAction('ArcGIS jobs',`${tool}: operation failed`);
      if(error?.diagnostic){status.textContent=error.message;diagnostics.show(error,tool,context.unchanged()?retry=>finish(retry,context,true):null);}
      else if(/^(Sign in to |Enter a WKID|Another ArcGIS job|Wait for the current ArcGIS job|Case inputs changed before (submission|result retrieval))/.test(error?.message||'')){status.textContent=error.message;}
      else{status.textContent='Could not apply the results to the workspace.';diagnostics.show(error,tool);}
    }finally{progress.finish(tool,status.textContent);busy=false;run.loading=false;run.disabled=false;wkid.disabled=false;refresh.disabled=false;diagnostics.busy(false);}
  }
  document.addEventListener('click',invalidator,true);
  m.onTeardown(()=>{location.element.remove();pane.remove();document.removeEventListener('click',invalidator,true);});
  m.setController({outputWkid,inputsChanged,sourceChanged});
}
