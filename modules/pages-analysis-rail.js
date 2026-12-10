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
    if(!['tracks','time'].includes(key)||enterprise?.available(key))continue;
    const info=document.createElement('p');
    info.className='workflow-availability';
    info.textContent=key==='time'?'Generating 3D time points requires a configured ArcGIS Enterprise service. You can still view the fictional example in 3D.':'Generating 2D tracks requires a configured ArcGIS Enterprise service.';
    section.firstElementChild.append(info);
    module.onTeardown(()=>info.remove());
  }
  function showWorkflow(key,reveal=false){
    for(const {button,section,key:kind} of workflows){
      const active=kind===key;
      button.setAttribute('aria-expanded',String(active));
      section.hidden=!active;
      if(section.localName==='calcite-block')section.open=active;
      if(active)workflowPanel.heading=button.textContent.trim();
    }
    workflowPane.scrollTop=0;
    if(reveal&&matchMedia('(max-width: 650px)').matches)workflowPane.scrollIntoView({block:'nearest'});
  }
  for(const {button,key} of workflows){
    if(key==='time')button.setAttribute('aria-pressed','false');
    button.onclick=async()=>{
      showWorkflow(key,true);
      if(key==='tracks')reviewController.closeScene();
      if(key!=='time')return;
      if(button.getAttribute('aria-pressed')!=='true'&&footer.hidden)showTimeline(true);
      const pending=reviewController.toggleScene();
      if(button.getAttribute('aria-pressed')==='true'&&matchMedia('(max-width: 650px)').matches){
        document.getElementById('analysis-scene')?.scrollIntoView({block:'nearest'});
      }
      try{await pending;}catch(error){reviewController.announce(error.message||String(error),true);}
    };
  }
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
  help.textContent='Sets the display time zone. CSV timestamps without an offset use this zone when validated. Revalidate the CSV to reinterpret those timestamps.';
  const active=document.createElement('p');
  active.setAttribute('role','status');
  const appearance=document.createElement('div');
  const restoreThemeControl=window.__app['cdr-control-fixes']?.moveThemeControl(appearance);
  const quickActions=workflowPane.querySelector('[data-case-quick-actions]');
  const quickHome=quickActions?.parentElement;
  const quickNext=quickActions?.nextSibling;
  settings.append(appearance,label,select,help,active);
  if(quickActions)settings.append(quickActions);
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
    if(quickHome)quickHome.insertBefore(quickActions,quickNext);
    settings.remove();
    reviewBody.hidden=false;
    for(const button of Object.values(tools))button.onclick=null;
    for(const {button,section} of workflows){button.onclick=null;section.hidden=false;}
    workflowPanel.heading='Case workflow';
  });
  module.setController({show2D(){reviewController.closeScene();showWorkflow('tracks');}});
}
