import { parameterHelp, mappingMeaning } from './parameter-help.js';
import { DEFAULT_OUTPUT_WKID } from './gp-workflow.js';
import { recordSessionAction } from './session-log.js';
import { detectMapping, radiusUnitFromHeader, waitForMappingControls } from './field-mappings.js';
import { sourceSectorId } from './source-identifiers.js';
import { collectTowerDefinitions } from './cdr-combined-tabular-source.js';

import { markMissing, markMissingIds, missingParameterWarning } from './missing-parameters.js';

export async function install(id, config) {
const m=window.__prowork.module(id);const group=document.getElementById('workflow-sites'), box=group?.querySelector('input[type=file]')?.parentElement;if(!box)throw Error('Tower import panel is not ready.');const mk=(tag,t,p)=>{const e=document.createElement(tag);if(t!=null)e.textContent=t;p?.append(e);return e};const gap='var(--app-space-tight, 8px)', fg='var(--calcite-color-foreground-1)';const info=mk('p','Include azimuth, beamwidth, and radius in the tower spreadsheet, or enter missing values after selecting the file.',null);info.style.cssText='margin:0;font-size:12px;line-height:1.45;color:var(--calcite-color-text-2)';box.after(info);let activeForm, removeUI=()=>{}, controls;const labels=()=>group.querySelector('[data-tower-column-form]');
function notice(p){const n=mk('calcite-notice',null,p);n.open=false;n.scale='s';const msg=mk('span',null,n);msg.slot='message';return (text,error=false)=>{msg.textContent=text;n.kind=error?'danger':'info';n.open=!!text}}
const units=[['Meters','METERS'],['Kilometers','KILOMETERS'],['Statute miles','STATUTE_MILES'],['International yards','INTERNATIONAL_YARDS'],['International feet','INTERNATIONAL_FEET'],['US survey miles','MILES'],['US survey yards','YARDS'],['US survey feet','FEET']];const clean=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');const defs=[['az','Azimuth (° clockwise from north)','0 to 360°'],['bw','Beamwidth (°)','Greater than 0, up to 360° full width'],['rad','Radius','Greater than 0']];
function select(p,label,values,chosen=''){const l=mk('calcite-label',label,p),s=mk('calcite-select',null,l);s.scale='s';for(const [txt,val] of values){const o=mk('calcite-option',txt,s);o.value=val;o.selected=val===chosen}return s}
function setup(form){const source=form?.towerSource, raw=source?.table;if(!raw||form!==labels())return;const mapFields=[...form.querySelectorAll(':scope > calcite-label calcite-select')];if(mapFields.length!==7)return;const host=mk('div');host.dataset.coverageMapping='';host.style.cssText=`display:grid;gap:${gap};padding:10px;background:${fg};border:1px solid var(--calcite-color-border-2);border-radius:4px`;const h=mk('strong','Sector coverage',host);h.style.fontSize='13px';const hint=mk('div','For each field, use a spreadsheet column, enter one value for all rows, or enter one value for blanks only. Manual values are modeling assumptions, not measured coverage.',host);hint.style.cssText='font-size:12px;line-height:1.45';const originalAz=mapFields[6],oldAz=originalAz.closest('calcite-label');oldAz.hidden=true;const detected=form.mappingDetection?.fields??detectMapping('sites',raw.h).fields;const values={};for(const [id,title,note] of defs){const g=mk('div',null,host);g.style.cssText='padding-top:8px;border-top:1px solid var(--calcite-color-border-3)';mk('strong',title,g).style.fontSize='12px';const field=detected[id]||'';const source=select(g,'Source',[['spreadsheet column','column'],['spreadsheet column + manual value for blanks','fallback'],['Manual value for all rows','manual']],field?'column':'manual');const cols=select(g,'spreadsheet column',[['Select a column',''],...raw.h.map(k=>[k,k])],field);const l=mk('calcite-label','Manual value',g), manual=mk('calcite-input-number',null,l);manual.scale='s';manual.step='any';manual.placeholder=note;manual.setAttribute('aria-label',`${title} manual value`);parameterHelp(source,`Where ${title} comes from: the spreadsheet, a manual value for every row, or a manual value only where the spreadsheet is blank.`);parameterHelp(cols,`Select the spreadsheet column to read. ${mappingMeaning(id)}`);parameterHelp(manual,`${mappingMeaning(id)} This value applies to all rows or just blanks, depending on Source.`);values[id]={source,cols,l,manual};const visibility=()=>{cols.closest('calcite-label').hidden=source.value==='manual';l.hidden=source.value==='column'};source.addEventListener('calciteSelectChange',visibility);visibility()}
const beam=select(host,'Beamwidth format',[['Full beamwidth','full'],['Half beamwidth','half']],clean(detected.bw||'')==='halfbeamwidth'?'half':'full');const radiusUnit=radiusUnitFromHeader(detected.rad);const u=select(host,'Radius unit (column and manual values)',[['Select a unit',''],...units],radiusUnit);parameterHelp(beam,'Whether input beamwidth values describe the entire sector angle or the angle from the centerline to one edge. Half-width values are doubled.');parameterHelp(u,'The distance unit for both spreadsheet and manual radius values.');const foot=mk('div',null,host);foot.style.cssText='display:grid;gap:6px';const report=notice(foot);const preview=mk('div',null,foot);preview.style.cssText='display:grid;gap:4px;font-size:12px;line-height:1.4';const copy=mk('calcite-button','Copy tower job inputs',foot);copy.appearance='outline';copy.scale='s';copy.iconStart='copy';copy.disabled=true;const guide=mk('div','Use these inputs in your ArcGIS tower job. Changes do not update existing results.',foot);guide.style.cssText='font-size:12px;color:var(--calcite-color-text-2)';form.append(host);
let result=null, ready=false;
const parameters=form.closest('details'),summary=parameters.querySelector('summary'),summaryLabel=summary.textContent;
const resetPreview=()=>{
  result=null;summary.textContent=summaryLabel;copy.disabled=true;preview.replaceChildren();report('');
};
const cleanResult=()=>{
  const wasValidated=!!result;
  resetPreview();
  if(wasValidated)window.__app['cdr-workspace'].invalidateAnalysisInventory();
};
const onEdit=()=>{resetPreview();if(!window.__app['cdr-workspace'].jobSnapshot().demo)window.__app['cdr-workspace'].invalidateAnalysisInventory();window.__app['pages-tower-job']?.inputsChanged();};
const editEvents=['calciteSelectChange','calciteInputNumberInput','calciteInputNumberChange'];
for(const type of editEvents)form.addEventListener(type,onEdit);
function validate(nextAction){
  if(!ready)return {error:'Tower columns are still loading. Try again in a moment.'};
  resetPreview();
  const fail=error=>{report(error,true);recordSessionAction('Towers','Validation did not pass');return {error};};
  syncMissing();
  const warning=missingParameterWarning(form,nextAction);
  if(warning)return fail(warning);
  try{
    const keyFields=mapFields.slice(0,6).map(control=>control.value);
    const check=(s,min,max,canZero)=>{const n=Number(s);return String(s).trim()&&Number.isFinite(n)&&(canZero?n>=min:n>min)&&n<=max?n:NaN};
    const {features,duplicates}=collectTowerDefinitions(raw,(record,row)=>{
      const [id,site,sector,network,x,y]=keyFields.map(k=>record[k]||'');
      let uid;try{uid=sourceSectorId(id,network,site,sector)}catch(error){throw Error(`Row ${row}: ${error.message}`)}
      if(!uid)throw Error(`Row ${row}: map a combined cell ID or both tower and sector IDs.`);
      const lon=Number(x),lat=Number(y);
      if(!x||!y||!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)throw Error(`Row ${row}: longitude must be −180 to 180 and latitude −90 to 90.`);
      const get=(k,label,max,zero)=>{
        const s=values[k],mode=s.source.value,rawVal=record[s.cols.value]||'',manual=mode==='manual'||(mode==='fallback'&&!rawVal);
        const str=manual?s.manual.value:rawVal,n=check(str??'',0,max,zero);
        if(!Number.isFinite(n))throw Error(`Row ${row}: ${label} ${zero?'must be between 0 and 360':Number.isFinite(max)?`must be greater than 0 and at most ${max}`:'must be greater than 0'}. ${manual?'Enter a valid manual value.':'Check the spreadsheet column, or use a manual value for blanks.'}`);
        return [n,manual];
      };
      const az=get('az','azimuth',360,true),bw=get('bw','beamwidth',beam.value==='half'?180:360,false),rad=get('rad','radius',Infinity,false);
      // 360° and 0° are the same bearing; preserve standalone job inputs.
      const azimuth=source.combined&&az[0]===360?0:az[0];
      return {SyntheticID:uid,Longitude:lon,Latitude:lat,Azimuth:azimuth,Beamwidth:bw[0]*(beam.value==='half'?2:1),Radius:rad[0],ManualAzimuth:az[1]?1:0,ManualBeamwidth:bw[1]?1:0,ManualRadius:rad[1]?1:0};
    },source.combined);
    const manualCount={az:0,bw:0,rad:0};
    for(const {attributes:a} of features){manualCount.az+=a.ManualAzimuth;manualCount.bw+=a.ManualBeamwidth;manualCount.rad+=a.ManualRadius;}
    const field=(name,type='esriFieldTypeDouble',length)=>({name,alias:name,type,...(length?{length}:{})});
    const fields=[field('OBJECTID','esriFieldTypeOID'),field('SyntheticID','esriFieldTypeString',features.reduce((max,f)=>Math.max(max,f.attributes.SyntheticID.length),255)),...['Longitude','Latitude','Azimuth','Beamwidth','Radius'].map(k=>field(k)),...['ManualAzimuth','ManualBeamwidth','ManualRadius'].map(k=>field(k,'esriFieldTypeSmallInteger'))];
    const f=k=>fields.find(x=>x.name===k);
    const input={in_table:{objectIdFieldName:'OBJECTID',fields,features},id_fields:[['UNIQUE_ID',f('SyntheticID')]],x_field:f('Longitude'),y_field:f('Latitude'),in_coordinate_system:{wkid:4326},azimuth_field:f('Azimuth'),beamwidth_field:f('Beamwidth'),beamwidth_type:'FULL_BEAMWIDTH',radius_field:f('Radius'),radius_unit:units.find(x=>x[1]===u.value)?.[0]};
    const unitName=units.find(x=>x[1]===u.value)?.[0];mk('strong',`Preview · ${Math.min(4,features.length)} of ${features.length}`,preview);for(const {attributes:a} of features.slice(0,4)){const e=mk('div',`${a.SyntheticID} · ${a.Azimuth}° azimuth · ${a.Beamwidth}° full width · ${a.Radius} ${unitName.toLowerCase()}`,preview);e.style.overflowWrap='anywhere'}mk('div',`Rows using manual values: azimuth ${manualCount.az}, beamwidth ${manualCount.bw}, radius ${manualCount.rad}.`,preview);summary.textContent=`${summaryLabel} · ${features.length.toLocaleString()} validated`;
    const collapsed=duplicates?` Collapsed ${duplicates.toLocaleString()} identical tower ${duplicates===1?'definition':'definitions'} from ${raw.rows.length.toLocaleString()} source rows. Call rows are not deduplicated.`:'';
    report(`${features.length.toLocaleString()} tower sector ${features.length===1?'row':'rows'} validated.${collapsed}`);
    result=input;copy.disabled=false;
    recordSessionAction('Towers','Validation succeeded');
    return {input};
  }catch(err){return fail(err.message);}
}
copy.addEventListener('click',async()=>{if(!result)return;const wkid=window.__app['pages-tower-job']?.outputWkid?.()??DEFAULT_OUTPUT_WKID;if(!Number.isSafeInteger(wkid)||wkid<=0){report('Enter a projected output WKID before copying.',true);return}try{await navigator.clipboard.writeText(JSON.stringify({...result,out_coordinate_system:{wkid}},null,2));report(`Tower job inputs copied with output WKID ${wkid}.`)}catch{report('Could not copy tower job inputs. Check browser clipboard permissions.',true)}});
controls={validate,getInputs:()=>result,invalidate:cleanResult};
removeUI=()=>{cleanResult();controls=undefined;host.remove();oldAz.hidden=false;for(const type of editEvents)form.removeEventListener(type,onEdit);};
const syncMissing=()=>{
  markMissingIds(...mapFields.slice(0,3));
  for(const control of mapFields.slice(4,6))markMissing(control);
  markMissing(u);
  markMissing(beam);
  for(const [key] of defs){
    const {source,cols,manual}=values[key];
    const mode=source.value, index=raw.h.indexOf(cols.value);
    markMissing(source);
    markMissing(cols,mode==='column'||mode==='fallback');
    markMissing(manual,mode==='manual'||(mode==='fallback'&&index>=0&&raw.rows.some(row=>!row[cols.value])));
  }
};
for(const type of ['calciteSelectChange','calciteInputNumberInput','calciteInputNumberChange'])host.addEventListener(type,syncMissing);
return waitForMappingControls([...mapFields,...host.querySelectorAll('calcite-select')]).then(()=>{
    if(form!==activeForm||!host.isConnected)return;
    ready=true;
    syncMissing();
});
}

function clearSource(){
  activeForm=undefined;removeUI();removeUI=()=>{};
  window.__app['pages-tower-job']?.inputsChanged();
}
function setSource(form){
  if(form===activeForm)return;
  clearSource();activeForm=form;
  if(form)return setup(form);
}
setSource(labels()||undefined);
m.onTeardown(()=>{clearSource();info.remove();});
m.setController({
  setSource,clearSource,
  validate:nextAction=>controls?.validate(nextAction)??{error:labels()?'Tower columns are still loading. Try again in a moment.':'Complete step 1: choose a tower spreadsheet.'},
  getInputs:()=>controls?.getInputs(),
  invalidate:()=>controls?.invalidate()
});
}
