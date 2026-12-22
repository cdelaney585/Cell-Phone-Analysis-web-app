import { parameterHelp, mappingMeaning } from './parameter-help.js';
import { printCaseReport } from './print-report.js';
import { recordSessionAction } from './session-log.js';
import { buildCallOptions, callOptionParameters, readOptionalCallValues } from './call-options.js';
import { displayTimeChange, displayTimeZone, formatDisplayTime, inferInputDateOrder, inputDateTimeHint, parseInputDateTime } from './display-time.js';
import { renderCallChart } from './cdr-charts.js';
import { detectMapping, mappingFields, waitForMappingControls } from './field-mappings.js';
import { markMissing, markMissingIds, missingParameterWarning } from './missing-parameters.js';
import { buildDestinationStyle, colorWithAlpha, destinationOf } from './call-destination-style.js';
import { sectorLabelEntries, sectorTextStyle } from './call-sector-labels.js';
import { sectorId, validateCallRows } from './gp-workflow.js';
import { mountTimelinePlayback } from './scene-timeline.js';
import { sourceSectorId } from './source-identifiers.js';
import { parseCombinedImportCsv, prepareTabularSource, reuseTowerTableForCalls } from './cdr-combined-tabular-source.js';
import { chooseXlsxWorksheet, isXlsxFile } from './tabular-input.js';
import { createCaseSetupStep } from './case-setup-step.js';

export async function install(id, config) {
const mod=window.__prowork.module(id), view=window.__esriView, map=window.__esriMap; const [GraphicsLayer,Graphic,geometry,reactive,labelPoint]=await $arcgis.import(['@arcgis/core/layers/GraphicsLayer.js','@arcgis/core/Graphic.js','@arcgis/core/geometry/support/jsonUtils.js','@arcgis/core/core/reactiveUtils.js','@arcgis/core/geometry/operators/labelPointOperator.js']);
const state={files:{},sets:{},rows:[],dataRows:[],dark:true,page:0,mode:'sector',span:[0,0]}; let callInput=null, callOptions=null, caseRevision=0; let scene, sceneMap, sceneLayers=[], dead=false;
const analysisListeners=new Set();
let validateCalls;
let sourceRevision=0, originalCalls, fixtureAssignments, currentInventory, matchedInventory;
const notifyAnalysis=()=>analysisListeners.forEach(listener=>listener());
const invalidateInventory=()=>{currentInventory=matchedInventory=undefined;caseRevision++;notifyAnalysis();};
// The named staging column is an explicit contract, unlike a generic Destination
// or Called Number mapping. It must contain the other party in both directions.
const linkColumns=()=>['sub','dest','direction'].map(key=>maps.calls?.[key]?.value || '');
function analysisSnapshot(){
  const rows=state.demo?state.dataRows:callInput;
  const [startMs,endMs]=windowInfo();
  const columns=state.demo?['Subscriber','Other Endpoint','Direction']:linkColumns();
  const currentLinkRows=(state.demo || columns.every((column,i)=>column===callOptions?.linkColumns?.[i])) ? rows : undefined;
  return {rows,caseKey:sourceRevision,fictional:!!state.demo,
    selectedWindow:Number.isSafeInteger(startMs)&&Number.isSafeInteger(endMs)&&startMs<=endMs?{startMs,endMs}:null,
    inventory:matchedInventory&&matchedInventory===currentInventory?matchedInventory:undefined,
    callSectors:matchedInventory&&matchedInventory===currentInventory?state.sets.callSectors:undefined,
    originals:originalCalls,headers:originalCalls?state.files.calls.table.h:undefined,
    worksheet:originalCalls?state.files.calls.table.worksheet:undefined,linkColumns:columns,linkRows:currentLinkRows,
    destinationIsOtherEndpoint:columns[1].toLowerCase()==='other endpoint',
    directionColumn:callOptions?.directionColumn,verifiedSectors:state.demo?fixtureAssignments:undefined};
}
const make=(tag,text,parent)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(parent)parent.append(e);return e};const text=(p,t)=>{const e=make('div',t,p);e.style.cssText='font-size:13px;line-height:1.48;overflow-wrap:anywhere';return e};const grid=(p)=>{const e=make('div',null,p);e.style.cssText='display:grid;gap:var(--app-space-tight,8px)';return e};const wrap=(region,label)=>grid(window.__prowork.showRegion(region,label));const left=wrap('left','Case workflow'),right=wrap('right','Review & patterns'),foot=wrap('footer','Timeline');
const button=(p,t,fn,appearance='outline')=>{const e=make('calcite-button',t,p);e.kind='brand';e.appearance=appearance;e.scale='s';e.addEventListener('click',async()=>{try{await fn()}catch(err){announce(err.message||String(err),true)}});return e};
const block=(p,title,description,open=false)=>{const b=make('calcite-block',null,p);b.heading=title;b.description=description;b.open=open;return [b,grid(b)]};
const message=document.getElementById('session-status');const announce=(t,err=false)=>{message.hidden=!t;message.toggleAttribute('data-error',err);message.textContent=t;if(t&&err)recordSessionAction('Workspace','Action could not be completed')};mod.onTeardown(()=>announce(''));
const p1=make('div',null,left),p2=make('div',null,left);
for(const steps of [p1,p2])steps.className='workflow-step-list';
const [b3,p3]=block(left,'Print','Print a 2D map and records report');
const mapControls=document.getElementById('workflow-layers');
const [bTracks]=block(mapControls,'2D track results','Lines show call order, not travel routes');
const [bTime]=block(mapControls,'3D time results','Height represents elapsed time, not elevation');
for(const [key,section] of Object.entries({sites:p1,calls:p2,tracks:bTracks,time:bTime,explore:b3}))section.id=`workflow-${key}`;
mod.onTeardown(()=>{bTracks.remove();bTime.remove();});
const busy=(el,fn)=>async()=>{el.loading=true;try{await fn()}finally{el.loading=false}};
function drop(parent,label,handler,description){
  const box=grid(parent);box.style.cssText+=';padding:var(--app-space,12px);border:1px dashed var(--calcite-color-border-2);border-radius:4px';
  const f=make('input',null,box);f.type='file';f.accept='.csv,.xlsx';f.hidden=true;
  const b=button(box,label,()=>f.click());parameterHelp(b,description);
  const hint='Drop a CSV or XLSX here or choose a file.';
  const status=text(box,hint);status.setAttribute('role','status');
  let pending;
  const abort=()=>{pending?.abort();pending=undefined;b.loading=false;f.value='';};
  mod.onTeardown(abort);
  const load=async files=>{
    if(!files.length)return;
    abort();
    if(files.length!==1){announce('Choose one spreadsheet at a time.',true);return;}
    const controller=pending=new AbortController();
    try{await handler(files[0],box,controller.signal);}
    catch(error){if(!controller.signal.aborted&&!dead)announce(error.message,true);}
    finally{if(pending===controller)abort();}
  };
  f.onchange=()=>load([...f.files]);box.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'};
  box.ondrop=e=>{e.preventDefault();load([...e.dataTransfer.files]);};
  return (value,keepDrop=false)=>{if(!keepDrop)abort();status.textContent=value||hint;};
}

