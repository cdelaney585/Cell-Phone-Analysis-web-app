const storageKey='cell-phone-analysis.display-time-zone';
const systemZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
const validZone=zone=>{
  if(typeof zone!=='string'||!zone||/^[+-]/.test(zone))return false;
  try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
};
let preference='system', activeZone, display, parts;
try{const saved=localStorage.getItem(storageKey);if(validZone(saved))preference=saved;}catch{}
function refreshFormatters(){
  const zone=preference==='system'?systemZone():preference;
  if(zone===activeZone)return false;
  display=new Intl.DateTimeFormat(undefined,{timeZone:zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'shortOffset'});
  parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23',weekday:'short'});
  activeZone=zone;
  return true;
}
refreshFormatters();
export const timeZonePreference=()=>preference;
export const displayTimeZone=()=>activeZone;
export const displayTimeLabel=()=>preference==='system'?`System time (${activeZone})`:activeZone;
export const supportedTimeZones=()=>[...new Set([systemZone(),...(Intl.supportedValuesOf?.('timeZone')??[]),...(preference==='system'?[]:[preference])])].filter(zone=>zone!=='UTC').sort();
export const formatDisplayTime=ms=>Number.isFinite(ms)&&Math.abs(ms)<=8.64e15?display.format(ms):'—';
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
// Read an ISO wall-clock timestamp in the configured zone, never the browser's
// implicit Date.parse zone. Require an explicit offset for skipped/repeated times.
export function parseInputDateTime(raw,zone=displayTimeZone()){
  const value=String(raw??'').trim();
  const m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(value);
  if(!m)return NaN;
  const [,year,month,day,hour,minute,second='00',fraction='',offset]=m;
  const iso=`${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.slice(1).padEnd(3,'0').slice(0,3)}`;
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
  return matches.length===1?wall-matches[0]:NaN;
}
export const inputDateTimeHint='Use YYYY-MM-DD HH:mm[:ss]. Include a UTC offset for times that are skipped or repeated when clocks change.';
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
