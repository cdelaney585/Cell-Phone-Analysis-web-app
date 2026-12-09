import { markMissing } from './missing-parameters.js';
import { inputDateTimeHint, parseInputDateTime } from './display-time.js';

export const additionalIdTypes = [
  ['UNIQUE_ID','Unique ID'], ['SITE_ID','Site ID'], ['SECTOR_ID','Sector ID'],
  ['SWITCH_ID','Switch ID'], ['LAC_ID','LAC ID'], ['CASCADE_ID','Cascade ID'], ['CELL_ID','Cell ID']
];

export const optionalCallFields = [
  ['duration_field','DurationSeconds','Duration (seconds)','Double'],
  ['end_time_field','EndTime','Call end timestamp','Date'],
  ['location_x_field','EstimatedX','Estimated location X','Double'],
  ['location_y_field','EstimatedY','Estimated location Y','Double'],
  ['start_timing_distance_field','StartTimingDistance','Start timing advance distance','Double'],
  ['end_timing_distance_field','EndTimingDistance','End timing advance distance','Double']
];

export const distanceUnits = [
  ['Kilometers','esriKilometers'], ['Meters','esriMeters'], ['Statute Miles','esriMiles'],
  ['International Yards','esriYards'], ['International Feet','esriFeet'],
  ['US Survey Miles','esriUSSurveyMiles'], ['US Survey Yards','esriUSSurveyYards'], ['US Survey Feet','esriUSSurveyFeet']
];
const radioUnits = ['3G','4G LTE','5G'];
const bandTypes = [...radioUnits,'Custom'];
const standardUnits = distanceUnits.map(([label])=>label);
export function readOptionalCallValues(record, row, {columns={},ids={},inputTimeZone,timestampOptions}={}) {
  const extra={};
  for(const [key,name,label,type] of optionalCallFields){
    if(!columns[key])continue;
    const raw=record[columns[key]];
    if(!raw){extra[name]=null;continue;}
    const value=type==='Date'?parseInputDateTime(raw,inputTimeZone,timestampOptions):Number(raw);
    if(type==='Date'&&!Number.isFinite(value))throw Error(`CSV row ${row}: invalid or ambiguous ${label.toLowerCase()}. ${inputDateTimeHint}`);
    if(!Number.isFinite(value)||(/duration|timing_distance/.test(key)&&value<0)){
      const expected=/duration|timing_distance/.test(key)?'a nonnegative number':'a number';
      throw Error(`CSV row ${row}: ${label} must be ${expected}.`);
    }
    extra[name]=value;
  }
  if((extra.EstimatedX==null)!==(extra.EstimatedY==null))throw Error(`CSV row ${row}: supply both estimated location coordinates or leave both blank.`);
  for(const [type,label] of additionalIdTypes){
    if(!ids[type])continue;
    const value=record[ids[type]]||null;
    if(value?.length>255)throw Error(`CSV row ${row}: additional ${label} exceeds 255 characters.`);
    extra[`Extra_${type}`]=value;
  }
  return extra;
}

// Keep the form and the request in sync: inactive controls do not contribute values.
export function callOptionParameters({columns={},convertUtc=false,wkid='4326',unit='',band='',width='',widthUnit='esriMeters'}={}) {
  const p={convert_utc:convertUtc};
  const x=Boolean(columns.location_x_field),y=Boolean(columns.location_y_field);
  if(x!==y)throw Error('Map both estimated location columns or leave both unused.');
  if(x){
    const n=Number(wkid);
    if(!Number.isSafeInteger(n)||n<=0)throw Error('Enter a positive integer WKID for estimated locations.');
    p.location_coordinate_system={wkid:n};
  }
  if(columns.start_timing_distance_field||columns.end_timing_distance_field){
    if(unit){
      if(![...standardUnits,...radioUnits].includes(unit))throw Error('Choose a supported timing advance unit.');
      p.timing_advance_unit=unit;
    }
    if(!radioUnits.includes(unit)&&band){
      if(!bandTypes.includes(band))throw Error('Choose a supported timing advance band width type.');
      p.timing_band_width_type=band;
      if(band==='Custom'){
        const distance=Number(width);
        if(!Number.isFinite(distance)||distance<=0||!distanceUnits.some(([,value])=>value===widthUnit))throw Error('Enter a positive custom band width and choose its unit.');
        p.timing_band_width={distance,units:widthUnit};
      }
    }
  }
  return p;
}

