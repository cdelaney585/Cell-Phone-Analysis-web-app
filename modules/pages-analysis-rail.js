import { displayTimeChange, displayTimeLabel, refreshSystemTimeZone, setTimeZonePreference, supportedTimeZones, timeZonePreference } from './display-time.js';

import { mountMappingSettings } from './field-mapping-settings.js';

export function install(id) {
  const module=window.__prowork.module(id);
  const workspace=document.querySelector('#workspace');
  const rail=document.querySelector('#analysis-rail');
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
  help.textContent='Changes how times are displayed throughout the app. Source timestamps and job inputs are unchanged.';
  const active=document.createElement('p');
  active.setAttribute('role','status');
  const appearance=document.createElement('div');
  const restoreThemeControl=window.__app['cdr-control-fixes']?.moveThemeControl(appearance);
  settings.append(appearance,label,select,help,active);
  mountMappingSettings(settings);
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
  });
  module.setController({});
}
