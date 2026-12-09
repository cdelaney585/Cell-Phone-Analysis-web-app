import { displayTimeChange, displayTimeLabel, refreshSystemTimeZone, setTimeZonePreference, supportedTimeZones, timeZonePreference } from './display-time.js';

import { mountMappingSettings } from './field-mapping-settings.js';

export function install(id,{enterprise}={}) {
  const module=window.__prowork.module(id);
  const workspace=document.querySelector('#workspace');
  const rail=document.querySelector('#analysis-rail');
  const workflowRail=document.querySelector('#workflow-rail');
  const workflowPane=document.querySelector('#panel-left');
  const workflowPanel=workflowPane.querySelector('calcite-panel');
  const workflows=[...workflowRail.querySelectorAll('button[data-workflow]')].map(button=>({
    button, key:button.dataset.workflow, section:document.getElementById(button.getAttribute('aria-controls'))
  }));
  for(const {key,section} of workflows){
    if(!['lines','tracks','time'].includes(key)||enterprise?.available(key))continue;
    const info=document.createElement('p');
    info.className='workflow-availability';
    info.textContent=key==='time'?'Running the 3D by time tool requires a configured ArcGIS Enterprise service. The fictional example can still be explored in 3D.':'Running this tool requires a configured ArcGIS Enterprise service.';
    section.firstElementChild.append(info);
    module.onTeardown(()=>info.remove());
  }
  function showWorkflow(key,reveal=false){
    for(const {button,section,key:kind} of workflows){
      const active=kind===key;
      button.setAttribute('aria-expanded',String(active));
      section.hidden=!active;
      section.open=active;
      if(active)workflowPanel.heading=button.textContent.trim();
    }
    workflowPane.scrollTop=0;
    if(reveal&&matchMedia('(max-width: 650px)').matches)workflowPane.scrollIntoView({block:'nearest'});
  }
  for(const {button,key} of workflows)button.onclick=()=>showWorkflow(key,true);
  showWorkflow('sites');
  workflowRail.hidden=false;
  const review=document.querySelector('#panel-right');
  const heading=document.querySelector('#review-heading');
  const footer=document.querySelector('#panel-footer');
  const tools=Object.fromEntries([...rail.querySelectorAll('button[data-panel]')].map(button=>[button.dataset.panel,button]));
  const compact=matchMedia('(max-width: 1020px)');
  const reviewController=window.__app['cdr-workspace'];
  const reviewBody=review.querySelector('.panel-body');
  const settings=document.createElement('div');
  settings.className='panel-body display-settings';
  settings.hidden=true;
  review.append(settings);
  const label=document.createElement('label');
  label.textContent='Time zone';
  label.htmlFor='display-time-zone';
  const select=document.createElement('select');
  select.id='display-time-zone';
  select.setAttribute('aria-describedby','display-time-zone-help');
  select.add(new Option('System time (default)','system'));
  select.add(new Option('UTC','UTC'));
  for(const zone of supportedTimeZones())select.add(new Option(zone.replaceAll('_',' '),zone));
  const help=document.createElement('p');
  help.id='display-time-zone-help';
  help.textContent='Controls how times are displayed and how CSV timestamps without an offset are interpreted at validation. Revalidate the CSV to apply a different time zone to those inputs.';
  const active=document.createElement('p');
  active.setAttribute('role','status');
  const appearance=document.createElement('div');
  const restoreThemeControl=window.__app['cdr-control-fixes']?.moveThemeControl(appearance);
  settings.append(appearance,label,select,help,active);
  const unmountMappingSettings=mountMappingSettings(settings);
  module.onTeardown(unmountMappingSettings);
  const syncSettings=()=>{
    select.value=timeZonePreference();
    active.textContent=`Displaying times in ${displayTimeLabel()}.`;
  };
  select.onchange=()=>setTimeZonePreference(select.value);
  window.addEventListener(displayTimeChange,syncSettings);
  window.addEventListener('focus',refreshSystemTimeZone);
  syncSettings();
  let selected='charts';
  function showReview(kind, reveal=false) {
    selected=kind;
    workspace.classList.toggle('review-closed',!kind);
    review.hidden=!kind;
    for(const key of ['charts','records','settings']) tools[key].setAttribute('aria-expanded',String(kind===key));
    settings.hidden=kind!=='settings';
    reviewBody.hidden=kind==='settings';
    if(!kind||kind==='settings')reviewController.review();
    if(!kind)return;
    heading.textContent={records:'Call records',charts:'Charts',settings:'Settings'}[kind];
    if(kind!=='settings')reviewController.setReviewMode(kind);
    review.scrollTop=0;
    if(reveal&&compact.matches)review.scrollIntoView({block:'nearest'});
  }
  function showTimeline(show, reveal=false) {
    footer.hidden=!show;
    workspace.classList.toggle('timeline-closed',!show);
    tools.timeline.setAttribute('aria-expanded',String(show));
    if(show&&reveal&&compact.matches)footer.scrollIntoView({block:'nearest'});
  }
  for(const key of ['charts','records','settings'])tools[key].onclick=()=>showReview(selected===key?null:key,true);
  tools.timeline.onclick=()=>showTimeline(footer.hidden,true);
  const escape=event=>{
    if(event.key!=='Escape'||event.defaultPrevented)return;
    if(review.contains(event.target)&&selected){tools[selected].focus();showReview(null);}
    else if(footer.contains(event.target)&&!footer.hidden){tools.timeline.focus();showTimeline(false);}
  };
  workspace.addEventListener('keydown',escape);
  showReview(compact.matches?null:'charts');
  showTimeline(true);
  module.onTeardown(()=>{
    workspace.removeEventListener('keydown',escape);
    window.removeEventListener(displayTimeChange,syncSettings);
    window.removeEventListener('focus',refreshSystemTimeZone);
    restoreThemeControl?.();
    settings.remove();
    reviewBody.hidden=false;
    for(const button of Object.values(tools))button.onclick=null;
    for(const {button,section} of workflows){button.onclick=null;section.hidden=false;}
    workflowPanel.heading='Case workflow';
  });
  module.setController({});
}
