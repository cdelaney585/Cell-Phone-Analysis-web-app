import { parameterHelp, mappingMeaning } from './parameter-help.js';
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

// The input unit is a task choice label; custom width is a separate REST GPLinearUnit.
export const distanceUnits = [
  ['Kilometers','esriKilometers'], ['Meters','esriMeters'], ['Statute Miles','esriIntMiles'],
  ['International Yards','esriIntYards'], ['International Feet','esriIntFeet'],
  ['US Survey Miles','esriMiles'], ['US Survey Yards','esriYards'], ['US Survey Feet','esriFeet']
];
const radioUnits = ['3G','4G LTE','5G'];
const bandTypes = [...radioUnits,'Custom'];
const standardUnits = distanceUnits.map(([label])=>label);
const timingFields = ['start_timing_distance_field','end_timing_distance_field'];
// Either endpoint is independently optional. Both, if mapped, use one input unit.
export const hasTimingAdvanceFields = (fields={})=>timingFields.some(key=>Boolean(fields[key]));
const parseTimingNumber = raw=>{
  const text=String(raw??'').trim();
  if(!text)return null;
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)?Number(text):NaN;
};
export function readOptionalCallValues(record, row, {columns={},ids={},inputTimeZone,timestampOptions,worksheet}={}) {
  const prefix=`${worksheet ? `Worksheet ${worksheet}` : 'CSV'} row ${row}:`;
  const extra={};
  for(const [key,name,label,type] of optionalCallFields){
    if(!columns[key])continue;
    const raw=record[columns[key]];
    const timing=timingFields.includes(key);
    if(timing){
      const value=parseTimingNumber(raw);
      if(value!==null&&(!Number.isFinite(value)||value<0))throw Error(`${prefix} ${label} must be a nonnegative number or blank.`);
      extra[name]=value;
      continue;
    }
    if(!raw){extra[name]=null;continue;}
    const value=type==='Date'?parseInputDateTime(raw,inputTimeZone,timestampOptions):Number(raw);
    if(type==='Date'&&!Number.isFinite(value))throw Error(`${prefix} invalid or ambiguous ${label.toLowerCase()}. ${inputDateTimeHint}`);
    if(!Number.isFinite(value)||(key==='duration_field'&&value<0)){
      const expected=key==='duration_field'?'a nonnegative number':'a number';
      throw Error(`${prefix} ${label} must be ${expected}.`);
    }
    extra[name]=value;
  }
  if((extra.EstimatedX==null)!==(extra.EstimatedY==null))throw Error(`${prefix} enter both estimated coordinates or leave both blank.`);
  for(const [type,label] of additionalIdTypes){
    if(!ids[type])continue;
    const value=record[ids[type]]||null;
    if(value?.length>255)throw Error(`${prefix} additional ${label} exceeds 255 characters.`);
    extra[`Extra_${type}`]=value;
  }
  return extra;
}

