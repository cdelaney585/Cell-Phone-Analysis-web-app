import { parameterHelp } from './parameter-help.js';
import { beginGpProgress } from './gp-progress.js';
import { recordSessionAction } from './session-log.js';
import { prepareSession, publishSession, sessionName, sessionOutputs } from './session-publishing.js';

export function install(id,{enterprise}){
  const mod=window.__prowork.module(id);
  const workspace=window.__app['cdr-workspace'];
  const make=(tag,parent,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
  const open=make('calcite-button',document.querySelector('#portal-sign-in').parentElement,'Save session');
  open.id='save-session';open.appearance='outline';
  document.getElementById('clear-session')?.before(open);
  const dialog=make('calcite-dialog',document.body);
  dialog.id='save-session-dialog';dialog.heading='Save session to Portal';dialog.width='m';dialog.modal=true;
  const form=make('form',dialog);
  const label=make('label',form,'Session name');label.htmlFor='save-session-name';
  const input=make('input',form);input.id=label.htmlFor;input.type='text';input.required=true;input.maxLength=60;input.autocomplete='off';
  input.setAttribute('aria-describedby','save-session-help');
  parameterHelp(input,'The name of the new Portal folder and the suffix used to identify the private layers published for this session.');
  const help=make('p',form,'Start with a letter or number. Use only letters, numbers, spaces, hyphens or underscores. Outputs are published as private layers in a new My Content folder. Existing items are not overwritten.');help.id='save-session-help';
  make('p',form,'Only single-source workflow outputs are listed here. Multi-input workspace results, source records and lineage are not published or saved.');
  const preview=make('ul',form);preview.setAttribute('aria-label','Session outputs');
  const status=make('p',form);status.setAttribute('role','status');
  const results=make('ul',form);results.setAttribute('aria-label','Published items');
  const save=make('calcite-button',dialog,'Publish private layers');save.slot='footer-end';
  const close=make('calcite-button',dialog,'Cancel');close.slot='footer-end';close.appearance='outline';
  let busy=false, dead=false, attempted=false;
  const ready=()=>Boolean(enterprise?.isSignedIn());
  const sync=()=>{
    open.disabled=!ready();
    open.title=ready()?'Publish session outputs to My Content':enterprise?'Sign in to Portal to save session outputs':'No Portal is configured';
    if(!busy)save.disabled=!ready()||attempted;
  };
  function review(){
    let name='SessionName';try{name=sessionName(input.value);}catch{/* Show placeholder until valid. */}
    const {sets,demo}=workspace.jobSnapshot();
    preview.replaceChildren();
    for(const [key,prefix] of sessionOutputs){
      const n=!demo&&sets[key]?.features?.length;
      make('li',preview,`${prefix}_${name} — ${n?`${n.toLocaleString()} feature${n===1?'':'s'}`:'skipped (missing or empty)'}`);
    }
  }
  open.addEventListener('click',()=>{
    if(busy||!ready())return;
    attempted=false;input.value='';results.replaceChildren();status.textContent='';close.textContent='Cancel';
    const {sets,demo}=workspace.jobSnapshot();
    if(demo)status.textContent='You cannot publish the fictional example. Run the Enterprise tools to create outputs to save.';
    else if(!sessionOutputs.some(([key])=>sets[key]?.features?.length))status.textContent='Run the analysis tools to create outputs to save.';
    review();sync();dialog.open=true;
  });
  input.addEventListener('input',review);
  dialog.addEventListener('calciteDialogOpen',()=>input.focus());
  close.addEventListener('click',()=>{if(!busy)dialog.open=false;});
  save.addEventListener('click',()=>form.requestSubmit());
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||attempted||!ready())return;
    const snapshot=workspace.jobSnapshot();
    if(snapshot.demo){status.textContent='You cannot publish the fictional example.';return;}
    const progress=beginGpProgress();
    if(!progress){status.textContent='Wait for the ArcGIS job and any follow-up tools to finish before saving.';return;}
    busy=true;save.loading=true;save.disabled=close.disabled=input.disabled=true;
    dialog.escapeDisabled=true;dialog.closeDisabled=true;
    const report=text=>{if(!dead){status.textContent=text;progress.update('Save session',text);}};
    let final='', outcome='Not completed';
    try{
      let plan;
      try{plan=prepareSession(snapshot.sets,input.value);}catch(error){final=error.message;return;}
      report('Checking Portal sign-in and publishing permissions…');
      const [Portal,request]=await $arcgis.import(['@arcgis/core/portal/Portal.js','@arcgis/core/request.js']);
      const portal=new Portal({url:enterprise.portalUrl,authMode:'immediate'});
      await portal.load();
      const {username,privileges}=portal.user??{};
      if(!username){final='Sign in to Portal before saving the session.';return;}
      if(Array.isArray(privileges)&&privileges.length&&!['portal:user:createItem','portal:publisher:publishFeatures'].every(p=>privileges.includes(p))){
        final='Your Portal account needs permission to create content and publish hosted feature layers.';return;
      }
      const sharingRest=`${enterprise.portalUrl}/sharing/rest`;
      const call=async(url,query,write=false)=>{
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
      if(dead||workspace.jobSnapshot().revision!==snapshot.revision){final='The session changed before publishing. Review the outputs and try again.';return;}
      const result=await publishSession({sharingRest,username,orgId:portal.id,call},plan,report);
      attempted=Boolean(result.folderId||result.failure?.stage==='create folder');
      for(const layer of result.completed){
        const link=make('a',make('li',results),`${layer.title} (${layer.count.toLocaleString()} features)`);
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
      }else {outcome='Completed';final=`Saved ${result.completed.length} hosted feature layer${result.completed.length===1?'':'s'} in My Content → ${plan.name}.${skipped}`;}
    }catch{final='Could not verify the signed-in Portal account. Check connectivity and sign-in.';}
    finally{
      recordSessionAction('Save session',outcome);
      if(!dead){status.textContent=final;dialog.escapeDisabled=false;dialog.closeDisabled=false;save.loading=false;close.disabled=input.disabled=false;close.textContent=attempted?'Close':'Cancel';}
      busy=false;progress.finish('Save session',final);if(!dead)sync();
    }
  });
  const warnUnload=event=>{if(busy){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',warnUnload);
  window.addEventListener('cdr-portal-session-change',sync);sync();
  mod.onTeardown(()=>{dead=true;window.removeEventListener('beforeunload',warnUnload);window.removeEventListener('cdr-portal-session-change',sync);dialog.remove();open.remove();});
}
