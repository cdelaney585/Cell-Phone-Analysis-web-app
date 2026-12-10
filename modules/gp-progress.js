export async function showJobOutput(workspace,kind,results,update,fitKinds=[kind],{openTimeScene=true}={}){
  update('Adding results to the map…');
  workspace.applyJobResult(kind,results);
  const count=workspace.jobGeometryCount(kind);
  if(!count)return {count,zoomed:false};
  if(kind==='time'){
    if(!openTimeScene)return {count,sceneReady:true};
    try{return {count,sceneCount:await workspace.openScene(update)};}
    catch{return {count,sceneFailed:true};}
  }
  update('Zooming to results…');
  return {count,zoomed:await workspace.zoomToJobResults(...fitKinds)};
}

// One UI operation at a time, including automatic follow-on jobs and retries.
let active;
export function beginGpProgress(){
  if(active)return null;
  const badge=document.querySelector('#gp-progress');
  const text=badge.querySelector('span');
  const token={};active=token;
  return {
    update(tool,message){if(active!==token)return;badge.dataset.running='true';text.textContent=`${tool}: ${message}`;},
    finish(tool,message){if(active!==token)return;delete badge.dataset.running;text.textContent=`${tool}: ${message}`;active=null;}
  };
}