// Keep the form and the request in sync: inactive controls do not contribute values.
export function callOptionParameters({columns={},convertUtc=false,wkid='4326',unit='',band='',width='',widthUnit=''}={}) {
  const p={convert_utc:convertUtc};
  const x=Boolean(columns.location_x_field),y=Boolean(columns.location_y_field);
  if(x!==y)throw Error('Map both estimated X and Y columns or leave both unmapped.');
  if(x){
    const n=Number(wkid);
    if(!Number.isSafeInteger(n)||n<=0)throw Error('Enter a positive whole-number WKID for the estimated coordinates.');
    p.location_coordinate_system={wkid:n};
  }
  if(hasTimingAdvanceFields(columns)){
    // The tool has a default, but the CSV mapping does not establish the source unit.
    if(![...standardUnits,...radioUnits].includes(unit))throw Error('Choose the source timing advance unit for the mapped column(s).');
    p.timing_advance_unit=unit;
    if(standardUnits.includes(unit)&&band){
      if(!bandTypes.includes(band))throw Error('Choose a supported timing advance band width type.');
      p.timing_band_width_type=band;
      if(band==='Custom'){
        const distance=parseTimingNumber(width);
        if(!Number.isFinite(distance)||distance<=0||!distanceUnits.some(([,value])=>value===widthUnit))throw Error('Enter a custom band width greater than 0 and select a supported unit.');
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
  const column=(group,label,key)=>parameterHelp(select(group,label,[['','Not used'],...headers.map(h=>[h,h])],defaults[key]||''), mappingMeaning(key));
  const idGroup=group('Additional cell-sector IDs','These IDs do not replace the primary cell ID used to match towers.');
  const ids=Object.fromEntries(additionalIdTypes.map(([key,label])=>[key,column(idGroup,label,`extra_${key}`)]));
  const time=group('Call timing','Without a UTC offset, the app uses its time zone. It picks the earlier occurrence of repeated times and shifts skipped times forward by the size of the clock change.');
  const dateOrder=select(time,'Numeric date order',[['','Auto-detect from the spreadsheet'],['mdy','Month / Day / Year'],['dmy','Day / Month / Year']]);
  const coords=group('Provider-estimated location','Use the coordinate system of the source spreadsheet, not the map.');
  const timing=group('Timing advance','Map either endpoint or both. If both are mapped, the source columns must use the same unit. Leave unknown values blank; do not substitute zero.');
  const sections=[time,time,coords,coords,timing,timing];
  const columns=Object.fromEntries(optionalCallFields.map(([key,,label],i)=>[key,column(sections[i],label,key)]));
  const utcLabel=add('label','Convert UTC to the ArcGIS server’s local time',time);
  const utc=add('input','',utcLabel);utc.type='checkbox';utcLabel.prepend(utc);
  const wkid=input(coords,'Estimated location coordinate system (WKID)','number','4326');wkid.min='1';wkid.step='1';
  const unit=select(timing,'Timing advance distance unit',[['','Select source unit'],...[...standardUnits,...radioUnits].map(v=>[v,v])]);
  const band=select(timing,'Timing advance band width type',[['','Service default'],...bandTypes.map(v=>[v,v])]);
  const width=input(timing,'Custom band total width','number');width.min='0';width.step='any';
  const widthUnit=select(timing,'Custom band width unit',[['','Select width unit'],...distanceUnits.map(([label,value])=>[value,label])]);
  parameterHelp(dateOrder,'The order of the month and day in numeric dates, such as 04/05/2025. Choose explicitly if the dates could be read either way.');
  parameterHelp(utc,'Tells the call-matching service whether to convert UTC timestamps to the ArcGIS server’s local time. This is separate from the app’s display time zone.');
  parameterHelp(wkid,'The ArcGIS coordinate system ID for the provider’s X and Y values. Use the ID for the source coordinates, not the map.');
  parameterHelp(unit,'How the service interprets the timing advance values: as distances in a named unit or as radio timing values for 3G, 4G LTE, or 5G.');
  parameterHelp(band,'The standard or custom rule used to set the thickness of the modeled timing advance band.');
  parameterHelp(width,'The total thickness of the custom timing advance band from its inner edge to its outer edge.');
  parameterHelp(widthUnit,'The distance unit for the custom band thickness, which can differ from the input timing advance unit.');
  const sync=()=>{
    const x=columns.location_x_field,y=columns.location_y_field;
    markMissing(x,!!y.value);
    markMissing(y,!!x.value);
    wkid.parentElement.hidden=!(x.value&&y.value);
    markMissing(wkid,!wkid.parentElement.hidden);
    unit.parentElement.hidden=!timingFields.some(key=>columns[key].value);
    markMissing(unit,!unit.parentElement.hidden);
    band.parentElement.hidden=unit.parentElement.hidden||!standardUnits.includes(unit.value);
    width.parentElement.hidden=widthUnit.parentElement.hidden=band.parentElement.hidden||band.value!=='Custom';
    markMissing(width,!width.parentElement.hidden);
    markMissing(widthUnit,!widthUnit.parentElement.hidden);
  };
  parent.addEventListener('input',sync);
  parent.addEventListener('change',sync);
  sync();
  const values=controls=>Object.fromEntries(Object.entries(controls).map(([key,el])=>[key,el.value]));
  return ()=>{
    sync();
    return {columns:values(columns),ids:values(ids),dateOrder:dateOrder.value,convertUtc:utc.checked,wkid:wkid.value,unit:unit.value,band:band.value,width:width.value,widthUnit:widthUnit.value};
  };
}
