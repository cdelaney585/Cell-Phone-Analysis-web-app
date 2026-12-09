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
