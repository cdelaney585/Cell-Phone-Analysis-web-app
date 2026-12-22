import { parameterHelp } from './parameter-help.js';
import { displayTimeChange, displayTimeLabel, refreshSystemTimeZone, setTimeZonePreference, supportedTimeZones, timeZonePreference } from './display-time.js';

import { mountMappingSettings } from './field-mapping-settings.js';
import { mountSessionLog } from './session-log.js';

function mountCaseSetup(workspace,enterprise) {
  const sites=document.getElementById('workflow-sites');
  const calls=document.getElementById('workflow-calls');
  const template=document.getElementById('case-setup-template');
  const setup=template.content.firstElementChild.cloneNode(true);
  sites.before(setup);
  // Move the existing forms once; navigation never remounts them or runs a job.
  setup.querySelector('[data-step=sites]').append(sites);
  setup.querySelector('[data-step=calls]').append(calls);

  const readiness=setup.querySelector('#case-setup-readiness');
  const callsAvailable=enterprise?.available('calls');
  const sitesAvailable=enterprise?.available('sites');
  function updateReadiness() {
    const {demo,towersReady,sets}=workspace.jobSnapshot();
    let message;
    if(!callsAvailable)message='Local review: use Validate call inputs. No tower job or sign-in is needed.';
    else if(!demo&&towersReady&&sets.sites?.features?.length&&sets.sector?.features?.length){
      message='Tower inventory ready. Use the current inventory to match calls; there is no need to reload it.';
    }else if(!sitesAvailable)message='No current tower inventory. The tower job is not configured on this deployment.';
    else if(demo)message='The fictional example is for review only. Run the tower job for this case before matching your call records.';
    else if(!towersReady&&(sets.sites||sets.sector))message='Tower inputs have changed. Run the tower job again before matching calls.';
    else if(towersReady)message='The tower job did not return both sites and sectors. Check Load towers before trying again.';
    else message='No current tower inventory. You can prepare the call inputs now. Before matching, run the tower job. If it failed, check the status in Load towers.';
    if(readiness.textContent!==message)readiness.textContent=message;
  }
  const unsubscribe=workspace.subscribeAnalysis(updateReadiness);
  updateReadiness();
  for(const jump of setup.querySelectorAll('[data-jump]'))jump.onclick=()=>{
    const heading=setup.querySelector(`[data-step=${jump.dataset.jump}] h2`);
    heading.focus({preventScroll:true});
    heading.scrollIntoView({block:'start',inline:'nearest'});
  };
  return ()=>{unsubscribe();setup.replaceWith(sites,calls);};
}

export function install(id,{enterprise}={}) {
  const module=window.__prowork.module(id);
  const workspace=document.querySelector('#workspace');
  const rail=document.querySelector('#analysis-rail');
  const workflowRail=document.querySelector('#workflow-rail');
  const workflowPane=document.querySelector('#panel-left');
  const workflowPanel=workflowPane.querySelector('calcite-panel');
  const reviewController=window.__app['cdr-workspace'];
  const unmountCaseSetup=mountCaseSetup(reviewController,enterprise);
  const workflows=[...workflowRail.querySelectorAll('button[data-workflow]')].map(button=>({
    button, key:button.dataset.workflow, section:document.getElementById(button.getAttribute('aria-controls'))
  }));
  for(const key of ['tracks','time']){
    const section=document.getElementById(`workflow-${key}`);
    if(enterprise?.available(key)||section.querySelector('.enterprise-job'))continue;
    section.hidden=true;
  }
  function showWorkflow(key,reveal=false){
    for(const {button,section,key:kind} of workflows){
      const active=kind===key;
      button.setAttribute('aria-expanded',String(active));
      section.hidden=!active;
      if(section.localName==='calcite-block')section.open=active;
      if(active)workflowPanel.heading=section.dataset.heading??button.textContent.trim();
    }
    workflowPane.scrollTop=0;
    if(reveal&&matchMedia('(max-width: 650px)').matches)workflowPane.scrollIntoView({block:'nearest'});
  }
  for(const {button,key} of workflows)button.onclick=()=>showWorkflow(key,true);
  showWorkflow('setup');
  workflowRail.hidden=false;
  const review=document.querySelector('#panel-right');
  const heading=document.querySelector('#review-heading');
  const footer=document.querySelector('#panel-footer');
  const tools=Object.fromEntries([...rail.querySelectorAll('button[data-panel]')].map(button=>[button.dataset.panel,button]));
  const compact=matchMedia('(max-width: 1020px)');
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
  parameterHelp(select,'The time zone for the timeline and map pop-ups. The app also uses it to interpret CSV timestamps that lack an offset when you validate the file.');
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
  settings.append(appearance,label,select,help,active);
  const unmountMappingSettings=mountMappingSettings(settings);
  module.onTeardown(unmountMappingSettings);
  module.onTeardown(mountSessionLog(settings));
  const syncSettings=()=>{
    select.value=timeZonePreference();
    active.textContent=`Displaying times in ${displayTimeLabel()}.`;
  };
  select.onchange=()=>setTimeZonePreference(select.value);
  window.addEventListener(displayTimeChange,syncSettings);
  window.addEventListener('focus',refreshSystemTimeZone);
  syncSettings();
  const analyses=window.__app['review-analyses'];
  const titles={records:'Call records',charts:'Charts',settings:'Settings','sector-usage':'Sector usage',links:'Communication links','device-comparison':'Device comparison'};
  let selected='charts';
  function showReview(kind, reveal=false) {
    selected=kind;
    workspace.classList.toggle('review-closed',!kind);
    review.hidden=!kind;
    for(const key of Object.keys(titles)) tools[key].setAttribute('aria-expanded',String(kind===key));
    settings.hidden=kind!=='settings';
    const standard=kind==='charts'||kind==='records';
    reviewBody.hidden=!standard;
    if(kind)heading.textContent=titles[kind];
    analyses.show(kind);
    if(standard)reviewController.setReviewMode(kind);
    else reviewController.review();
    if(!kind)return;
    review.scrollTop=0;
    if(reveal&&compact.matches)review.scrollIntoView({block:'nearest'});
  }
  function showTimeline(show, reveal=false) {
    footer.hidden=!show;
    workspace.classList.toggle('timeline-closed',!show);
    tools.timeline.setAttribute('aria-expanded',String(show));
    if(show&&reveal&&compact.matches)footer.scrollIntoView({block:'nearest'});
  }
  const analysisKeys=new Set(['sector-usage','links','device-comparison']);
  for(const key of Object.keys(titles))tools[key].onclick=()=>{
    const opening=selected!==key;
    showReview(opening?key:null,true);
    if(opening&&analysisKeys.has(key))heading.focus({preventScroll:true});
  };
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
    unmountCaseSetup();
    workflowPanel.heading='Case workflow';
  });
  module.setController({
    // Matching updates the 2D map, but completion should not hide the form,
    // its results/retry controls, or whatever workflow the analyst opened.
    show2D(){reviewController.closeScene();},
    async show3D(){
      if(reviewController.sceneVisible())return;
      if(footer.hidden)showTimeline(true);
      const pending=reviewController.openScene();
      if(reviewController.sceneVisible()&&matchMedia('(max-width: 650px)').matches){
        document.getElementById('analysis-scene')?.scrollIntoView({block:'nearest'});
      }
      await pending;
    }
  });
}