const maps={}, sourceInputs={};
function mappedSector(record, fields){
  const get=key=>record[fields[key]?.value]||'';
  const site=get('site'),network=get('network');
  return {cell:sourceSectorId(get('id'),network,site,get('sector')),site:site?[network,site].filter(Boolean).join('|'):''};
}
function normalizeCalls(src, options){
  const f=maps.calls;
  // Direction is source metadata, not a verified endpoint role or a GP field.
  const directionIndex=options.directionColumn?src.h.indexOf(options.directionColumn):-1;
  return src.rows.map((record,i)=>{
    const row=src.rowNumbers[i], prefix=`${src.worksheet ? `Worksheet ${src.worksheet}` : 'CSV'} row ${row}:`;
    let sector;try{sector=mappedSector(record,f);}catch(error){throw Error(`${prefix} ${error.message}`);}
    if(!sector.cell)throw Error(`${prefix} choose a combined cell ID or both tower and sector columns.`);
    const sub=record[f.sub.value];
    if(!sub)throw Error(`${prefix} supply a subscriber.`);
    const ts=parseInputDateTime(record[f.time.value]||'',options.inputTimeZone,options.timestampOptions);
    if(!Number.isFinite(ts))throw Error(`${prefix} invalid or ambiguous start timestamp. ${inputDateTimeHint}`);
    return {...sector,row,ts,sub,dest:record[f.dest.value]||'',
      ...(directionIndex<0?{}:{directionRaw:record[options.directionColumn]?src.originals[i][directionIndex]:''}),
      extra:readOptionalCallValues(record,row,options)};
  });
}
const invalidateCalls=()=>{
  const hadSource=!!callInput||state.demo;
  if(state.demo){state.sets={};currentInventory=undefined;}
  callInput=callOptions=originalCalls=fixtureAssignments=matchedInventory=undefined;
  caseRevision++;
  if(!hadSource){notifyAnalysis();return;}
  sourceRevision++;state.demo=false;state.dataRows=[];
  for(const key of ['calls','callSectors','estimated','bands','lines','tracks','time'])delete state.sets[key];
  setTowerLayersVisible(true);
  rebuild();
};
function fileUI(upload,k,keys,label,review){
  const p=upload.body;
  let form, generation=0;
  const isCalls=k==='calls';
  const syncSteps=()=>{
    if(isCalls){
      review.setAvailable(!!validateCalls);
    }else{
      window.__app['pages-tower-job']?.sourceChanged(!!state.files.sites);
    }
  };
  let combinedToggle, reuseButton, reuseHint;
  const refreshReuse=()=>{
    const tower=state.files.sites, calls=state.files.calls;
    const eligible=!!tower?.combined;
    if(isCalls){
      reuseButton.disabled=!eligible||calls?.reusedFrom===tower;
      reuseHint.textContent=!eligible?'To reuse a spreadsheet here, enable combined reuse in Load towers.':
        `Available for both roles: ${tower.table.name}${tower.table.worksheet ? ` / ${tower.table.worksheet}` : ''} (${tower.table.rows.length.toLocaleString()} data rows).`;
    }else{
      combinedToggle.disabled=!tower;
      combinedToggle.checked=eligible;
    }
  };
  const reset=({keepDrop=false}={})=>{
    generation++;
    if(!isCalls&&state.files.calls?.reusedFrom)sourceInputs.calls.reset();
    delete state.files[k];delete maps[k];
    if(isCalls)validateCalls=undefined;
    syncSteps(); // Relock (and protect focus) before removing the old form.
    if(!isCalls){
      window.__app['cdr-tower-import-coverage']?.clearSource?.();
      if(!state.demo)invalidateInventory();
    }
    form?.remove();form=undefined;
    if(isCalls){invalidateCalls();window.__app['pages-derived-jobs']?.callSourceChanged();}
    showSource(undefined,keepDrop);
    refreshReuse();sourceInputs.calls?.refreshReuse();
  };
  const showSource=drop(p,label,async (file,box,signal)=>{
    let input;
    if(isXlsxFile(file)){
      const selected=await chooseXlsxWorksheet(box,file,{roleLabel:isCalls?'call records':'tower inventory',signal,returnFocus:upload.toggle});
      if(!selected)return; // Cancel leaves the current source and results intact.
      input={name:selected.fileName,headers:selected.h,rows:selected.originals,rowNumbers:selected.rowNumbers,worksheet:selected.worksheet};
    }else{
      if(!/\.csv$/i.test(file.name))throw Error('Choose a CSV or XLSX file.');
      if(file.size>8e6)throw Error('Use a CSV no larger than 8 MB.');
      const csv=await file.text();
      if(dead||signal.aborted)return;
      const {name,h,originals,rowNumbers}=parseCombinedImportCsv(csv,file.name);
      input={name,headers:h,rows:originals,rowNumbers};
    }
    if(dead||signal.aborted)return;
    return loadParsedInput(k,input,{keepDrop:true});
  }, isCalls ? 'Spreadsheet containing the call records to match against the tower sectors.' : 'Spreadsheet containing tower-sector identifiers, coordinates, and any available coverage values.');
  function sourceLabel(binding){
    const {table,reusedFrom,combined}=binding;
    return `${isCalls?'Call records':'Tower inventory'}: ${table.name}${table.worksheet ? ` / ${table.worksheet}` : ''} · ${table.rows.length.toLocaleString()} source ${table.rows.length===1?'row':'rows'}${reusedFrom?' · Reused from Load towers':combined?' · Combined reuse enabled':''}`;
  }
  if(isCalls){
    reuseButton=button(p,'Use tower spreadsheet for calls',()=>{
      const binding=reuseTowerTableForCalls(state.files.sites);
      if(state.files.calls?.reusedFrom===binding.reusedFrom)return;
      reset();return mount(binding);
    });
    reuseHint=text(p,'');reuseHint.className='tower-step-help';
  }else{
    const optIn=make('label','',p);
    combinedToggle=make('input',null,optIn);combinedToggle.type='checkbox';
    optIn.append(' Allow reuse of this spreadsheet for calls');
    text(p,'Enable only when every data row contains both a tower definition and a call record. The app does not split mixed row types. Identical tower definitions are collapsed; all call rows are kept.').className='tower-step-help';
    combinedToggle.onchange=()=>{
      const binding=state.files.sites;
      if(!binding)return;
      if(state.files.calls?.reusedFrom===binding)sourceInputs.calls.reset();
      binding.combined=combinedToggle.checked;
      invalidateInventory();
      window.__app['cdr-tower-import-coverage']?.invalidate();
      window.__app['pages-tower-job']?.inputsChanged();
      showSource(sourceLabel(binding));sourceInputs.calls?.refreshReuse();
    };
  }
  sourceInputs[k]={reset,refreshReuse,mount};
  refreshReuse();
  async function mount(binding){
    const mine=generation, src=binding.table;
    state.files[k]=binding;
    showSource(sourceLabel(binding),true);
    refreshReuse();sourceInputs.calls?.refreshReuse();
    recordSessionAction(isCalls?'Call matching':'Towers',`${binding.reusedFrom?'Tower spreadsheet reused':'Spreadsheet loaded'} (${src.rows.length} rows)`);
    form=grid(review.body.querySelector(isCalls?'[data-call-columns]':'[data-tower-columns]'));
    if(!isCalls)form.dataset.towerColumnForm='';
    maps[k]={};
    const detection=detectMapping(k,src.h);
    const mappingStatus=text(form,detection.message);mappingStatus.setAttribute('role','status');
    for(const key of keys){
      const l=make('calcite-label',mappingFields[k][key][0],form),sel=make('calcite-select',null,l);sel.scale='s';parameterHelp(sel,mappingMeaning(key));
      const found=detection.fields[key]||'';
      for(const h of ['',...src.h]){const o=make('calcite-option',h||'Not used',sel);o.value=h;o.selected=h===found;}
      if(key==='direction'){
        sel.dataset.callDirection='';
        sel.id='call-direction-column';
        l.setAttribute('for',sel.id);
        l.after(sel);
      }
      maps[k][key]=sel;
    }
    const current=form, selected=maps[k];
    const requiredHint=isCalls?make('p','Fill in the required parameters outlined in red.',form):null;
    if(requiredHint){requiredHint.className='call-parameters-required';requiredHint.hidden=true;requiredHint.setAttribute('role','status');mappingStatus.after(requiredHint);}
    const syncMissing=()=>{
      markMissingIds(selected.id,selected.site,selected.sector);
      for(const key of isCalls?['time','sub']:['x','y'])markMissing(selected[key]);
      if(requiredHint)requiredHint.hidden=!current.querySelector('[data-missing-parameter]');
    };
    const ready=waitForMappingControls(Object.values(selected)).then(()=>{
      if(!dead&&mine===generation&&current.isConnected){syncMissing();if(isCalls)notifyAnalysis();}
    });
    if(!isCalls){
      form.towerSource=binding;
      const coverageReady=window.__app['cdr-tower-import-coverage']?.setSource?.(form);
      syncSteps();
      await Promise.all([ready,coverageReady]);
      return;
    }
    const getOptions=buildCallOptions(form,src.h,detection.fields);
    const validationStatus=make('p','',form);
    validationStatus.className='tower-step-help';
    validationStatus.setAttribute('role','status');
    const invalidateMapping=()=>{
      const wasVerified=!!callInput;
      invalidateCalls();
      syncMissing();
      if(wasVerified){
        const reminder='Call parameters changed. Use the action in step 2 to check the current inputs.';
        validationStatus.textContent=reminder;
        announce(reminder);
      }else validationStatus.textContent='';
    };
    // Register after buildCallOptions so dependent controls update before the hint.
    for(const event of ['calciteSelectChange','input','change'])form.addEventListener(event,invalidateMapping);
    await ready;
    if(dead||mine!==generation||!current.isConnected)return;
    validateCalls=nextAction=>{
      if(dead||mine!==generation||!current.isConnected)return {error:'Complete step 1: choose a valid call spreadsheet.'};
      const fail=error=>{
        if(callInput)invalidateCalls();
        validationStatus.textContent=error;announce(error,true);
        recordSessionAction('Call matching','Validation did not pass');
        return {error};
      };
      const selected={...getOptions(),hasDestination:!!maps.calls.dest.value,linkColumns:linkColumns(),directionColumn:maps.calls.direction.value,inputTimeZone:displayTimeZone(),worksheet:src.worksheet};
      syncMissing();
      const warning=missingParameterWarning(current,nextAction);
      if(warning)return fail(warning);
      const adjustments={};
      selected.dateOrder ||= inferInputDateOrder(src.rows,[maps.calls.time.value,selected.columns.end_time_field].filter(Boolean));
      selected.timestampOptions={dateOrder:selected.dateOrder,onAdjustment:key=>{adjustments[key]=(adjustments[key]||0)+1;}};
      let rows;
      try{callOptionParameters(selected);rows=normalizeCalls(src,selected);validateCallRows(rows,selected);}
      catch(error){return fail(error.message);}
      delete selected.timestampOptions;
      callInput=rows;callOptions=selected;caseRevision++;sourceRevision++;
      // Existing review consumers address originals by source row number minus two.
      originalCalls=src.rowNumbers.every((row,i)=>row===i+2)?src.originals:
        Object.fromEntries(src.originals.map((row,i)=>[src.rowNumbers[i]-2,row]));
      matchedInventory=undefined;state.dataRows=rows;
      if(state.sets.calls)setTowerLayersVisible(true);
      for(const key of ['calls','callSectors','estimated','bands','lines','tracks','time'])delete state.sets[key];
      rebuild();
      const details=[];
      if(adjustments['date-order'])details.push(`${adjustments['date-order']} numeric date(s) read as ${selected.dateOrder==='mdy'?'Month/Day/Year':'Day/Month/Year'}`);
      if(adjustments.repeated)details.push(`${adjustments.repeated} repeated clock time(s) used the first occurrence`);
      if(adjustments.skipped)details.push(`${adjustments.skipped} skipped clock time(s) moved forward by the clock change`);
      const notice=`${rows.length.toLocaleString()} call rows validated.${details.length?` Review timestamp assumptions (${selected.inputTimeZone}): ${details.join('; ')}.`:''}`;
      validationStatus.textContent=notice;
      announce(notice);
      recordSessionAction('Call matching',`Validation succeeded (${rows.length} rows)`);
      return {notice};
    };
    syncSteps();
  }
}
// Both browser CSV selection and adapters (e.g. a selected XLSX worksheet)
// mount the same mapping forms. The adapter must settle its own read/selection
// before handing over display-ready strings; no file-type or role inference here.
function loadParsedInput(role, input,{keepDrop=false}={}){
  if(dead||(role!=='sites'&&role!=='calls'))throw Error('Select the tower or call input stage.');
  const table=prepareTabularSource(input);
  sourceInputs[role].reset({keepDrop});
  return sourceInputs[role].mount({role,table});
}
const towerUpload=createCaseSetupStep('tower-spreadsheet','1. Choose tower spreadsheet');
const towerReview=createCaseSetupStep('tower-review','3. Review tower parameters and run','Complete steps 1 and 2: choose a tower spreadsheet and set a projected WKID.');
p1.append(towerUpload.element,towerReview.element);
text(towerReview.body,'Review the mapped columns and sector coverage settings before using the action below.').className='tower-step-help';
make('div',null,towerReview.body).dataset.towerColumns='';
fileUI(towerUpload,'sites',['id','site','sector','network','x','y','az'],'Choose tower spreadsheet',towerReview);
text(towerUpload.body,'For XLSX, select one worksheet and confirm its preview. Use row 1 for headers; formulas are not imported.');
const callUpload=createCaseSetupStep('call-spreadsheet','1. Choose call spreadsheet');
const callReview=createCaseSetupStep('call-review','2. Review call parameters and run','Complete step 1: choose a call spreadsheet or reuse the tower spreadsheet.');
callReview.element.classList.add('call-options');
callReview.element.dataset.callOptions='';
p2.append(callUpload.element,callReview.element);
text(callReview.body,'Review the mapped columns and any optional settings. Use the same cell ID scheme as your tower spreadsheet. In Settings → Time zone, choose the zone for timestamps without a UTC offset before using the action below.').className='tower-step-help';
make('div',null,callReview.body).dataset.callColumns='';
fileUI(callUpload,'calls',['id','site','sector','network','time','sub','dest','direction'],'Choose call spreadsheet',callReview);
const taskNames=['sites','calls','lines','tracks','time'];const titleMap={sites:'Tower sites',sector:'Tower sectors',lines:'Sector lines',calls:'Call records',callSectors:'Call sectors',estimated:'Provider-estimated call locations',bands:'Timing advance bands',tracks:'Call sequence',time:'3D time results',notes:'Case annotations'};const styles={sites:{type:'simple-marker',color:'#5de2db',style:'diamond',size:9,outline:{color:'#163034',width:1.5}},sector:{type:'simple-fill',color:[48,205,204,0.13],outline:{color:[48,205,204,0.78],width:1.4}},callSectors:{type:'simple-fill',color:[255,177,75,0.13],outline:{color:[255,177,75,0.8],width:1}},estimated:{type:'simple-marker',style:'square',size:9,color:'#ed9bfb',outline:{color:'#3d1d49',width:1}},bands:{type:'simple-fill',color:[224,135,244,0.22],outline:{color:'#e59cf8',width:1.5}},lines:{type:'simple-line',color:'#53e0dd',width:1.5,style:'dash'},tracks:{type:'simple-line',color:'#f8b355',width:2},time:{type:'simple-marker',style:'triangle',color:'#75d8ff',size:10,outline:{color:'#243c45',width:1}},calls:{type:'simple-marker',color:'#ffc575',size:8,outline:{color:'#2b2019',width:1.5}}};
const layers={};for(const k of ['sector','callSectors','bands','lines','tracks','sites','calls','estimated','time','notes']){const l=new GraphicsLayer({title:titleMap[k]});layers[k]=l;map.add(l);window.__esriLayers[l.title]=l}
const sketchWidget=document.getElementById('map-sketch-widget');
// Upgrade the element before assigning the non-attribute layer property.
await customElements.whenDefined('arcgis-sketch');
const sketch=document.createElement('arcgis-sketch');
sketch.setAttribute('reference-element','analysis-map');
sketch.setAttribute('layout','horizontal');
sketch.setAttribute('creation-mode','single');
sketch.setAttribute('show-create-tools-text','');
sketch.setAttribute('default-graphics-layer-disabled','');
// Bind the app's annotation layer before connecting so Sketch does not create its own.
sketch.layer=layers.notes;
sketchWidget.append(sketch);
function cancelSketch(){void sketch.cancel?.().catch(()=>{});}
function clearSketch(){sketchWidget.expanded=false;cancelSketch();layers.notes.removeAll();}
const sketchExpanded=event=>{
  if(event.target!==sketchWidget||event.detail.name!=='expanded')return;
  if(sketchWidget.expanded){window.__app['cdr-local-workspace']?.close();}
  else cancelSketch();
};
const sketchCreated=event=>{if(event.detail.state==='complete')recordSessionAction('Map','Sketch created');};
const sketchUpdated=event=>{if(event.detail.state==='complete')recordSessionAction('Map','Sketch edited');};
const sketchDeleted=()=>recordSessionAction('Map','Sketch deleted');
sketchWidget.addEventListener('arcgisPropertyChange',sketchExpanded);
sketch.addEventListener('arcgisCreate',sketchCreated);
sketch.addEventListener('arcgisUpdate',sketchUpdated);
sketch.addEventListener('arcgisDelete',sketchDeleted);
mod.onTeardown(()=>{sketchWidget.removeEventListener('arcgisPropertyChange',sketchExpanded);cancelSketch();sketch.remove();});
const field=(attrs,k)=>attrs?.[k]??attrs?.[k.toUpperCase()];const g=(set,f)=>geometry.fromJSON({...f.geometry,spatialReference:f.geometry.spatialReference||set.spatialReference});
const sectorLabels=new GraphicsLayer({title:'Call sector labels',listMode:'hide',popupEnabled:false});
const sequenceLabels=new GraphicsLayer({title:'Call sequence labels',listMode:'hide',popupEnabled:false});
map.addMany([sectorLabels,sequenceLabels]);
const labelToggle=document.getElementById('show-call-labels');
let capturingReport=false;
const syncLabelVisibility=()=>{
  const show=labelToggle.checked;
  sectorLabels.visible=capturingReport||(show&&layers.callSectors.visible);
  sequenceLabels.visible=show&&layers.calls.visible;
  sequenceLabels.opacity=layers.calls.opacity;
  if(sceneLabelOverlay){
    sceneLabelOverlay.hidden=!show;
    if(show)drawSceneLabels();
  }
};
const labelVisibility=reactive.watch(()=>[layers.callSectors.visible,layers.calls.visible,layers.calls.opacity],syncLabelVisibility);
labelToggle.addEventListener('calciteCheckboxChange',syncLabelVisibility);
mod.onTeardown(()=>{
  labelToggle.removeEventListener('calciteCheckboxChange',syncLabelVisibility);
  labelVisibility.remove();
  map.removeMany([sectorLabels,sequenceLabels]);
  sectorLabels.destroy();sequenceLabels.destroy();
});
const sceneBasemapSync=reactive.watch(()=>map.basemap,basemap=>{if(sceneMap&&basemap)sceneMap.basemap=basemap.clone();});
mod.onTeardown(()=>sceneBasemapSync.remove());


