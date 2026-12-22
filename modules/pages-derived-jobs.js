import { recordSessionAction } from './session-log.js';
import { jobErrorPanel } from './job-diagnostics.js';
import { beginGpProgress, gpOperationActive, showJobOutput, timingAdvanceStatus } from './gp-progress.js';
import { jobs, optionalOutputDiagnostic, makeCallParameters, makeDerivedParameters, callSectorLineInputs } from './gp-workflow.js';

export function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const add=(parent,tag,message)=>{const el=document.createElement(tag);el.textContent=message;parent.append(el);return el;};
  const controls={};
  const specs=[
    ['calls','Run call matching','Choose a call spreadsheet and review the parameters in step 2. Run the tower job for the same case before matching calls.'],
    ['lines',null,'Runs automatically for sectors returned by call matching.'],
    ['tracks',null,'Runs automatically if call matching returns points.'],
    ['time',null,'Runs automatically if call matching returns points.']
  ];
  for(const [kind,label,prerequisite] of specs){
    const available=enterprise?.available(kind);
    if(kind==='lines'&&!available)continue;
    if(kind!=='calls'&&!available&&!enterprise?.available('calls'))continue;
    const section=document.getElementById(`workflow-${kind}`);
    const host=kind==='calls'?section?.querySelector('#call-review'):kind==='lines'?document.getElementById('workflow-layers'):section?.firstElementChild;
    if(!host)throw Error(`Workflow section is unavailable for ${kind}.`);
    const box=add(host,'div','');box.className='enterprise-job';box.dataset.job=kind;
    if(kind==='lines')add(box,'h4','Call sector lines');
    if(kind==='time')host.querySelector('calcite-button')?.before(box);
    const action=available?label:'Validate call inputs';
    if(label&&available)add(box,'p','Run call matching checks the current inputs and sends valid call records, tower sites and sectors to the configured ArcGIS Enterprise service. Configured follow-up tools run on eligible matches.').className='tower-step-help';
    const button=label?add(box,'calcite-button',action):null;
    if(button){button.scale='s';button.width='full';button.appearance='outline';}
    const initial=available?prerequisite:kind==='calls'?'Call matching is not configured for this deployment. You can still validate and review the spreadsheet locally.':'This tool is not configured.';
    const status=add(box,'small',initial);status.setAttribute('role','status');status.tabIndex=-1;
    const diagnostics=jobErrorPanel(box);
    controls[kind]={box,button,status,diagnostics,available,initial};
    if(!button)continue;
    button.onclick=async()=>{
      if(button.loading||!box.isConnected)return;
      if(gpOperationActive()){status.textContent='Another ArcGIS job is already running.';return;}
      diagnostics.clear();
      let validation;
      try{validation=workspace.validateCallInputs(`select ${action} again`);}
      catch{
        status.textContent='Could not prepare the call records. Check the spreadsheet and step 2 mappings, then try again. No job was submitted.';
        status.focus();return;
      }
      const {error,notice}=validation;
      if(error){status.textContent=error;status.focus();return;}
      if(!available){status.textContent=`${notice} Ready for local review. Nothing was submitted.`;return;}
      const before=workspace.jobSnapshot(), {sets}=before;
      if(before.demo||!before.towersReady||!sets.sites?.features?.length||!sets.sector?.features?.length){
        status.textContent='Run the tower job for the same case before matching calls, then select Run call matching again.';return;
      }
      let params;
      try{params=makeCallParameters(before.rows,sets,before.callOptions);}
      catch(error){status.textContent=`Warning: ${error.message}`;return;}
      const followOns=['lines','tracks','time'].filter(k=>controls[k]?.available);
      const context={revision:before.revision};
      await finish(kind,(update,unchanged)=>enterprise.runJob(kind,params,update,unchanged),context,'run',followOns);
    };
  }

  const current=context=>workspace.jobSnapshot().revision===context.revision;
  async function finish(kind,operation,context,mode,followOns=[]){
    const owner=controls[kind];
    if(!owner.box.isConnected||!current(context)){
      owner.diagnostics.clear();owner.status.textContent='Case inputs changed. Results will not be applied.';return;
    }
    const progress=beginGpProgress();
    if(!progress){owner.status.textContent='Another ArcGIS job is already running.';return;}
    const participating=[kind,...followOns].map(k=>controls[k]);
    for(const c of participating){
      if(c.button){c.button.loading=true;c.button.disabled=true;}
      c.diagnostics.busy(true);
      c.diagnostics.clear();
      if(c!==owner)c.status.textContent='Waiting for call matching…';
    }
    let final;
    try{
      const success=await stage(kind,operation,context,mode,followOns,progress);
      recordSessionAction('ArcGIS jobs',`${jobs[kind].name}: ${success?'results applied':'results unavailable or incomplete'}`);
      final=owner.status.textContent;
      if(kind==='calls'&&mode!=='optional'&&success&&current(context))window.__app['pages-analysis-rail']?.show2D();
      if(!followOns.length)return;
      if(!success||!current(context)){
        for(const k of followOns)controls[k].status.textContent='Skipped: no current call matching results.';
        return;
      }
      const incomplete=[], skipped=[];
      for(const k of followOns){
        if(!current(context)||!owner.box.isConnected){
          controls[k].status.textContent='Skipped: case inputs changed.';incomplete.push(k);continue;
        }
        const {sets}=workspace.jobSnapshot();
        if(k==='lines'?!callSectorLineInputs(sets).length:!sets.calls?.features?.length){
          controls[k].status.textContent=k==='lines'?'Skipped: no matched sectors with tower points.':'Skipped: no matched call points.';skipped.push(k);continue;
        }
        const ok=await stage(k,(update,unchanged)=>enterprise.runJob(k,makeDerivedParameters(k,sets),update,()=>owner.box.isConnected&&unchanged()),context,'run',[],progress);
        recordSessionAction('ArcGIS jobs',`${jobs[k].name}: ${ok?'results applied':'results unavailable or incomplete'}`);
        if(!ok)incomplete.push(k);
      }
      final+=incomplete.length?' Some follow-up outputs are unavailable. Open Map for details.':skipped.length===followOns.length?'':' Configured follow-up outputs are ready.';
      if(skipped.length)final+=' Some follow-up tools were skipped because they had no eligible inputs. See Map for details.';
    }finally{
      owner.status.textContent=final??owner.status.textContent;
      progress.finish(jobs[kind].name,owner.status.textContent);
      for(const c of participating){
        if(c.button){c.button.loading=false;c.button.disabled=false;}
        c.diagnostics.busy(false);
      }
    }
  }

  async function stage(kind,operation,context,mode,followOns,progress){
    const {box,status,diagnostics}=controls[kind],tool=jobs[kind].name;
    const unchanged=()=>box.isConnected&&current(context);
    const update=message=>{status.textContent=message;progress.update(tool,message);};
    update(mode==='run'?'Starting job…':'Retrying result retrieval…');
    try{
      const results=await operation(update,unchanged);
      if(!unchanged()){status.textContent='Case inputs changed during the job. Results were not applied.';return false;}
      let count,zoomed,sceneCount,sceneFailed,sceneReady;
      if(mode==='optional')workspace.applyOptionalCallOutputs(results);
      else{
        const rendering=showJobOutput(workspace,kind,results,update,[kind],{openTimeScene:false});
        context.revision=workspace.jobSnapshot().revision;
        ({count,zoomed,sceneCount,sceneFailed,sceneReady}=await rendering);
      }
      if(!unchanged()){status.textContent='The case inputs changed while displaying results.';return false;}
      const n=results.out_feature_class?.features.length??results.out_site_feature_class?.features.length??0;
      const warning=results[optionalOutputDiagnostic];
      status.textContent=mode==='optional'?(warning?'Call matching results are still available.':'Optional outputs retrieved. Any returned features are on the map.'):
        !count?'The job returned no mappable features.':
        kind==='time'?(sceneReady?`${count} time points ready. In Map, select 3D by time to view.`:sceneFailed?`${n} time points are available in 2D. In Map, select 3D by time to retry without rerunning the job.`:sceneCount?`${sceneCount} time points displayed in the 3D scene.`:'No time points are visible in the 3D scene.'):
        kind==='calls'?`${n} matched call points. Check Records for unmatched calls in the current time range.`:`${n} output features added to the map.`;
      if(count&&kind!=='time')status.textContent+=zoomed?' Zoomed to results.':' Could not zoom automatically.';
      if(kind==='calls'&&mode!=='optional')status.textContent+=' Tower sites and Tower sectors are hidden. Open Map to show them again.';
      if(kind==='calls'){
        const timingStatus=timingAdvanceStatus(results,workspace);
        if(timingStatus)status.textContent+=` ${timingStatus}`;
      }
      if(warning){
        status.textContent+=` ${warning.message}`;
        diagnostics.show(warning,tool,retry=>finish(kind,retry,context,'optional'));
      }
      return kind==='calls'||!!count&&!sceneFailed&&(kind!=='time'||sceneReady||!!sceneCount);
    }catch(error){
      if(error?.diagnostic){status.textContent=error.message;diagnostics.show(error,tool,unchanged()?retry=>finish(kind,retry,context,mode==='optional'?'optional':'retrieve',followOns):null);}
      else if(/^(Another ArcGIS job|Wait for the current ArcGIS job|Sign in to ArcGIS Enterprise|Case inputs changed before (submission|result retrieval)|This tool is|No matched call|Matched call points)/.test(error?.message||''))status.textContent=error.message;
      else{status.textContent='Could not apply the results to the workspace.';diagnostics.show(error,tool);}
      return false;
    }
  }
  m.onTeardown(()=>Object.values(controls).forEach(c=>c.box.remove()));
  m.setController({callSourceChanged(){
    const call=controls.calls;
    if(call.button.loading)return; // In-flight jobs still report their guarded outcome.
    call.diagnostics.clear();
    call.status.textContent=call.initial;
  }});
}