export function buildCallOptions(parent, headers, defaults={}) {
  const add=(tag,text,container)=>{
    const el=document.createElement(tag);if(text)el.textContent=text;container.append(el);return el;
  };
  const group=(name,desc)=>{const fs=add('fieldset','',parent);add('legend',name,fs);if(desc)add('small',desc,fs);return fs;};
  const select=(group,label,items,value='')=>{
    const control=add('select','',add('label',label,group));
    control.setAttribute('aria-label',label);
    for(const [key,caption] of items)add('option',caption,control).value=key;
    control.value=value;
    return control;
  };
  const input=(group,label,type,value='')=>{
    const control=add('input','',add('label',label,group));control.type=type;control.value=value;return control;
  };
  const column=(group,label,key)=>select(group,label,[['','Not used'],...headers.map(h=>[h,h])],defaults[key]||'');
  const idGroup=group('Additional cell-sector IDs','These columns are separate from the primary cell ID used to match the tower records.');
  const ids=Object.fromEntries(additionalIdTypes.map(([key,label])=>[key,column(idGroup,label,`extra_${key}`)]));
  const time=group('Call timing','Offset-free timestamps use the app time zone. Repeated clock times use the first occurrence; skipped times move forward by the clock change. An explicit offset overrides both.');
  const dateOrder=select(time,'Numeric date order',[['','Auto-detect from the CSV'],['mdy','Month / Day / Year'],['dmy','Day / Month / Year']]);
  const coords=group('Provider-estimated location','Use the coordinate system of the CSV values, not the map.');
  const timing=group('Timing advance');
  const sections=[time,time,coords,coords,timing,timing];
  const columns=Object.fromEntries(optionalCallFields.map(([key,,label],i)=>[key,column(sections[i],label,key)]));
  const utcLabel=add('label','Convert UTC to the ArcGIS server’s local time',time);
  const utc=add('input','',utcLabel);utc.type='checkbox';utcLabel.prepend(utc);
  const wkid=input(coords,'Estimated location coordinate system (WKID)','number','4326');wkid.min='1';wkid.step='1';
  const unit=select(timing,'Timing advance distance unit',[['','Service default (US Survey Miles)'],...[...standardUnits,...radioUnits].map(v=>[v,v])]);
  const band=select(timing,'Timing advance band width type',[['','Service default (4G LTE)'],...bandTypes.map(v=>[v,v])]);
  const width=input(timing,'Custom band total width','number');width.min='0';width.step='any';
  const widthUnit=select(timing,'Custom band width unit',distanceUnits.map(([label,value])=>[value,label]),'esriMeters');
  const sync=()=>{
    const x=columns.location_x_field,y=columns.location_y_field;
    markMissing(x,!!y.value);
    markMissing(y,!!x.value);
    wkid.parentElement.hidden=!(x.value&&y.value);
    markMissing(wkid,!wkid.parentElement.hidden);
    unit.parentElement.hidden=!(columns.start_timing_distance_field.value||columns.end_timing_distance_field.value);
    band.parentElement.hidden=unit.parentElement.hidden||radioUnits.includes(unit.value);
    width.parentElement.hidden=widthUnit.parentElement.hidden=band.parentElement.hidden||band.value!=='Custom';
    markMissing(width,!width.parentElement.hidden);
    markMissing(widthUnit,!widthUnit.parentElement.hidden);
  };
  parent.addEventListener('input',sync);
  parent.addEventListener('change',sync);
  sync();
  const values=controls=>Object.fromEntries(Object.entries(controls).map(([key,el])=>[key,el.value]));
  return ()=>({columns:values(columns),ids:values(ids),dateOrder:dateOrder.value,convertUtc:utc.checked,wkid:wkid.value,unit:unit.value,band:band.value,width:width.value,widthUnit:widthUnit.value});
}
