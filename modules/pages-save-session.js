import { beginGpProgress, gpOperationActive, gpOperationChange } from './gp-progress.js';
import { recordSessionAction } from './session-log.js';
import { prepareSession, publishSession, sessionName, sessionOutputs } from './session-publishing.js';

export function install(id,{enterprise,authConfigured=Boolean(enterprise)}={}){
  const mod=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const make=(tag,parent,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
  const rail=document.querySelector('[data-workflow=publish]');
  const open=document.getElementById('publish-layers');
  const availability=document.getElementById('publish-availability');
  const dialog=make('calcite-dialog',document.body);
  dialog.id='publish-dialog';dialog.heading='Publish layers to Portal';dialog.width='m';dialog.modal=true;
  open.setAttribute('aria-controls',dialog.id);
  const form=make('form',dialog);
  const label=make('label',form,'New Portal folder name');label.htmlFor='publish-folder-name';
  const input=make('input',form);input.id=label.htmlFor;input.type='text';input.required=true;input.maxLength=60;input.autocomplete='off';
  input.setAttribute('aria-describedby','publish-folder-help');
  const help=make('p',form,'Start with a letter or number. Use only letters, numbers, spaces, hyphens or underscores. The name is also used as a suffix on the new items. Existing items are not overwritten.');help.id='publish-folder-help';
  make('p',form,'Only the listed non-empty analysis outputs are published, in full, regardless of the timeline filter or map layer visibility. Each item is a private hosted feature layer in the new My Content folder.');
  make('p',form,'The output layers can contain case attributes. Source spreadsheets, source-row lineage, Portal reference layers, map annotations, settings, and provider-estimated locations are not published. This does not save a restorable workspace.');
  const preview=make('ul',form);preview.setAttribute('aria-label','Analysis outputs');
  const dialogAvailability=make('p',form);dialogAvailability.setAttribute('role','status');
  const status=make('p',form);status.setAttribute('role','status');status.tabIndex=-1;
  const results=make('ul',form);results.setAttribute('aria-label','Published items');
  const close=make('calcite-button',dialog,'Cancel');close.slot='footer-end';close.appearance='outline';
  const save=make('calcite-button',dialog,'Publish private layers');save.slot='footer-end';
  let busy=false, dead=false, attempted=false, previewSignature;
  const heading='Publish layers to Portal';
  const unavailable=({sets,demo})=>{
    if(busy)return 'Publishing is in progress.';
    if(!enterprise)return authConfigured?'The configured Portal is unavailable on this deployment.':'No Portal is configured on this deployment.';
    if(!enterprise.isSignedIn())return 'Sign in to Portal to publish layers.';
    if(gpOperationActive())return 'Wait for the ArcGIS job and any follow-up tools to finish before publishing.';
    if(demo)return 'The fictional example cannot be published.';
    if(!sessionOutputs.some(([key])=>sets[key]?.features?.length))return 'No eligible analysis outputs. Run the analysis tools to generate layers.';
    return '';
  };
  const setText=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
  const sync=()=>{
    if(dead)return;
    const snapshot=workspace.jobSnapshot(), reason=unavailable(snapshot);
    open.disabled=Boolean(reason);
    setText(availability,reason);
    save.disabled=Boolean(reason)||attempted;
    setText(dialogAvailability,busy||attempted?'':reason);
    if(dialog.open&&!busy&&!attempted)review(snapshot);
  };
  function review({sets,demo}=workspace.jobSnapshot()){
    let name='FolderName';try{name=sessionName(input.value);}catch{/* Show placeholder until valid. */}
    const counts=sessionOutputs.map(([key])=>demo?0:sets[key]?.features?.length||0);
    const signature=JSON.stringify([name,counts]);
    if(signature===previewSignature)return;
    previewSignature=signature;
    preview.replaceChildren();
    for(const [index,[,prefix]] of sessionOutputs.entries()){
      const n=counts[index];
      make('li',preview,`${prefix}_${name} — ${n?`${n.toLocaleString()} feature${n===1?'':'s'}`:'skipped (missing or empty)'}`);
    }
  }
  const openReview=()=>{
    if(dead||dialog.open||unavailable(workspace.jobSnapshot()))return;
    attempted=false;input.value='';results.replaceChildren();status.textContent='';close.textContent='Cancel';
    review();sync();dialog.open=true;
  };
  open.addEventListener('click',openReview);
  input.addEventListener('input',()=>review());
  dialog.addEventListener('calciteDialogOpen',()=>input.focus());
  dialog.addEventListener('calciteDialogClose',()=>{
    if(!dead){
      if(open.disabled)rail.focus();
      else open.setFocus();
    }
  });
  close.addEventListener('click',()=>{if(!busy)dialog.open=false;});
  // Enter in the name field must not confirm a Portal write. The final button
  // supports keyboard activation independently of implicit form submission.
  form.addEventListener('submit',event=>event.preventDefault());
  save.addEventListener('click',async()=>{
    if(dead||!dialog.open||attempted)return;
    const snapshot=workspace.jobSnapshot();
    if(unavailable(snapshot)){sync();return;}
    if(!form.reportValidity())return;
    let plan;
    try{plan=prepareSession(snapshot.sets,input.value);}catch(error){status.textContent=error.message;return;}
    const progress=beginGpProgress();
    if(!progress){sync();return;}
    busy=true;save.loading=true;close.disabled=input.disabled=true;
    dialog.escapeDisabled=true;dialog.closeDisabled=true;
    sync();status.focus();
    const report=text=>{if(!dead){status.textContent=text;progress.update(heading,text);}};
    const changed=()=>{
      const latest=workspace.jobSnapshot();
      return latest.demo||latest.revision!==snapshot.revision||sessionOutputs.some(([key])=>latest.sets[key]!==snapshot.sets[key]);
    };
    const blocked=()=>dead||changed()?'The case changed before publishing. Review the outputs and try again.':
      !enterprise.isSignedIn()?'Sign in to Portal before publishing layers.':'';
    let final='', outcome='Not completed', writeStarted=false, stopped='';
    try{
      report('Checking Portal sign-in and publishing permissions…');
      const [Portal,request]=await $arcgis.import(['@arcgis/core/portal/Portal.js','@arcgis/core/request.js']);
      const portal=new Portal({url:enterprise.portalUrl,authMode:'immediate'});
      await portal.load();
      const {username,privileges}=portal.user??{};
      if(!username){final='Sign in to Portal before publishing layers.';return;}
      if(Array.isArray(privileges)&&privileges.length&&!['portal:user:createItem','portal:publisher:publishFeatures'].every(p=>privileges.includes(p))){
        final='Your Portal account needs permission to create content and publish hosted feature layers.';return;
      }
      const sharingRest=`${enterprise.portalUrl}/sharing/rest`;
      const call=async(url,query,write=false)=>{
        if(write&&!writeStarted){
          stopped=blocked();
          if(stopped)throw Error(stopped);
          writeStarted=true;
        }
        let response;
        try{response=await request(url,{query:{...query,f:'json'},method:write?'post':'auto',authMode:'auto',responseType:'json',timeout:120000});}
        catch(error){
          const code=error?.details?.httpStatus??error?.details?.raw?.code;
          if([401,498,499].includes(code))throw Error('Portal sign-in is no longer valid.');
          if(code===403)throw Error('Portal denied this operation. Check publishing permissions.');
          throw Error('The ArcGIS request could not be confirmed. Check Portal connectivity and CORS.');
        }
        if(!response.data||response.data.error)throw Error('ArcGIS rejected the request. Check Portal permissions and hosting server configuration.');
        return response.data;
      };
      final=blocked();if(final)return;
      const result=await publishSession({sharingRest,username,orgId:portal.id,call},plan,report);
      if(stopped){final=stopped;return;}
      attempted=Boolean(result.folderId||result.failure?.stage==='create folder');
      for(const layer of result.completed){
        const link=make('a',make('li',results),`${layer.title} (${layer.count.toLocaleString()} feature${layer.count===1?'':'s'})`);
        link.href=`${enterprise.portalUrl}/home/item.html?id=${layer.itemId}`;link.target='_blank';link.rel='noopener noreferrer';
      }
      const skipped=plan.skipped.length?` ${plan.skipped.length} missing or empty output${plan.skipped.length===1?' was':'s were'} skipped.`:'';
      if(result.failure){
        outcome=result.completed.length?'Partially completed':'No layers verified';
        const {current,stage,message}=result.failure;
        if(current?.itemId){
          const link=make('a',make('li',results),`${current.title} (incomplete; inspect in Portal)`);
          link.href=`${enterprise.portalUrl}/home/item.html?id=${current.itemId}`;link.target='_blank';link.rel='noopener noreferrer';
        }
        final=`${result.completed.length} of ${plan.layers.length} layers verified. Stopped at ${stage}${current?` for ${current.title}`:''}: ${message}${attempted?' Check My Content before retrying. Portal may have kept items from this attempt.':''}${skipped}`;
      }else {outcome='Completed';final=`Published ${result.completed.length} private hosted feature layer${result.completed.length===1?'':'s'} in My Content → ${plan.name}.${skipped}`;}
    }catch{final='Could not verify the signed-in Portal account. Check connectivity and sign-in.';}
    finally{
      recordSessionAction('Publish',outcome);
      if(!dead){status.textContent=final;dialog.escapeDisabled=false;dialog.closeDisabled=false;save.loading=false;close.disabled=input.disabled=false;close.textContent=attempted?'Close':'Cancel';}
      busy=false;progress.finish(heading,final);
    }
  });
  const warnUnload=event=>{if(busy){event.preventDefault();event.returnValue='';}};
  const unsubscribe=workspace.subscribeAnalysis(sync);
  window.addEventListener('beforeunload',warnUnload);
  window.addEventListener('cdr-portal-session-change',sync);
  window.addEventListener(gpOperationChange,sync);
  sync();rail.hidden=false;
  mod.onTeardown(()=>{
    dead=true;unsubscribe();rail.hidden=true;open.removeEventListener('click',openReview);
    window.removeEventListener('beforeunload',warnUnload);
    window.removeEventListener('cdr-portal-session-change',sync);
    window.removeEventListener(gpOperationChange,sync);
    dialog.remove();
  });
}
