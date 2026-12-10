import { jobErrorPanel } from './job-diagnostics.js';
import { markMissing } from './missing-parameters.js';
import { beginGpProgress, showJobOutput } from './gp-progress.js';
import { jobs, optionalOutputDiagnostic } from './gp-workflow.js';
import { makeCallParameters, makeDerivedParameters } from './gp-workflow.js';

export function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const add=(parent,tag,message)=>{const el=document.createElement(tag);el.textContent=message;parent.append(el);return el};
  const controls=[];
  if(!enterprise){m.setController({});return;}
  const specs=[
    ['lines','Run sector lines','Run the tower job first.'],
    ['calls','Run call matching','Validate the call CSV and run the corresponding tower job first.'],
    ['tracks','Run track segments','Run call matching first.'],
    ['time','Run 3D by time','Run call matching first.']
  ];
  for(const [kind,label,prerequisite] of specs){
    if(!enterprise.available(kind))continue;
    const block=document.getElementById(`workflow-${kind}`);
    if(!block?.firstElementChild)throw Error(`Workflow section is unavailable for ${label}.`);
    const box=add(block.firstElementChild,'div','');
    box.className='enterprise-job';
    box.dataset.job=kind;
    const host=block.firstElementChild;
    if(kind==='calls')host.querySelector('[data-call-options]').after(box);
    if(kind==='time')host.querySelector('calcite-button').before(box);
    // These tools take outputs from earlier jobs, not manually entered layer names.
    const parameters=kind==='calls'?null:add(box,'details','');
    if(parameters){parameters.className='tower-options';add(parameters,'summary','Parameters');}
    const input=parameters?add(parameters,'div',''):null;
    if(input)input.className='derived-input-status';
    const validate=input?add(box,'calcite-button','Validate inputs'):null;
    if(validate){validate.scale='s';validate.appearance='outline';}
    const button=add(box,'calcite-button',label);
    button.scale='s';button.width='full';button.appearance='outline';
    const status=add(box,'small',prerequisite);status.setAttribute('role','status');
    const diagnostics=jobErrorPanel(box);
    controls.push(box);
    let checkInput;
    if(validate){
      const inputLabel=kind==='lines'?'Tower points':'Matched call points';
      const label=add(input,'label',inputLabel);
      const field=add(label,'input','');
      field.readOnly=true;
      const refreshInput=({demo,sets})=>{
        const features=sets[kind==='lines'?'sites':'calls']?.features;
        field.value=!demo&&features?.length?`${features.length.toLocaleString()} features available`:'';
        markMissing(field);
      };
      parameters.addEventListener('toggle',()=>{if(parameters.open)refreshInput(workspace.jobSnapshot());});
      checkInput=snapshot=>{
        refreshInput(snapshot);
        const {sets}=snapshot;
        try{
          if(!field.value)throw Error(prerequisite);
          const params=makeDerivedParameters(kind,sets);
          parameters.open=false;
          return params;
        }catch(error){parameters.open=true;throw error;}
      };
      validate.onclick=()=>{
        try{checkInput(workspace.jobSnapshot());status.textContent='Inputs validated. You can run the tool.';}
        catch(error){status.textContent=`Warning: ${error.message}`;}
      };
    }
    button.onclick=async()=>{
      if(button.loading)return;
      const before=workspace.jobSnapshot();
      const {sets}=before;
      if(kind==='calls'){
        const options=host.querySelector('[data-call-options]');
        if(options?.querySelector('[data-missing-parameter]')){
          options.open=true;
          status.textContent='Fill in the required call matching parameters outlined in red, then validate the CSV.';
          return;
        }
      }
      if(kind==='calls'&&(before.demo||!sets.sites?.features?.length||!sets.sector?.features?.length||!before.rows?.length)){
        status.textContent=`Warning: ${prerequisite}`;return;
      }
      let params;
      try {params=checkInput?checkInput(before):makeCallParameters(before.rows,sets,before.callOptions);}
      catch(error){status.textContent=`Warning: ${error.message}`;return;}
      if(!confirm(`${label} sends the selected input records to the configured ArcGIS Enterprise service. Continue?`))return;
      diagnostics.clear();
      await finish(statusUpdate=>enterprise.runJob(kind,params,statusUpdate),before);
    };
    async function finish(operation,before,retrying=false,optionalRetry=false){
      if(button.loading)return;
      const unchanged=()=>box.isConnected&&workspace.jobSnapshot().revision===before.revision;
      if(!unchanged()){diagnostics.clear();status.textContent='The case inputs changed. The old results will not be applied.';return;}
      const progress=beginGpProgress();if(!progress){status.textContent='Another ArcGIS job is already running.';return;}
      const tool=jobs[kind].name;
      const update=message=>{status.textContent=message;progress.update(tool,message);};
      button.loading=true;button.disabled=true;diagnostics.busy(true);
      update(retrying?'Retrying result retrieval…':'Starting job…');
      try {
        const results=await operation(update);
        if(!unchanged()){
          diagnostics.clear();
          status.textContent='The job completed, but the case inputs changed. Results were not applied.';return;
        }
        let count,zoomed,revision,sceneCount,sceneFailed;
        if(optionalRetry){
          workspace.applyOptionalCallOutputs(results);
          revision=workspace.jobSnapshot().revision;
        }else{
          const rendering=showJobOutput(workspace,kind,results,update);
          revision=workspace.jobSnapshot().revision;
          ({count,zoomed,sceneCount,sceneFailed}=await rendering);
        }
        diagnostics.clear();
        if(revision!==workspace.jobSnapshot().revision){status.textContent='The case inputs changed while displaying results.';return;}
        const n=results.out_feature_class?.features.length??results.out_site_feature_class?.features.length??0;
        status.textContent=!count?'Job finished. No mappable features were returned.':kind==='time'?(sceneFailed?`${n} time points are available in 2D. The 3D scene could not display them. Choose Open 3D time view to retry without rerunning the job.`:sceneCount?`${sceneCount} time points displayed in the 3D scene.`:'No time points are visible in the 3D scene.'):kind==='calls'?`${n} matched call points. Review any unmatched CSV records in the summary. Output layers added to the map.`:`${n} output features added to the map.`;
        if(count&&kind!=='time')status.textContent+=zoomed?' Zoomed to the output extent.':' Could not zoom to the output extent. Use Zoom to results to try again.';
        const optionalWarning=results[optionalOutputDiagnostic];
        if(optionalRetry)status.textContent=optionalWarning?'Call matching results are still available.':'Optional call outputs retrieved. Any returned features were added to the map.';
        if(kind==='calls'&&results.out_timing_advance_bands){
          const bands=workspace.jobGeometryCount('bands');
          status.textContent+=bands?` ${bands.toLocaleString()} timing advance ${bands===1?'band':'bands'} added to the map.`:' ArcGIS returned no mappable timing advance bands.';
        }
        if(optionalWarning){
          status.textContent+=` ${optionalWarning.message}`;
          diagnostics.show(optionalWarning,jobs[kind].name,retry=>finish(retry,{revision},true,true));
        }
      } catch(error) {
        if(error?.diagnostic){status.textContent=error.message;diagnostics.show(error,jobs[kind].name,unchanged()?retry=>finish(retry,before,true):null);}
        else if(/^(Another ArcGIS job|Sign in to Portal|This tool is)/.test(error?.message||'')){status.textContent=error.message;}
        else {status.textContent='Could not apply the results to the workspace.';diagnostics.show(error,jobs[kind].name);}
      } finally {progress.finish(tool,status.textContent);button.loading=false;button.disabled=false;diagnostics.busy(false);}
    }
  }
  m.onTeardown(()=>controls.forEach(box=>box.remove()));
  m.setController({});
}