const labelAnchors=new WeakMap();
let activeSectorLabels;
function sectorAnchor(set,f){
  if(!labelAnchors.has(f)){
    let anchor;
    try{const polygon=g(set,f);if(polygon?.type==='polygon')anchor=labelPoint.execute(polygon);}catch{/* Skip invalid sector geometry. */}
    labelAnchors.set(f,anchor);
  }
  return labelAnchors.get(f);
}
function paintSectorLabels(lo,hi){
  activeSectorLabels=sectorLabelEntries(state.sets.callSectors,state.rows,lo,hi,sectorAnchor);
  const groups=new Map();
  for(const entry of activeSectorLabels.entries){
    const {x,y,spatialReference}=entry.anchor;
    const key=`${spatialReference?.wkid}|${x}|${y}`;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(entry);
  }
  sectorLabels.removeAll();
  sectorLabels.addMany([...groups.values()].map(group=>{
    group.sort((a,b)=>a.ts-b.ts);
    const text=group.slice(0,3).map(entry=>entry.text).join('\n\n')+(group.length>3?`\n+${group.length-3} more calls`:'');
    return new Graphic({geometry:group[0].anchor,symbol:{...sectorTextStyle,text}});
  }));
}
const popup=(title,a)=>({title,content:[{type:'fields',fieldInfos:Object.keys(a).filter(x=>!x.startsWith('OBJECTID')).map(fieldName=>({fieldName,label:({DisplayStartTime:'Start time',DisplayEndTime:'End time'})[fieldName]??fieldName,visible:true}))}]});
function loadResult(kind,j){const src=j?.data?.values??j?.values??j;const get=k=>src?.[k]?.value??src?.[k];const fs=(k)=>{const f=get(k);if(!Array.isArray(f?.features)||(f.features.length&&!f.spatialReference)||f.exceededTransferLimit)throw Error(`Missing, incomplete, or unsupported ${k} result.`);return f};if(kind==='sites'){const s=fs('out_site_feature_class'),p=fs('out_sector_feature_class');Object.assign(state.sets,{sites:s,sector:p})}if(kind==='calls'){const c=fs('out_site_feature_class'),p=fs('out_sector_feature_class');if(c.features.some(x=>!Number.isFinite(Number(x.attributes?.STARTTIME))||x.attributes?.STARTTIME==null))throw Error('Call results need numeric STARTTIME attributes.');const estimated=get('out_call_points')&&fs('out_call_points'),bands=get('out_timing_advance_bands')&&fs('out_timing_advance_bands');Object.assign(state.sets,{calls:c,callSectors:p,estimated,bands})}if(kind==='lines')state.sets.lines=fs('out_feature_class');if(kind==='tracks')state.sets.tracks=fs('out_feature_class');if(kind==='time'){const v=src?.paramName==='out_feature_class'?src.value:fs('out_feature_class');if(!v?.features||v.exceededTransferLimit||(v.features.length&&(!v.spatialReference||!v.hasZ||v.features.some(f=>!Number.isFinite(f.geometry?.z)))))throw Error('The 3D job did not return Z-enabled results.');state.sets.time=v}}
function setTowerLayersVisible(visible){layers.sites.visible=visible;layers.sector.visible=visible;}
function applyTowerResult(j){loadResult('sites',j);currentInventory=state.sets.sector;matchedInventory=undefined;caseRevision++;for(const k of ['calls','callSectors','estimated','bands','lines','tracks','time'])delete state.sets[k];if(state.demo){state.dataRows=[];sourceRevision++;fixtureAssignments=undefined;}state.demo=false;rebuild();setTowerLayersVisible(true);announce('Towers and sectors are ready. In Match calls, choose a call spreadsheet'+(state.files.sites?.combined?' or reuse the tower spreadsheet':'')+', review the call mappings, then select Run call matching.')}
function applyJobResult(kind,j){if(kind==='sites')return applyTowerResult(j);loadResult(kind,j);caseRevision++;if(kind==='calls'){matchedInventory=currentInventory;state.dataRows=callInput||[];delete state.sets.lines;layers.lines.visible=true;delete state.sets.tracks;delete state.sets.time;}rebuild();if(kind==='calls')setTowerLayersVisible(false); }
function applyOptionalCallOutputs(results){
  if(results.out_call_points)state.sets.estimated=results.out_call_points;
  if(results.out_timing_advance_bands)state.sets.bands=results.out_timing_advance_bands;
  paint();
}
const viewSwitch=document.getElementById('map-view-switch');
const viewHelp=document.getElementById('map-view-help');
const mapBtn=make('button','2D',viewSwitch);
mapBtn.onclick=()=>closeScene();
const sceneBtn=make('button','3D by time',viewSwitch);
sceneBtn.onclick=async()=>{
  try{await window.__app['pages-analysis-rail'].show3D();}
  catch(error){announce(error.message||String(error),true);}
};
for(const [control,target] of [[mapBtn,'analysis-map'],[sceneBtn,'analysis-scene']]){
  control.type='button';
  control.setAttribute('aria-controls',target);
  control.setAttribute('aria-describedby',viewHelp.id);
}
mod.onTeardown(()=>{mapBtn.remove();sceneBtn.remove();});
const buttons=grid(p3);const themeBtn=button(buttons,'Use light mode',async()=>{state.dark=!state.dark;document.documentElement.classList.toggle('calcite-mode-dark',state.dark);document.documentElement.classList.toggle('calcite-mode-light',!state.dark);themeBtn.textContent=state.dark?'Use light mode':'Use dark mode';const [Basemap]=await $arcgis.import(['@arcgis/core/Basemap.js']);const bm=Basemap.fromId(state.dark?'dark-gray-vector':'gray-vector');await bm.load();map.basemap=bm;if(sceneMap)sceneMap.basemap=bm.clone()});
const reportFields=grid(p3);
reportFields.className='report-fields';
function reportInput(caption,id,tag='input',type='text'){
  const label=make('label',caption,reportFields);label.htmlFor=id;
  const input=make(tag,null,label);input.id=id;
  if(tag==='input')input.type=type;
  return input;
}
const reportTitle=reportInput('Report title','report-title');reportTitle.value='Cell Phone Analysis';reportTitle.maxLength=160;
const reportDate=reportInput('Production date','report-production-date','input','date');
const today=new Date();reportDate.value=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
const reportAuthor=reportInput('Author','report-author');reportAuthor.maxLength=160;
const reportNotes=reportInput('Notes','report-notes','textarea');reportNotes.rows=5;
reportNotes.placeholder='Enter notes to include in the report.';
button(p3,'Print map & records',printReport);
const clearSession=button(document.querySelector('.portal-session-actions'),'Clear session',()=>{sourceInputs.sites.reset();sourceInputs.calls.reset();sourceRevision++;originalCalls=fixtureAssignments=currentInventory=matchedInventory=undefined;state.files={};state.sets={};state.dataRows=[];state.demo=false;clearSketch();closeScene();window.__app['pages-portal-layers']?.clear();rebuild();recordSessionAction('Workspace','Session data cleared');announce('Session data cleared.')});clearSession.id='clear-session';clearSession.scale='m';
const demoButton=button(clearSession.parentElement,'Load fictional example',()=>{
  if((Object.keys(state.files).length||Object.keys(state.sets).length||layers.notes.graphics.length)&&
     !confirm('Replace the current data and annotations with the fictional example?'))return;
  demo();
});
demoButton.id='load-fictional-example';demoButton.scale='m';
mod.onTeardown(()=>{clearSession.remove();demoButton.remove();});
const scope=text(right,'No call records loaded.');const selector=make('calcite-select',null,right);selector.setAttribute('aria-label','Review view');parameterHelp(selector,'How call records are grouped in the chart: by tower, sector, destination, or time.');const modes={sector:'Calls by sector',site:'Calls by tower',dest:'Calls by destination',hour:'Calls by hour',week:'Calls by weekday and hour'};for(const [v,t] of Object.entries(modes)){const o=make('calcite-option',t,selector);o.value=v;o.selected=v==='sector'}selector.addEventListener('calciteSelectChange',()=>{state.mode=selector.value;state.page=0;review()});let chartMode='sector';const setReviewMode=kind=>{const mode=kind==='records'?'records':chartMode;selector.hidden=kind==='records';selector.value=chartMode;if(state.mode!==mode){state.mode=mode;state.page=0}review()};selector.addEventListener('calciteSelectChange',()=>{if(Object.hasOwn(modes,selector.value))chartMode=selector.value});const reviewBox=grid(right);text(right,'A tower match does not pinpoint the device. Sectors show modeled coverage. Lines show call order, not travel routes.');
const timeline=make('calcite-slider',null,foot);timeline.min=0;timeline.max=1;timeline.minValue=0;timeline.maxValue=1;timeline.disabled=true;timeline.labelHandles=true;timeline.minLabel='First visible call';timeline.maxLabel='Last visible call';parameterHelp(timeline,'The first and last call times included on the map, in the review, and in the print report.');const clock=text(foot,'Load call records to use the timeline.');timeline.addEventListener('calciteSliderChange',event=>{const previous=state.span;state.span=[timeline.minValue??0,timeline.maxValue??0];if(!event.detail?.playback&&state.span.some((value,index)=>value!==previous[index]))recordSessionAction('Timeline','Selected range changed');state.page=0;paint()});
const mapElement=document.getElementById('analysis-map'), mapArea=mapElement.parentElement;
const scenePanel=make('section',null,mapArea);scenePanel.id='analysis-scene';scenePanel.className='inline-time-scene';scenePanel.inert=true;scenePanel.setAttribute('aria-label','3D by time');
const sceneHeader=make('div',null,scenePanel);sceneHeader.className='inline-scene-header';
const sceneTitle=make('div',null,sceneHeader);make('strong','3D by time',sceneTitle);const zInfo=make('div','Height represents elapsed time, not elevation.',sceneTitle);zInfo.setAttribute('role','status');
button(sceneHeader,'Back to 2D map',()=>closeScene(true));
const sceneBox=make('div',null,scenePanel);sceneBox.className='inline-scene-canvas';
const playback=mountTimelinePlayback(foot,timeline,()=>state.times);
mod.onTeardown(()=>playback.destroy());
const sceneVisible=()=>mapArea.classList.contains('show-time-scene');
function syncMapViewControls(){
  const is3D=sceneVisible();
  const ready=!!state.sets.time?.features?.length;
  sceneBtn.disabled=!ready;
  for(const [control,active] of [[mapBtn,!is3D],[sceneBtn,is3D]]){
    control.setAttribute('aria-pressed',String(active));

  }
  viewHelp.textContent=!ready?'3D by time becomes available when 3D time points are ready.':is3D?'3D by time is active. The layer list below controls the 2D map.':'2D is active. Switch to 3D by time to view calls by elapsed time.';
}
function setSceneVisible(visible){
  if(sceneVisible()!==visible)recordSessionAction('Map',visible?'Switched to 3D by time':'Switched to 2D');
  if(visible&&sketchWidget.expanded){sketchWidget.expanded=false;cancelSketch();}
  mapArea.classList.toggle('show-time-scene',visible);mapElement.inert=visible;scenePanel.inert=!visible;
  syncMapViewControls();
  playback.pause();
}
function closeScene(restoreFocus=false){
  if(!sceneVisible())return;
  scene?.closePopup();setSceneVisible(false);
  if(restoreFocus)(mapControls.hidden?document.querySelector('[data-workflow=map]'):mapBtn)?.focus();
}
scenePanel.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();closeScene(true);}});
function makeRows(){const calls=state.sets.calls?.features||[];const tower=new Map();if(currentInventory&&state.files.sites){const seen=new Set();for(const record of state.files.sites.table.rows){try{const r=mappedSector(record,maps.sites);if(r.cell&&!seen.has(r.cell)){seen.add(r.cell);if(r.site)tower.set(r.cell,r.site);}}catch{/* Validation owns mapping errors. */}}}const groups=new Map();for(const f of state.sets.sites?.features||[]){const a=f.attributes,key=String(a.UNIQUEID);if(!tower.has(key))tower.set(key,a.SITEX!=null&&a.SITEY!=null?`${Number(a.SITEY).toFixed(5)}, ${Number(a.SITEX).toFixed(5)}`:'Unknown tower')}const raw=state.dataRows.map(r=>({...r,match:false}));for(const r of raw){const key=JSON.stringify([r.cell,r.sub,r.ts]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r)}const matched=calls.map(f=>{const a=f.attributes, cell=String(a.UNIQUEID),sub=String(a.SUBSCRIBER??''),ts=Number(a.STARTTIME);const key=JSON.stringify([cell,sub,ts]),r=groups.get(key)?.shift();if(r)r.match=true;return {...r,cell,sub,ts,tower:tower.get(cell)||'Unknown tower',match:true,oid:a.OBJECTID}}).sort((a,b)=>a.ts-b.ts||a.oid-b.oid).map((r,i)=>({...r,order:i+1}));return [...matched,...raw.filter(r=>!r.match).map(r=>({...r,match:state.sets.calls?false:null,tower:tower.get(r.cell)||'Unknown tower'}))].sort((a,b)=>a.ts-b.ts||(a.order??Infinity)-(b.order??Infinity))}
let destinationStyle;
function rebuild(){destinationStyle=buildDestinationStyle(state.dataRows??[],state.sets.calls?.features??[],state.sets.callSectors?.features??[]);state.rows=makeRows();state.page=0;state.times=[...new Set(state.rows.map(r=>r.ts))];const max=Math.max(1,state.times.length-1);timeline.max=max;timeline.minValue=0;timeline.maxValue=max;timeline.disabled=state.times.length<2;state.span=[0,max];paint()}
function windowInfo(){const t=state.times||[];return [t[state.span[0]]??-Infinity,t[Math.min(t.length-1,state.span[1])]??Infinity]}
function visibleSectorDestinations(inside){
  const sectors=new Map();
  for(const {geometry,attributes} of state.sets.callSectors?.features??[]){
    const id=sectorId(attributes), ts=attributes?.STARTTIME;
    if(!id||!geometry||ts==null||ts===''||!inside(Number(ts)))continue;
    const destination=destinationStyle.resolve(attributes), color=destinationStyle.color(destination);
    if(!sectors.has(id))sectors.set(id,new Map());
    sectors.get(id).set(color,destination);
  }
  return sectors;
}
function paint(){const labels=new Map();const [lo,hi]=windowInfo(), inside=(n)=>n>=lo&&n<=hi;const rows=state.rows.filter(r=>inside(r.ts));const sectorDestinations=state.sets.lines?visibleSectorDestinations(inside):null;const matched=new Map(rows.filter(r=>r.match).map(r=>[r.oid,r]));for(const [k,l] of Object.entries(layers)){if(k==='notes')continue;l.removeAll();const s=state.sets[k];if(!s)continue;const gs=[];for(const f of s.features){if(!f.geometry)continue;const a=f.attributes||{};if(k==='lines'){const destinations=sectorDestinations.get(sectorId(a));if(!destinations)continue;const line=g(s,f);const colors=[...destinations].sort(([a],[b])=>a.localeCompare(b));colors.forEach(([color,destination],i)=>{const attrs={...a,Destination:destination||'Not available'};/* Draw wider strokes first so coincident destinations are not completely hidden. */const width=styles.lines.width+Math.min(6,1.5*(colors.length-1))*(1-i/Math.max(1,colors.length-1));gs.push(new Graphic({geometry:line,attributes:attrs,symbol:{...styles.lines,color,width},popupTemplate:popup(titleMap.lines,attrs)}));});continue;}if((k==='calls'||k==='callSectors'||k==='time')&&!inside(Number(a.STARTTIME)))continue;if(k==='tracks'&&(!inside(a.d_start)||!inside(a.d_end)))continue;const geom=g(s,f);const r=k==='calls'?matched.get(a.OBJECTID):null;const attrs=r?{Sequence:r.order,Sector:r.cell,Tower:r.tower,Subscriber:r.sub,STARTTIME:r.ts}:{...a};let symbol=styles[k];if(k==='calls'||k==='callSectors'){const destination=destinationStyle.resolve(a),color=destinationStyle.color(destination);if(!destinationOf(attrs))attrs.Destination=destination||'Not available';symbol=k==='calls'?{...symbol,color}:{...symbol,color:colorWithAlpha(color,0.19),outline:{...symbol.outline,color}};}if(k==='time'&&Number.isFinite(geom.z))attrs.ElapsedSeconds=geom.z;const popupAttrs=Object.fromEntries(Object.entries(attrs).map(([key,val])=>({STARTTIME:'DisplayStartTime',d_start:'DisplayStartTime',d_end:'DisplayEndTime'}[key]&&val!=null&&val!==''?[{STARTTIME:'DisplayStartTime',d_start:'DisplayStartTime',d_end:'DisplayEndTime'}[key],formatDisplayTime(Number(val))]:[key,val])));const graphic=new Graphic({geometry:geom,attributes:attrs,symbol,popupTemplate:popup(r?'Call '+r.order:titleMap[k],popupAttrs)});Object.assign(graphic.attributes,Object.fromEntries(Object.entries(popupAttrs).filter(([key])=>key==='DisplayStartTime'||key==='DisplayEndTime')));gs.push(graphic);if(r){const key=JSON.stringify([geom.x,geom.y,geom.spatialReference?.wkid]);if(!labels.has(key))labels.set(key,{geometry:geom,numbers:[]});labels.get(key).numbers.push(r.order);}}l.addMany(gs)}sequenceLabels.removeAll();sequenceLabels.addMany([...labels.values()].map(({geometry,numbers})=>new Graphic({geometry,symbol:{type:'text',text:numbers.slice(0,5).join(", ")+(numbers.length>5?" +"+(numbers.length-5):""),color:'#ffd69e',haloColor:'#242220',haloSize:1.25,xoffset:6,yoffset:8,horizontalAlignment:'left',font:{size:8,weight:'bold'}}})));paintSectorLabels(lo,hi);clock.textContent=state.rows.length?`${formatDisplayTime(lo)} – ${formatDisplayTime(hi)} · ${rows.length} records in range`:'Load call records to use the timeline.';playback.sync();if(!state.sets.time?.features?.length)closeScene();syncMapViewControls();review();notifyAnalysis();if(scene&&sceneVisible())paintScene()}
function table(parent,heads,rows){const tbl=make('table',null,parent);tbl.style.cssText='width:100%;font-size:12px;border-collapse:collapse;text-align:left';const head=make('thead',null,tbl),hr=make('tr',null,head);for(const h of heads){const c=make('th',h,hr);c.scope='col';c.style.padding='4px'}const body=make('tbody',null,tbl);for(const r of rows){const tr=make('tr',null,body);for(const v of r){const td=make('td',String(v),tr);td.style.cssText='padding:4px;border-top:1px solid var(--calcite-color-border-3);overflow-wrap:anywhere'}}return tbl}
const recordHeaders=()=>['#','Time','Sector','Subscriber','Destination',...(callOptions?.directionColumn?['Direction (source)']:[]),'Status'];
const recordRow=r=>[r.order??'—',formatDisplayTime(r.ts),r.cell,r.sub,r.dest||'—',...(callOptions?.directionColumn?[r.directionRaw||'—']:[]),r.match?'Matched':r.match==null?'Not processed':'No match'];
let clearChart;
function review(){clearChart?.();clearChart=null;const [lo,hi]=windowInfo(), rows=state.rows.filter(r=>r.ts>=lo&&r.ts<=hi), mr=rows.filter(r=>r.match);reviewBox.replaceChildren();scope.textContent=!state.rows.length?'No call records loaded.':`${rows.length} in range · ${mr.length} matched · ${rows.filter(r=>r.match===false).length} unmatched · ${rows.filter(r=>r.match==null).length} pending${state.demo?' · Fictional example':''}`;if(!rows.length||right.closest('aside')?.hidden||right.parentElement.hidden)return;if(state.mode==='records'){text(reviewBox,`Time zone: ${displayTimeZone()}`);const sc=make('div',null,reviewBox);sc.style.overflowX='auto';table(sc,recordHeaders(),rows.slice(state.page*25,(state.page+1)*25).map(recordRow));if(rows.length>25){text(reviewBox,`Page ${state.page+1} of ${Math.ceil(rows.length/25)}`);const prev=button(reviewBox,'Previous page',()=>{state.page--;review()});prev.disabled=state.page===0;const next=button(reviewBox,'Next page',()=>{state.page++;review()});next.disabled=(state.page+1)*25>=rows.length}return}if(!right.closest('aside')?.hidden&&!right.parentElement.hidden) clearChart=renderCallChart(reviewBox,state.mode,rows)}
const resultLayers={sites:['sites','sector'],lines:['lines'],calls:['calls','callSectors','estimated','bands'],bands:['bands'],tracks:['tracks'],time:['time']};
const outputGraphics=(...kinds)=>[...new Set(kinds.flatMap(kind=>resultLayers[kind]??[]))]
  .flatMap(key=>layers[key].graphics.filter(graphic=>graphic.geometry&&graphic.symbol?.type!=='text').toArray());
