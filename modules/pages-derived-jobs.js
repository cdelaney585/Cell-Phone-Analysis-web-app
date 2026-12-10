import { jobErrorPanel } from './job-diagnostics.js';
import { markMissing } from './missing-parameters.js';
import { beginGpProgress, showJobOutput } from './gp-progress.js';
import { jobs, optionalOutputDiagnostic, makeCallParameters, makeDerivedParameters } from './gp-workflow.js';

export function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const add=(parent,tag,message)=>{const el=document.createElement(tag);el.textContent=message;parent.append(el);return el;};
  const controls={};
  const specs=[
    ['lines','Run sector lines','Run the tower job first.'],
    ['calls','Run call matching','Validate the call CSV and run the corresponding tower job first.'],
    ['tracks',null,'Runs automatically after call matching.'],
    ['time',null,'Runs automatically after call matching.']
  ];
  for(const [kind,label,prerequisite] of specs){
    const available=enterprise?.available(kind);
    if(!available&&(label||!enterprise?.available('calls')))continue;
    const host=document.getElementById(`workflow-${kind}`)?.firstElementChild;
    if(!host)throw Error(`Workflow section is unavailable for ${kind}.`);
    const box=add(host,'div','');box.className='enterprise-job';box.dataset.job=kind;
    const options=kind==='calls'?host.querySelector('[data-call-options]'):null;
    if(options)options.after(box);
    if(kind==='time')host.querySelector('calcite-button')?.before(box);
    let parameters,field,validate;
    if(kind==='lines'){
      parameters=add(box,'details','');parameters.className='tower-options';add(parameters,'summary','Parameters');
      const input=add(parameters,'div','');input.className='derived-input-status';
      field=add(add(input,'label','Tower points'),'input','');field.readOnly=true;
      validate=add(box,'calcite-button','Validate inputs');validate.scale='s';validate.appearance='outline';
    }
    const button=label?add(box,'calcite-button',label):null;
    if(button){button.scale='s';button.width='full';button.appearance='outline';}
    const initial=available?prerequisite:'This tool is not configured for this deployment.';
    const status=add(box,'small',initial);status.setAttribute('role','status');
    const diagnostics=jobErrorPanel(box);
    controls[kind]={box,button,status,diagnostics,initial,available};
    const refreshInput=snapshot=>{
      const features=snapshot.sets.sites?.features;
      field.value=!snapshot.demo&&features?.length?`${features.length.toLocaleString()} features available`:'';
      markMissing(field);
    };
    function checkLines(snapshot){
      refreshInput(snapshot);
      parameters.open=!field.value;
      if(!field.value)throw Error(prerequisite);
      return makeDerivedParameters('lines',snapshot.sets);
    }
    if(validate){
      parameters.addEventListener('toggle',()=>{if(parameters.open)refreshInput(workspace.jobSnapshot());});
      validate.onclick=()=>{
        try{checkLines(workspace.jobSnapshot());status.textContent='Inputs validated. You can run the tool.';}
        catch(error){status.textContent=`Warning: ${error.message}`;}
      };
    }
    if(!button)continue;
    button.onclick=async()=>{
      if(button.loading)return;
      const before=workspace.jobSnapshot(), {sets}=before;
      if(options?.querySelector('[data-missing-parameter]')){
        options.open=true;
        status.textContent='Fill in the required call matching parameters outlined in red, then validate the CSV.';return;
      }
      if(kind==='calls'&&(before.demo||!sets.sites?.features?.length||!sets.sector?.features?.length||!before.rows?.length)){
        status.textContent=`Warning: ${prerequisite}`;return;
      }
      let params;
      try{params=kind==='lines'?checkLines(before):makeCallParameters(before.rows,sets,before.callOptions);}
      catch(error){status.textContent=`Warning: ${error.message}`;return;}
      const followOns=kind==='calls'?['tracks','time'].filter(k=>controls[k]?.available):[];
      const followNote=followOns.length?` Matched call points will then be sent to ${followOns.map(k=>jobs[k].name).join(' and ')} automatically.`:'';
      if(!confirm(`${label} sends the selected input records to the configured ArcGIS Enterprise service.${followNote} Continue?`))return;
      await finish(kind,update=>enterprise.runJob(kind,params,update),{revision:before.revision},'run',followOns);
    };
  }

  const current=context=>workspace.jobSnapshot().revision===context.revision;
  async function finish(kind,operation,context,mode,followOns=[]){
    const owner=controls[kind];
    if(!owner.box.isConnected||!current(context)){
      owner.diagnostics.clear();owner.status.textContent='The case inputs changed. The old results will not be applied.';return;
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
      final=owner.status.textContent;
      if(!followOns.length)return;
      if(!success||!current(context)){
        for(const k of followOns)controls[k].status.textContent='Not run because current call matching results are unavailable.';
        return;
      }
      if(!workspace.jobSnapshot().sets.calls?.features?.length){
        for(const k of followOns)controls[k].status.textContent='Skipped: no matched call points.';
        final+=' Follow-up tools skipped: no matched call points.';return;
      }
      const incomplete=[];
      for(const k of followOns){
        if(!current(context)||!owner.box.isConnected){
          controls[k].status.textContent='Not run because the case inputs changed.';incomplete.push(k);continue;
        }
        const ok=await stage(k,update=>enterprise.runJob(k,makeDerivedParameters(k,workspace.jobSnapshot().sets),update),context,'run',[],progress);
        if(!ok)incomplete.push(k);
      }
      final+=incomplete.length?' Some automatic outputs are unavailable. See Track segments or 3D by time for details.':' Automatic track and time outputs are ready where configured.';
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
      const results=await operation(update);
      if(!unchanged()){status.textContent='The job completed, but the case inputs changed. Results were not applied.';return false;}
      let count,zoomed,sceneCount,sceneFailed;
      if(mode==='optional')workspace.applyOptionalCallOutputs(results);
      else{
        const rendering=showJobOutput(workspace,kind,results,update);
        context.revision=workspace.jobSnapshot().revision;
        ({count,zoomed,sceneCount,sceneFailed}=await rendering);
      }
      if(!unchanged()){status.textContent='The case inputs changed while displaying results.';return false;}
      const n=results.out_feature_class?.features.length??results.out_site_feature_class?.features.length??0;
      const warning=results[optionalOutputDiagnostic];
      status.textContent=mode==='optional'?(warning?'Call matching results are still available.':'Optional call outputs retrieved. Any returned features were added to the map.'):
        !count?'Job finished. No mappable features were returned.':
        kind==='time'?(sceneFailed?`${n} time points are available in 2D. Choose Open 3D time view to retry displaying them without rerunning the job.`:sceneCount?`${sceneCount} time points displayed in the 3D scene.`:'No time points are visible in the 3D scene.'):
        kind==='calls'?`${n} matched call points. Review any unmatched CSV records in the summary. Output layers added to the map.`:`${n} output features added to the map.`;
      if(count&&kind!=='time')status.textContent+=zoomed?' Zoomed to the output extent.':' Could not zoom to the output extent. Use Zoom to results to try again.';
      if(kind==='calls'&&results.out_timing_advance_bands){
        const bands=workspace.jobGeometryCount('bands');
        status.textContent+=bands?` ${bands.toLocaleString()} timing advance ${bands===1?'band':'bands'} added to the map.`:' ArcGIS returned no mappable timing advance bands.';
      }
      if(warning){
        status.textContent+=` ${warning.message}`;
        diagnostics.show(warning,tool,retry=>finish(kind,retry,context,'optional'));
      }
      return kind==='calls'||!!count&&!sceneFailed&&(kind!=='time'||!!sceneCount);
    }catch(error){
      if(error?.diagnostic){status.textContent=error.message;diagnostics.show(error,tool,unchanged()?retry=>finish(kind,retry,context,mode==='optional'?'optional':'retrieve',followOns):null);}
      else if(/^(Another ArcGIS job|Sign in to Portal|This tool is|No matched call|Matched call points)/.test(error?.message||''))status.textContent=error.message;
      else{status.textContent='Could not apply the results to the workspace.';diagnostics.show(error,tool);}
      return false;
    }
  }
  m.onTeardown(()=>Object.values(controls).forEach(c=>c.box.remove()));
  m.setController({});
}
