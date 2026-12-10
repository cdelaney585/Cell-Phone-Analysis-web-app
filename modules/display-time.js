const storageKey='cell-phone-analysis.display-time-zone';
const systemZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
const validZone=zone=>{
  if(typeof zone!=='string'||!zone||/^[+-]/.test(zone))return false;
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
};
let preference='system', activeZone, display, parts, mapLabelTime;
try{const saved=localStorage.getItem(storageKey);if(validZone(saved))preference=saved;}catch{}
function refreshFormatters(){
  const zone=preference==='system'?systemZone():preference;
  if(zone===activeZone)return false;
  display=new Intl.DateTimeFormat(undefined,{timeZone:zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'shortOffset'});
  parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23',weekday:'short'});
  mapLabelTime=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  activeZone=zone;
  return true;
}
refreshFormatters();
export const timeZonePreference=()=>preference;
export const displayTimeZone=()=>activeZone;
export const displayTimeLabel=()=>preference==='system'?`System time (${activeZone})`:activeZone;
export const supportedTimeZones=()=>[...new Set([systemZone(),...(Intl.supportedValuesOf?.('timeZone')??[]),...(preference==='system'?[]:[preference])])].filter(zone=>zone!=='UTC').sort();
export const formatDisplayTime=ms=>Number.isFinite(ms)&&Math.abs(ms)<=8.64e15?display.format(ms):'—';
export function formatMapLabelTime(ms){
  if(!Number.isFinite(ms)||Math.abs(ms)>8.64e15)return '—';
  const {month,day,year,hour,minute,second}=Object.fromEntries(mapLabelTime.formatToParts(ms).map(({type,value})=>[type,value]));
  return `${month}/${day}/${year}, ${hour}:${minute}:${second}`;
}
export function displayWeekdayHour(ms){
  if(!Number.isFinite(ms)||Math.abs(ms)>8.64e15)return {};
  let weekday,hour;
  for(const part of parts.formatToParts(ms)){
    if(part.type==='weekday')weekday=part.value;
    if(part.type==='hour')hour=Number(part.value);
  }
  return {weekday,hour};
}
const wallFormatters=new Map();
const numericDate=/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?=\s|T)/i;
export function inferInputDateOrder(rows,fields){
  let monthFirst=false, dayFirst=false;
  for(const row of rows)for(const field of fields){
    const m=numericDate.exec(String(row[field]??'').trim());
    if(!m)continue;
    if(+m[1]>12&&+m[1]<=31&&+m[2]>=1&&+m[2]<=12)dayFirst=true;
    if(+m[2]>12&&+m[2]<=31&&+m[1]>=1&&+m[1]<=12)monthFirst=true;
  }
  return monthFirst===dayFirst?'':monthFirst?'mdy':'dmy';
}
// Read a wall-clock timestamp in the selected zone without browser locale guessing.
export function parseInputDateTime(raw,zone=displayTimeZone(),{dateOrder='',onAdjustment}={}){
  let value=String(raw??'').trim();
  const numeric=numericDate.exec(value);
  if(numeric){
    const [,a,b,year]=numeric;
    const order=dateOrder||(+a>12&&+b<=12?'dmy':+b>12&&+a<=12||+a===+b?'mdy':'');
    if(!order)return NaN;
    if(+a<=12&&+b<=12&&+a!==+b)onAdjustment?.('date-order');
    const [month,day]=order==='dmy'?[b,a]:[a,b];
    value=`${year}-${month}-${day}${value.slice(numeric[0].length)}`;
  }
  const m=/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?(?:\s*(AM|PM))?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i.exec(value);
  if(!m)return NaN;
  const [,year,month,day,h,minute,second='00',fraction='',meridiem,explicit]=m;
  if(meridiem&&(+h<1||+h>12))return NaN;
  const hour=String(meridiem?+h%12+(meridiem.toUpperCase()==='PM'?12:0):+h).padStart(2,'0');
  const offset=explicit&&/^(UTC|GMT)$/i.test(explicit)?'Z':explicit;
  const iso=`${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}T${hour}:${minute}:${second}.${fraction.slice(1).padEnd(3,'0').slice(0,3)}`;
  const wall=Date.parse(`${iso}Z`);
  if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,-1)!==iso)return NaN;
  if(offset)return Date.parse(`${iso}${offset}`);
  let format=wallFormatters.get(zone);
  if(!format){
    format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,timeZoneName:'longOffset'});
    wallFormatters.set(zone,format);
  }
  const offsetAt=ms=>{
    const name=format.formatToParts(ms).find(part=>part.type==='timeZoneName')?.value;
    if(name==='GMT')return 0;
    const match=/^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name??'');
    return match?(match[1]==='-'?-1:1)*(Number(match[2])*3600+Number(match[3])*60+Number(match[4]??0))*1000:NaN;
  };
  const span=36*3600000;
  const offsets=new Set([offsetAt(wall-span),offsetAt(wall),offsetAt(wall+span)]);
  const matches=[...offsets].filter(offset=>Number.isFinite(offset)&&offsetAt(wall-offset)===offset);
  if(matches.length===1)return wall-matches[0];
  if(matches.length>1&&onAdjustment){
    onAdjustment('repeated');
    return wall-Math.max(...matches);
  }
  // For an offset increase, interpret using the previous offset. This moves a
  // nonexistent wall time forward by exactly the size of the clock change.
  if(onAdjustment){
    const before=offsetAt(wall-span),after=offsetAt(wall+span);
    if(after>before&&offsetAt(wall-before)===after&&offsetAt(wall-after)===before){
      onAdjustment('skipped');
      return wall-before;
    }
  }
  return NaN;
}
export const inputDateTimeHint='Check the mapped column and timestamp. Under Call timing, set Numeric date order to match your CSV, or use YYYY-MM-DD HH:mm:ss in the CSV.';
export const displayTimeChange='cdr-display-time-change';
export function setTimeZonePreference(value){
  if(value!=='system'&&!validZone(value))return false;
  if(value===preference)return true;
  preference=value;
  try{if(value==='system')localStorage.removeItem(storageKey);else localStorage.setItem(storageKey,value);}catch{}
  refreshFormatters();
  window.dispatchEvent(new Event(displayTimeChange));
  return true;
}
export function refreshSystemTimeZone(){
  if(preference==='system'&&refreshFormatters())window.dispatchEvent(new Event(displayTimeChange));
}
