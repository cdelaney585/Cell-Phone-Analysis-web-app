import { builtinProfile, loadMappings, mappingFields, mappingProfiles, saveMappings } from './field-mappings.js';

export function mountMappingSettings(parent){
  const add=(tag,text,host)=>{const el=document.createElement(tag);if(text)el.textContent=text;host.append(el);return el;};
  const labeled=(label,tag,host)=>{
    const el=add(tag,'',add('label',label,host));el.setAttribute('aria-label',label);return el;
  };
  const root=add('details','',parent);root.className='tower-options field-mapping-settings';
  add('summary','CSV field mappings',root);
  const body=add('div','',root);body.className='mapping-fields';
  add('p','Profiles map CSV headers, not values or units. Starter profiles are examples, not verified carrier schemas. Confirm them against the export you receive. Settings apply to the next CSV you load.',body);
  let state=loadMappings();
  const preferred={sites:labeled('Tower CSV profile','select',body),calls:labeled('Call CSV profile','select',body)};
  const picker=labeled('Profile to edit','select',body);
  const actions=add('div','',body);actions.className='mapping-actions';
  const button=(label,host)=>{const el=add('button',label,host);el.type='button';return el;};
  const create=button('New profile',actions), copy=button('Duplicate profile',actions);
  const editor=add('div','',body);editor.className='mapping-fields';
  const status=add('p','',body);status.setAttribute('role','status');
  let draft,dirty=false;
  const report=message=>{status.textContent=message;};
  function persist(message){report(saveMappings(state)?message:`${message} Browser storage is unavailable; changes last only until reload.`);}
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
    const name=labeled('Profile name','input',editor);name.value=draft.name;name.maxLength=80;
    add('p','Enter one possible CSV header per line, in priority order. Leave a mapping blank to disable it.',editor);
    const controls={};
    for(const [kind,title] of [['sites','Load towers'],['calls','Call matching']]){
      const group=add('details','',editor);group.className='tower-options';
      add('summary',title,group);
      const fields=add('div','',group);fields.className='mapping-fields';
      controls[kind]={};
      for(const [key,[label]] of Object.entries(mappingFields[kind])){
        const el=labeled(label,'textarea',fields);el.value=(draft.maps[kind]?.[key]||[]).join('\n');el.rows=2;el.maxLength=2000;controls[kind][key]=el;
      }
    }
    const buttons=add('div','',editor);buttons.className='mapping-actions';
    const save=button('Save profile',buttons), cancel=button('Discard changes',buttons);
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
      if(!confirm(defaults?'Restore the built-in mappings for this profile?':'Delete this mapping profile?'))return;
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
    persist('CSV profile preference saved.');
  };
  open(mappingProfiles(state)[0]);
}
