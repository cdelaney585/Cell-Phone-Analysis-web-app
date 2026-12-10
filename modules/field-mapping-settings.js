import { parameterHelp, mappingMeaning } from './parameter-help.js';
import { builtinProfile, loadMappings, mappingFields, mappingProfiles, profilePreparation, saveMappings } from './field-mappings.js';

export function mountMappingSettings(parent){
  const add=(tag,text,host)=>{const el=document.createElement(tag);if(text)el.textContent=text;host.append(el);return el;};
  const labeled=(label,tag,host)=>{
    const el=add(tag,'',add('label',label,host));el.setAttribute('aria-label',label);return el;
  };
  const button=(label,host)=>{const el=add('button',label,host);el.type='button';return el;};
  const icon=(name,host)=>{const el=add('calcite-icon','',host);el.setAttribute('icon',name);el.setAttribute('scale','s');el.setAttribute('aria-hidden','true');return el;};
  const launch=button('',parent);
  launch.className='mapping-launch';
  icon('table',launch);
  const launchText=add('span','',launch);
  add('strong','CSV field mappings',launchText);
  add('small','Manage mapping profiles',launchText);
  icon('chevron-right',launch);
  launch.setAttribute('aria-haspopup','dialog');
  launch.setAttribute('aria-controls','csv-mapping-dialog');
  const root=add('dialog','',document.body);
  root.id='csv-mapping-dialog';root.className='mapping-dialog';
  root.setAttribute('aria-labelledby','csv-mapping-heading');
  const frame=add('div','',root);frame.className='mapping-dialog-frame';
  const header=add('header','',frame);
  const titleBlock=add('div','',header);
  add('span','IMPORT SETTINGS',titleBlock).className='mapping-eyebrow';
  const heading=add('h2','CSV field mappings',titleBlock);heading.id='csv-mapping-heading';
  add('p','Match CSV headers to app fields.',titleBlock);
  const close=button('Close',header);close.autofocus=true;
  launch.onclick=()=>root.showModal();
  close.onclick=()=>root.close();
  root.onclose=()=>launch.focus();
  const body=add('div','',frame);body.className='mapping-fields mapping-dialog-body';
  let state=loadMappings();
  const profileBar=add('section','',body);profileBar.className='mapping-profile-bar';
  const picker=labeled('Profile to edit','select',profileBar);parameterHelp(picker,'The saved set of CSV header matches you want to view or edit.');
  const actions=add('div','',profileBar);actions.className='mapping-actions';
  const create=button('New profile',actions), copy=button('Duplicate profile',actions);
  const defaultsPanel=add('details','',body);defaultsPanel.className='mapping-defaults';
  add('summary','Default profiles for new uploads',defaultsPanel);
  const selectors=add('div','',defaultsPanel);selectors.className='mapping-selectors';
  const preferred={sites:labeled('Tower CSV profile','select',selectors),calls:labeled('Call CSV profile','select',selectors)};parameterHelp(preferred.sites,'The profile applied to newly uploaded tower CSVs. Auto-detect matches known header names.');parameterHelp(preferred.calls,'The profile applied to newly uploaded call CSVs. Auto-detect matches known header names.');
  add('p','Defaults apply when you load a CSV, not to files already loaded.',defaultsPanel);
  const editor=add('div','',body);editor.className='mapping-fields';
  let activeKind='sites';
  const footer=add('footer','',frame);footer.className='mapping-dialog-footer';
  const buttons=add('div','',footer);buttons.className='mapping-actions';
  const status=add('p','',footer);status.setAttribute('role','status');
  let draft,dirty=false;
  const report=message=>{status.textContent=message;};
  function persist(message){report(saveMappings(state)?message:`${message} Browser storage is unavailable. Changes last until you reload.`);}
  function refreshLists(){
    const profiles=mappingProfiles(state);
    for(const [kind,select] of Object.entries(preferred)){
      select.replaceChildren(new Option('Auto-detect from headers',''),...profiles.map(p=>new Option(p.name,p.id)));
      select.value=state.preferred[kind]||'';
    }
    picker.replaceChildren(...profiles.map(p=>new Option(p.name,p.id)));
    picker.value=draft?.id||profiles[0].id;
  }
  function render(){
    const snapshot=mappingProfiles(state).find(p=>p.id===draft.id);
    editor.replaceChildren();
    buttons.replaceChildren();
    const name=labeled('Profile name','input',editor);name.value=draft.name;name.maxLength=80;parameterHelp(name,'The display name used to identify this set of CSV field mappings.');
    if(Object.hasOwn(profilePreparation,draft.id))add('p',profilePreparation[draft.id],editor).className='mapping-help';
    const controls={}, sections={}, switches={};
    const modes=add('div','',editor);modes.className='mapping-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label','Tool field mappings');
    add('p','Enter one header per line, in priority order. Leave a field blank to skip it.',editor).className='mapping-help';
    const selectKind=kind=>{
      activeKind=kind;
      for(const key of Object.keys(sections)){
        sections[key].hidden=key!==kind;
        switches[key].setAttribute('aria-pressed',String(key===kind));
      }
    };
    for(const [kind,title] of [['sites','Load towers'],['calls','Call matching']]){
      const group=sections[kind]=add('div','',editor);group.className='mapping-table-wrap';group.id=`mapping-table-${kind}`;
      const mode=switches[kind]=button(title,modes);mode.setAttribute('aria-controls',group.id);mode.onclick=()=>selectKind(kind);
      const table=add('table','',group);table.className='mapping-table';table.setAttribute('aria-label',`${title} field mappings`);
      const headings=add('tr','',table.createTHead());
      for(const caption of ['App field','Accepted CSV headers (in priority order)'])add('th',caption,headings).scope='col';
      const fields=table.createTBody();
      controls[kind]={};
      for(const [key,[label]] of Object.entries(mappingFields[kind])){
        const row=fields.insertRow();
        const cell=add('th','',row);cell.scope='row';
        const fieldLabel=add('label',label,cell);
        const el=add('textarea','',row.insertCell());el.id=`mapping-${kind}-${key}`;fieldLabel.htmlFor=el.id;parameterHelp(el,`${mappingMeaning(key)} Enter accepted CSV headers in priority order, one per line.`);
        el.value=(draft.maps[kind]?.[key]||[]).join('\n');el.rows=2;el.maxLength=2000;controls[kind][key]=el;
      }
    }
    selectKind(activeKind);
    const save=button('Save profile',buttons), cancel=button('Discard changes',buttons);
    save.className='mapping-primary';
    const defaults=builtinProfile(draft.id);
    const remove=snapshot?button(defaults?'Reset to starter defaults':'Delete profile',buttons):null;
    editor.oninput=()=>{dirty=true;};
    save.onclick=()=>{
      const title=name.value.trim();if(!title){report('Enter a profile name.');name.focus();return;}
      if(mappingProfiles(state).some(p=>p.id!==draft.id&&p.name.toLowerCase()===title.toLowerCase())){report('A profile with that name already exists.');name.focus();return;}
      const maps=Object.fromEntries(Object.entries(controls).map(([kind,fields])=>[kind,Object.fromEntries(Object.entries(fields).map(([key,el])=>[key,[...new Set(el.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))]]))]));
      const saved={id:draft.id||`custom-${crypto.randomUUID()}`,name:title,maps};
      state={...state,profiles:[...state.profiles.filter(p=>p.id!==saved.id),saved]};
      open(saved);persist('Profile saved.');
    };
    cancel.onclick=()=>{open(snapshot||mappingProfiles(state)[0]);report('Unsaved changes discarded.');};
    if(remove)remove.onclick=()=>{
      if(!confirm(defaults?'Restore this profile to its built-in defaults?':'Delete this profile?'))return;
      const pref=Object.fromEntries(Object.entries(state.preferred).map(([kind,id])=>[kind,!defaults&&id===draft.id?'':id]));
      state={preferred:pref,profiles:state.profiles.filter(p=>p.id!==draft.id)};
      open(defaults||mappingProfiles(state)[0]);persist(defaults?'Starter defaults restored.':'Profile deleted.');
    };
  }
  function open(profile){draft=profile;dirty=false;refreshLists();if(!draft.id)picker.selectedIndex=-1;render();}
  const canSwitch=()=>!dirty||confirm('Discard unsaved mapping changes?');
  picker.onchange=()=>{
    if(!canSwitch()){picker.value=draft.id||'';return;}
    open(mappingProfiles(state).find(p=>p.id===picker.value));report('');
  };
  create.onclick=()=>{if(canSwitch()){open({name:'',maps:{sites:{},calls:{}}});editor.querySelector('input').focus();report('');}};
  copy.onclick=()=>{if(canSwitch()){const original=draft;open({name:`${original.name} copy`,maps:original.maps});editor.querySelector('input').focus();report('');}};
  for(const [kind,select] of Object.entries(preferred))select.onchange=()=>{
    state={...state,preferred:{...state.preferred,[kind]:select.value}};
    persist('Default CSV profile updated.');
  };
  open(mappingProfiles(state)[0]);
  return ()=>{root.onclose=null;root.remove();launch.remove();};
}
