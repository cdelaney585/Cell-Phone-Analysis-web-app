import { jobErrorPanel } from './job-diagnostics.js';
import { beginGpProgress } from './gp-progress.js';
import { jobs } from './gp-workflow.js';
import { makeCallParameters, makeDerivedParameters } from './gp-workflow.js';

export function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const blocks=[...document.querySelectorAll('#panel-left .panel-body > div > calcite-block')];
  const add=(parent,tag,message)=>{const el=document.createElement(tag);el.textContent=message;parent.append(el);return el};
  const controls=[];
  if(!enterprise){m.setController({});return;}
  const specs=[
    ['calls','Run call matching',1,'Validate the call CSV and run the corresponding tower job first.'],
    ['tracks','Run track segments',2,'Run call matching first.'],
    ['time','Run 3D by time',2,'Run call matching first.']
  ];
  for(const [kind,label,index,prerequisite] of specs){
    if(!enterprise.available(kind))continue;
    const block=blocks[index];
    if(!block?.firstElementChild)throw Error(`Workflow section is unavailable for ${label}.`);
    const box=add(block.firstElementChild,'div','');
    box.className='enterprise-job';
    box.dataset.job=kind;
    const host=block.firstElementChild;
    const after=host.firstElementChild;
    if(index<2)(host.querySelector('[data-call-options]')||after).after(box);
    else if(kind==='tracks')host.prepend(box);
    else (host.querySelector('[data-job=tracks]')||host.firstElementChild).after(box);
    const button=add(box,'calcite-button',label);
    button.scale='s';button.width='full';button.appearance='outline';
    const status=add(box,'small',prerequisite);status.setAttribute('role','status');
    const diagnostics=jobErrorPanel(box);
    controls.push(box);
    button.onclick=async()=>{
      if(button.loading)return;
      const before=workspace.jobSnapshot();
      const {sets}=before;
      if(before.demo||(kind==='calls'&&(!sets.sites?.features?.length||!sets.sector?.features?.length||!before.rows?.length))||(['tracks','time'].includes(kind)&&!sets.calls?.features?.length)){
        status.textContent=prerequisite;return;
      }
      let params;
      try {params=kind==='calls'?makeCallParameters(before.rows,sets,before.callOptions):makeDerivedParameters(kind,sets);}
      catch(error){status.textContent=error.message;return;}
      if(!confirm(`${label} sends the selected input records to the configured ArcGIS Enterprise service. Continue?`))return;
      diagnostics.clear();
      await finish(statusUpdate=>enterprise.runJob(kind,params,statusUpdate),before);
    };
    async function finish(operation,before,retrying=false){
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
        update('Adding results and zooming to their extent…');
        workspace.applyJobResult(kind,results);
        const zoomed=await workspace.zoomToJobResults(kind);
        diagnostics.clear();
        const n=results.out_feature_class?.features.length??results.out_site_feature_class?.features.length??0;
        status.textContent=kind==='time'?`${n} time-enabled points added to the map. Choose Open 3D time view to see heights.`:kind==='calls'?`${n} matched call points. Review any unmatched CSV records in the summary.`:`${n} output features added to the map.`;
        if(!zoomed&&n)status.textContent+=' Could not zoom to the results.';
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
