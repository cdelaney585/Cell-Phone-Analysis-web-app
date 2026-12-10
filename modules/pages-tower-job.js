import { recordSessionAction } from './session-log.js';
import { parameterHelp } from './parameter-help.js';
import { jobErrorPanel } from './job-diagnostics.js';
import { DEFAULT_OUTPUT_WKID, jobs, makeDerivedParameters } from './gp-workflow.js';
import { suggestProjectedWkid } from './projected-wkid.js';
import { beginGpProgress, showJobOutput } from './gp-progress.js';

export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const available=Boolean(enterprise?.available('sites'));
  const root=document.querySelector('#panel-left calcite-block');
  const workspace=window.__app['cdr-workspace'], view=window.__esriView;
  const hasLines=Boolean(enterprise?.available('lines'));
  let busy=false, sessionGeneration=0, clearedInput;
  function make(tag,text,parent){const e=document.createElement(tag);if(text)e.textContent=text;parent.append(e);return e;}
  const host=root.firstElementChild;
  const options=host.querySelector('.tower-options');
  const settings=make('section',null,host);settings.className='enterprise-job tower-step';settings.dataset.towerWkid='';options.before(settings);
  make('h3','2. Select where the tower data is located',settings).className='tower-step-title';
  make('p','Use Search on the 2D map to find the city or area covered by your tower data. Zoom to that area, then click Set WKID from map. If you know the projected WKID, you can enter it directly.',settings).className='tower-step-help';
  const pane=make('section',null,host);pane.className='enterprise-job tower-step';pane.dataset.job='sites';options.after(pane);
  make('h3','4. Run tool',pane).className='tower-step-title';
  const prerequisite=available?'Complete steps 2 and 3 before running the tower tool.':'The tower tool is not configured for this deployment. You can still validate parameters and copy the tool inputs.';
  const label=make('calcite-label','Projected output coordinate system (WKID)',settings);
  const wkid=make('calcite-input-number',null,label);wkid.min='1';wkid.step='1';wkid.placeholder=String(DEFAULT_OUTPUT_WKID);
  parameterHelp(wkid,'The ArcGIS ID of the projected coordinate system used for the tower job output. This does not change how the input longitude and latitude are read.');
  const outputWkid=()=>String(wkid.value??'').trim()===''?DEFAULT_OUTPUT_WKID:Number(wkid.value);
  const locationReady=()=>String(wkid.value??'').trim()!==''&&Number.isSafeInteger(outputWkid())&&outputWkid()>0;
  const invalidateParameters=()=>{
    const coverage=window.__app['cdr-tower-import-coverage'];
    if(coverage?.getInputs?.())coverage.invalidate();
    status.textContent=prerequisite;
  };
  const refresh=make('calcite-button','Set WKID from map',settings);refresh.scale='s';refresh.appearance='outline';
  const suggestion=make('small',null,settings);suggestion.setAttribute('role','status');
  refresh.onclick=()=>{
    if(busy)return;
    const suggested=suggestProjectedWkid(view.extent);
    wkid.value=String(suggested.wkid);
    invalidateParameters();
    if(options.querySelector('[data-tower-column-form]'))options.open=true;
    suggestion.textContent=suggested.local?`Applied ${suggested.name} (${suggested.wkid}).`:`Applied ${suggested.name} (${suggested.wkid}). No single standard UTM zone fits this view. Zoom in and try again, or enter a WKID manually.`;
  };
  wkid.addEventListener('calciteInputNumberInput',()=>{suggestion.textContent='';invalidateParameters();});
  const run=make('calcite-button','Run tower job',pane);run.width='full';run.scale='s';run.disabled=!available;
  if(available)make('small',hasLines?'Generates sector lines automatically if the tower job returns sites.':'Sector line generation is not configured.',pane);
  const status=make('small',prerequisite,pane);status.setAttribute('role','status');
  const diagnostics=jobErrorPanel(pane);
  const invalidator=e=>{
    if(!e.composedPath().some(x=>x.localName==='calcite-button'&&x.id==='clear-session'))return;
    sessionGeneration++;
    clearedInput=window.__app['cdr-tower-import-coverage']?.getInputs?.();
    wkid.value='';suggestion.textContent='';
    diagnostics.clear();status.textContent=prerequisite;
  };
  run.addEventListener('click',async()=>{
    if(busy||!available)return;
    if(!locationReady()){status.textContent='Complete step 2: set the output WKID from the map or enter it manually.';await wkid.setFocus?.();return;}
    const coverage=window.__app['cdr-tower-import-coverage'];
    const input=coverage?.getInputs?.();
    if(!input||input===clearedInput){status.textContent='Complete step 3: validate the tower parameters first.';if(options.querySelector('[data-tower-column-form]'))options.open=true;return;}
    const wkidValue=outputWkid();
    options.open=false;
    const generation=sessionGeneration, context={revision:workspace.jobSnapshot().revision};
    context.unchanged=()=>pane.isConnected&&generation===sessionGeneration&&context.revision===workspace.jobSnapshot().revision&&coverage===window.__app['cdr-tower-import-coverage']&&input===coverage.getInputs()&&wkidValue===outputWkid();
    if(!confirm(`Send the validated tower table to the configured ArcGIS Enterprise service${hasLines?' and send any resulting tower points to the sector lines tool':''}?`))return;
    await finish('sites',onStatus=>enterprise.run(input,wkidValue,onStatus),context);
  });
  async function finish(kind,operation,context,retrying=false){
    if(busy)return;
    if(!context.unchanged()){diagnostics.clear();status.textContent='Case inputs changed. Results will not be applied.';return;}
    const progress=beginGpProgress();if(!progress){status.textContent='Another ArcGIS job is already running.';return;}
    let tool=jobs[kind].name;
    const update=message=>{status.textContent=message;progress.update(tool,message);};
    diagnostics.clear();busy=true;run.loading=true;run.disabled=true;wkid.disabled=true;refresh.disabled=true;diagnostics.busy(true);
    update(retrying?'Retrying result retrieval…':'Starting tower job…');
    const apply=async()=>{
      const results=await operation(update);
      if(!context.unchanged()){status.textContent='Case inputs changed during the job. Results were not applied.';return false;}
      const rendering=showJobOutput(workspace,kind,results,update,kind==='lines'?['sites','lines']:['sites']);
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
      if(kind==='sites'&&hasLines&&workspace.jobSnapshot().sets.sites?.features.length){
        kind='lines';tool=jobs.lines.name;
        update('Tower points and sectors added. Starting sector lines…');
        const params=makeDerivedParameters(kind,workspace.jobSnapshot().sets);
        operation=onStatus=>enterprise.runJob(kind,params,onStatus);
        if(!await apply())return;
      }
      status.textContent=kind==='lines'?'Tower points, sectors, and sector lines added to the map.':'Tower points and sectors added to the map.';
      if(!context.count)status.textContent=kind==='lines'?'Tower outputs are on the map. The sector-lines job returned no mappable features.':'The tower job returned no mappable features.';
      if(context.count)status.textContent+=context.zoomed?' Zoomed to results.':' Could not zoom automatically.';
    }catch(error){
      recordSessionAction('ArcGIS jobs',`${tool}: operation failed`);
      const prefix=kind==='lines'?'Tower results were added. Sector lines: ':'';
      if(error?.diagnostic){status.textContent=prefix+error.message;diagnostics.show(error,tool,context.unchanged()?retry=>finish(kind,retry,context,true):null);}
      else if(/^(Sign in to Portal|Enter an appropriate|Another ArcGIS job)/.test(error?.message||'')){status.textContent=prefix+error.message;}
      else{status.textContent=prefix+'Could not apply the results to the workspace.';diagnostics.show(error,tool);}
    }finally{progress.finish(tool,status.textContent);busy=false;run.loading=false;run.disabled=false;wkid.disabled=false;refresh.disabled=false;diagnostics.busy(false);}
  }
  document.addEventListener('click',invalidator,true);
  m.onTeardown(()=>{settings.remove();pane.remove();document.removeEventListener('click',invalidator,true);});
  m.setController({outputWkid,locationReady,requiresLocation:true});
}