const jobGeometryCount=kind=>outputGraphics(kind).length;
async function zoomToJobResults(...kinds){
  const targets=outputGraphics(...kinds);
  if(!targets.length)return false;
  try{await view.goTo({target:targets},{animate:false});return true;}
  catch{return false;}
}
async function zoom(){const gs=['sector','sites','calls','callSectors','estimated','bands','lines','tracks','time'].flatMap(k=>layers[k].graphics.toArray()).filter(x=>x.attributes);if(!gs.length){announce('No map results to zoom to.');return}try{await view.goTo(gs,{animate:false})}catch(e){if(e.name!=='AbortError')throw e}}
const emptyTimeline=[];
let fittedTimeResult;
let sceneOpening, sceneProjection, sceneSR, sceneLabelOverlay, sceneLabelWatch;
let sceneLabelItems=[];
function drawSceneLabels(){
  if(!sceneLabelOverlay||sceneLabelOverlay.hidden||!scene?.ready||!sceneVisible())return;
  const {width,height}=scene, occupied=[];
  for(const {point,node} of sceneLabelItems){
    const screen=scene.toScreen(point);
    if(!screen||screen.x<10||screen.x>width-10||screen.y<30||screen.y>height-10){node.hidden=true;continue;}
    node.hidden=false;
    const w=node.offsetWidth,h=node.offsetHeight;
    const left=screen.x+10+w<=width-4?screen.x+10:screen.x-w-10;
    if(left<4){node.hidden=true;continue;}
    let top=screen.y-h-10;
    const overlaps=()=>occupied.some(b=>left<b.right+4&&left+w>b.left-4&&top<b.bottom+4&&top+h>b.top-4);
    if(overlaps())top=screen.y+10;
    if(top<0||top+h>height||overlaps()){node.hidden=true;continue;}
    node.style.transform=`translate(${left}px,${top}px)`;
    occupied.push({left,right:left+w,top,bottom:top+h});
  }
}
function clearSceneLabels(){
  sceneLabelWatch?.remove();sceneLabelWatch=null;
  sceneLabelOverlay?.remove();sceneLabelOverlay=null;sceneLabelItems=[];
}
mod.onTeardown(clearSceneLabels);
async function openScene(update=()=>{}){
  if(!state.sets.time?.features?.length)throw Error('No 3D time points are ready. Run call matching with 3D processing configured.');
  setSceneVisible(true);
  if(sceneOpening)return sceneOpening;
  const loading=make('calcite-progress',null,scenePanel);loading.type='indeterminate';loading.label='Preparing the 3D view';sceneBox.before(loading);
  zInfo.setAttribute('role','status');
  const report=message=>{zInfo.textContent=message;update(message);};
  let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('The 3D scene took too long to load.')),20000);});
  const bounded=promise=>Promise.race([promise,timeout]);
  sceneOpening=(async()=>{
    try{
      report('Opening 3D…');
      if(!scene){
        const [Map,SceneView,SpatialReference,projection]=await bounded($arcgis.import(['@arcgis/core/Map.js','@arcgis/core/views/SceneView.js','@arcgis/core/geometry/SpatialReference.js','@arcgis/core/geometry/operators/projectOperator.js']));
        await bounded(projection.load());
        if(dead)return 0;
        sceneSR=new SpatialReference({wkid:4326});sceneProjection=projection;
        // A flat ground keeps terrain from obscuring these analytical time heights.
        sceneMap=new Map({basemap:map.basemap.clone()});
        scene=new SceneView({container:sceneBox,map:sceneMap,viewingMode:'global',environment:{atmosphereEnabled:false,starsEnabled:false}});
        sceneLabelOverlay=make('div');sceneLabelOverlay.className='scene-call-label-overlay';
        syncLabelVisibility();
        scene.ui.add(sceneLabelOverlay,'manual');
        sceneLabelWatch=reactive.watch(()=>[scene?.camera,scene?.width,scene?.height],drawSceneLabels);
        for(const title of ['Time columns','3D call sequence','3D call records','Call sectors']){
          const layer=new GraphicsLayer({title,elevationInfo:{mode:'absolute-height',offset:2,unit:'meters'}});
          sceneLayers.push(layer);sceneMap.add(layer);
        }
        await bounded(scene.when());
      }
      if(dead)return 0;
      report('Displaying 3D time points…');
      paintScene();
      const pts=sceneLayers[2].graphics.toArray();
      await bounded(Promise.all(sceneLayers.map(layer=>scene.whenLayerView(layer))));
      if(pts.length&&sceneVisible()&&fittedTimeResult!==state.sets.time){const result=state.sets.time;await bounded(scene.goTo({target:[...pts.map(graphic=>graphic.geometry),...sceneLabelItems.map(item=>item.point),...sceneLayers[3].graphics.map(graphic=>graphic.geometry).toArray()],tilt:65},{animate:false}));fittedTimeResult=result;}
      drawSceneLabels();
      return pts.length;
    }catch(error){
      report('Could not display the 3D results. Back in 2D. In Map, select 3D by time to retry.');
      clearSceneLabels();scene?.destroy();scene=sceneMap=null;sceneLayers=[];fittedTimeResult=null;closeScene();
      throw error;
    }finally{clearTimeout(timer);loading.remove();}
  })();
  try{return await sceneOpening;}finally{sceneOpening=null;}
}
function scenePoint(set,f){
  const point=g(set,f),height=point.z;
  if(point.spatialReference.isWGS84)return point;
  // Time heights are not real elevation: project only XY, then restore the height.
  const xy=point.clone();xy.z=undefined;
  const projected=sceneProjection.execute(xy,sceneSR);
  if(!projected)throw Error('Could not project the time points for the 3D scene.');
  projected.z=height;
  return projected;
}
const sceneSectorFootprints=new WeakMap();
const sceneSectorSymbol=color=>({type:'polygon-3d',symbolLayers:[{
  type:'fill',material:{color:colorWithAlpha(color,0.22)},outline:{color,size:1}
}]});
function sceneSectorGraphic(feature,height){
  if(!sceneSectorFootprints.has(feature)){
    const polygon=g(state.sets.callSectors,feature);
    const footprint=polygon.spatialReference.isWGS84?polygon:sceneProjection.execute(polygon,sceneSR);
    sceneSectorFootprints.set(feature,footprint);
  }
  const footprint=sceneSectorFootprints.get(feature);
  if(!footprint?.rings.length)return;
  const attributes={...feature.attributes,DisplayStartTime:formatDisplayTime(Number(feature.attributes?.STARTTIME))};
  return new Graphic({
    geometry:{type:'polygon',spatialReference:sceneSR,hasZ:true,rings:footprint.rings.map(ring=>ring.map(([x,y])=>[x,y,height]))},
    symbol:sceneSectorSymbol(destinationStyle.color(destinationStyle.resolve(feature.attributes))),attributes,popupTemplate:popup('Call sector',attributes)
  });
}
function paintScene(){const s=state.sets.time;if(sceneLayers.length!==4)return;sceneLayers.forEach(l=>l.removeAll());sceneLabelOverlay?.replaceChildren();sceneLabelItems=[];if(!s)return;const [lo,hi]=windowInfo(), parsed=[];for(const f of s.features){const a=f.attributes,ts=Number(a.STARTTIME);if(ts<lo||ts>hi)continue;const p=scenePoint(s,f);if(!Number.isFinite(p.z)||!Number.isFinite(ts))continue;const r=state.rows.find(r=>r.match&&r.oid===a.OBJECTID&&r.ts===ts);const destination=destinationStyle.resolve(a);const at={Sector:a.UNIQUEID,Time:formatDisplayTime(ts),Seconds:p.z,Sequence:r?.order??'—',Destination:destination||'Not available'};const coords=[p.x,p.y,p.z];parsed.push({a,ts,p,coords});const label=activeSectorLabels?.forPoint(a);const anchor=label?label.anchor.clone():null;if(anchor){const sector=sceneSectorGraphic(label.feature,p.z);if(sector)sceneLayers[3].add(sector);anchor.z=p.z+2;const point=scenePoint({spatialReference:anchor.spatialReference},{geometry:anchor.toJSON()});sceneLabelItems.push({point,node:make("div",label.text,sceneLabelOverlay)});}sceneLayers[0].add(new Graphic({geometry:{type:'polyline',hasZ:true,spatialReference:p.spatialReference,paths:[[[p.x,p.y,0],coords]]},symbol:{type:'line-3d',symbolLayers:[{type:'line',size:2,material:{color:'#5bdad0'}}]}}));sceneLayers[2].add(new Graphic({geometry:p,attributes:at,popupTemplate:popup('Call in time',at),symbol:{type:'simple-marker',style:'circle',size:11,color:destinationStyle.color(destination),outline:{color:'#29221b',width:1}}}))}if(state.sets.tracks){const index=new Map(parsed.map(r=>[r.a.OBJECTID,r]));for(const f of state.sets.tracks.features){const a=f.attributes,r=index.get(a.oid_start),t=index.get(a.oid_end);if(!r||!t||r.ts!==a.d_start||t.ts!==a.d_end||String(r.a.SUBSCRIBER)!==String(a.group_id)||String(t.a.SUBSCRIBER)!==String(a.group_id))continue;sceneLayers[1].add(new Graphic({geometry:{type:'polyline',hasZ:true,spatialReference:r.p.spatialReference,paths:[[r.coords,t.coords]]},symbol:{type:'simple-line',color:'#f8b355',width:2}}))}}drawSceneLabels();zInfo.textContent=`${parsed.length} visible calls · Height shows elapsed time, not elevation (default: 1 unit per second).`}
async function captureReportMap(){
  const {sector,callSectors,lines}=layers;
  const original=[sector,callSectors,lines].map(layer=>[layer,layer.visible]);
  const background=view.background;
  const fallback=new GraphicsLayer({title:'Report sector lines',listMode:'hide',popupEnabled:false});
  capturingReport=true;
  try {
    sector.visible=false;callSectors.visible=false;lines.visible=true;
    // Use generated call-sector lines when present; otherwise draw matched sector boundaries.
    const sourceLines=lines.graphics.filter(graphic=>graphic.visible&&graphic.geometry?.type==='polyline');
    const key=(graphic,color)=>JSON.stringify([sectorId(graphic.attributes),color]);
    const covered=new Set(sourceLines.map(graphic=>key(graphic,graphic.symbol.color.toHex())).toArray());
    for(const graphic of callSectors.graphics){
      const polygon=graphic.geometry;
      if(!graphic.visible||polygon?.type!=='polygon')continue;
      const color=graphic.symbol.outline.color.toHex(), id=sectorId(graphic.attributes), pair=key(graphic,color);
      if(id&&covered.has(pair))continue;
      if(id)covered.add(pair);
      fallback.add(new Graphic({geometry:{type:'polyline',paths:polygon.rings,spatialReference:polygon.spatialReference},symbol:{...styles.lines,color,style:'solid'}}));
    }
    map.add(fallback,map.layers.indexOf(sectorLabels));
    syncLabelVisibility();
    view.background={color:'#17303e'};
    await view.whenLayerView(fallback);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await reactive.whenOnce(()=>!view.updating,{signal:AbortSignal.timeout(15000)});
    const mapElement=document.getElementById('analysis-map');
    const sources=new Set();
    const collect=root=>{
      if(!root)return;
      for(const node of root.querySelectorAll('.esri-attribution__sources')){
        const value=node.textContent.trim();if(value)sources.add(value);
      }
      for(const node of root.querySelectorAll('*'))if(node.shadowRoot)collect(node.shadowRoot);
    };
    collect(mapElement);collect(mapElement?.shadowRoot);
    const attribution=[...sources].join(' · ');
    const image=await view.takeScreenshot({format:'png',width:1400});
    return {imageUrl:image.dataUrl,attribution};
  }finally{
    map.remove(fallback);fallback.destroy();
    for(const [layer,visible] of original)layer.visible=visible;
    view.background=background;
    capturingReport=false;
    syncLabelVisibility();
  }
}
let printingReport=false;
async function printReport(){
  if(printingReport)return;
  if(!state.rows.length&&!layers.sites.graphics.length)throw Error('Load data before printing.');
  printingReport=true;
  try {
    const [lo,hi]=windowInfo();
    const records=state.rows.filter(r=>r.ts>=lo&&r.ts<=hi);
    const metadata={title:reportTitle.value.trim(),productionDate:reportDate.value,author:reportAuthor.value.trim(),notes:reportNotes.value};
    const zone=displayTimeZone(), fictional=state.demo;
    const range=records.length?formatDisplayTime(lo)+' – '+formatDisplayTime(hi):'';
    const rows=records.map(recordRow), headers=recordHeaders();
    const image=await captureReportMap();
    recordSessionAction('Report',`Report prepared for printing (${rows.length} records)`);
    await printCaseReport({...image,...metadata,fictional,zone,range,headers,rows});
  }finally{printingReport=false;}
}
function demo(){sourceInputs.sites.reset();sourceInputs.calls.reset();const t0=Date.UTC(2026,0,15,12),sr={wkid:4326};const towers=[['LAB-A',-117.80,34.20],['LAB-B',-117.70,34.25]];const sites=[],sector=[],lines=[];const pt=(x,y)=>({x,y});for(const [name,x,y] of towers)for(const [suffix,angle] of [['N',30],['S',180]]){const a={OBJECTID:sites.length+1,UNIQUEID:`${name}-${suffix}`,SITEX:x,SITEY:y,AZIMUTH:angle};const edge=h=>[x+0.036*Math.sin(h*Math.PI/180),y+0.03*Math.cos(h*Math.PI/180)];sites.push({attributes:a,geometry:pt(x,y)});const rim=Array.from({length:13},(_,i)=>edge(angle-38+i*76/12));sector.push({attributes:a,geometry:{rings:[[[x,y],...rim,[x,y]]]}});for(const e of [rim[0],rim.at(-1)])lines.push({attributes:a,geometry:{paths:[[[x,y],e]]}})}const raw=[['LAB-A-N',0,'555-0111'],['LAB-B-S',60,'555-0122'],['LAB-UNKNOWN',105,'555-0111'],['LAB-A-S',180,'555-0111'],['LAB-B-N',300,'555-0133'],['LAB-A-N',90,'555-0101','555-0102']];state.files={};state.demo=true;sourceRevision++;recordSessionAction('Workspace','Fictional example loaded');state.dataRows=raw.map(([cell,sec,dest,sub='555-0101'],i)=>({row:i+2,cell,ts:t0+sec*1000,extra:{DurationSeconds:30+sec/10},sub,dest,directionRaw:i%2?'Incoming':'Outgoing'}));fixtureAssignments=new Map([state.dataRows[0],state.dataRows[5]].map(row=>[row,{carrierId:'FICTIONAL-LAB',inventoryId:'FICTIONAL-2026-01-15',sectorId:'LAB-A-N'}]));const calls=[],callSectors=[],time=[],tracks=[];for(const r of state.dataRows){const j=sites.findIndex(x=>x.attributes.UNIQUEID===r.cell);if(j<0)continue;const a={...sites[j].attributes,OBJECTID:calls.length+1,SUBSCRIBER:r.sub,STARTTIME:r.ts};const g=sites[j].geometry;calls.push({attributes:a,geometry:g});callSectors.push({attributes:a,geometry:sector[j].geometry});time.push({attributes:a,geometry:{...g,z:(r.ts-t0)/1000}});const prev=calls.slice(0,-1).findLast(f=>f.attributes.SUBSCRIBER===r.sub);if(prev){tracks.push({attributes:{d_start:prev.attributes.STARTTIME,d_end:r.ts,oid_start:prev.attributes.OBJECTID,oid_end:a.OBJECTID,group_id:r.sub},geometry:{paths:[[[prev.geometry.x,prev.geometry.y],[g.x,g.y]]]}})}}const f=features=>({spatialReference:sr,features});state.sets={sites:f(sites),sector:f(sector),calls:f(calls),callSectors:f(callSectors),lines:f(lines),time:{...f(time),hasZ:true},tracks:f(tracks)};currentInventory=matchedInventory=state.sets.sector;clearSketch();rebuild();zoom();announce('Fictional example: 6 calls, 5 matched. Open Map to switch between 2D and 3D. The geometry is illustrative, not generated by a live service.')}
const timeChanged=()=>{window.__app['cdr-local-workspace']?.close();if(scene&&sceneVisible())scene.closePopup();paint();};window.addEventListener(displayTimeChange,timeChanged);
mod.onTeardown(()=>{window.removeEventListener(displayTimeChange,timeChanged);dead=true;clearChart?.();if(scene)scene.destroy();closeScene();scenePanel.remove();for(const l of Object.values(layers)){map.remove(l);delete window.__esriLayers[l.title]}left.remove();right.remove();foot.remove()});mod.setController({demo,analysisSnapshot,loadParsedInput,validateCallInputs:nextAction=>validateCalls?.(nextAction)??{
  error:state.files.calls?'Call mappings are still loading. Try again in a moment.':'Complete step 1: choose a valid call spreadsheet.'
},towerReview,invalidateAnalysisInventory:invalidateInventory,subscribeAnalysis(listener){analysisListeners.add(listener);return ()=>analysisListeners.delete(listener);},timelineTimes:()=>state.times??emptyTimeline,applyTowerResult,applyJobResult,applyOptionalCallOutputs,jobGeometryCount,zoomToJobResults,setReviewMode,jobSnapshot:()=>({demo:!!state.demo,towersReady:!!currentInventory&&currentInventory===state.sets.sector,revision:caseRevision,rows:callInput,callOptions,sets:{...state.sets}}),loadResult,rebuild,review,openScene,closeScene,sceneVisible,announce,inspect:()=>({demo:!!state.demo,rows:state.rows.length,matched:state.rows.filter(r=>r.match).length,scene:!!scene?.ready,sceneGraphics:Object.fromEntries(sceneLayers.map(l=>[l.title,l.graphics.length])),graphics:Object.fromEntries(Object.entries(layers).map(([k,l])=>[k,l.graphics.length]))})});syncLabelVisibility();rebuild();
}
