import { additionalIdTypes, optionalCallFields } from './call-options.js';

const common = {
  id:['Combined cell ID',['SyntheticID','UNIQUEID','Cell ID']],
  site:['Tower ID',['Site ID','Tower ID','BEGSITE']],
  sector:['Sector ID',['Sector ID','BEGSECTOR']],
  network:['Switch / network',['SWITCH','Switch ID','BEGSWITCH','Network']]
};
export const mappingFields = {
  sites:{...common,
    x:['Longitude',['Longitude','Lon','X']],y:['Latitude',['Latitude','Lat','Y']],
    az:['Azimuth',['Azimuth','Azimuth Deg','Sector Azimuth','Bearing','Bearing Deg']],
    bw:['Beamwidth',['Beamwidth','Beamwidth Deg','Beamwidth Degrees','Sector Beamwidth','Sector Width','Full Beamwidth','Half Beamwidth']],
    rad:['Radius',['Radius','Radius Length','Radius Meters','Radius M','Radius KM','Radius MI','Radius Miles','Radius Kilometers','Sector Radius','Coverage Radius','Signal Distance']]
  },
  calls:{...common,
    time:['Call start timestamp',['EventTime','StartTime','DateTime','Timestamp','UTC']],
    sub:['Subscriber',['SubscriberID','Subscriber','Phone']],
    dest:['Destination',['Destination','CalledNumber','DialedNumber']],
    ...Object.fromEntries(optionalCallFields.map(([key,,label])=>[key,[label,({
      duration_field:['DurationSeconds','DurationSec','CallDurationSeconds'],end_time_field:['EndTime','EventEndTime'],
      location_x_field:['EstimatedX','EstimatedLongitude','LocationX'],location_y_field:['EstimatedY','EstimatedLatitude','LocationY'],
      start_timing_distance_field:['StartTimingDistance','StartTimingAdvanceDistance'],end_timing_distance_field:['EndTimingDistance','EndTimingAdvanceDistance']
    })[key]]])),
    ...Object.fromEntries(additionalIdTypes.map(([type,label])=>[`extra_${type}`,[`Additional ${label}`,[]]]))
  }
};
const base = Object.fromEntries(Object.entries(mappingFields).map(([kind,defs])=>[kind,Object.fromEntries(Object.entries(defs).map(([key,[,aliases]])=>[key,aliases]))]));
// Editable starter aliases only. No claim that any carrier uses a single official export format.
const starter = (id,name,sites,calls)=>({id,name,maps:Object.fromEntries(Object.entries({sites,calls}).map(([kind,overrides])=>[kind,Object.fromEntries(Object.entries(base[kind]).map(([key,aliases])=>[key,[...(overrides[key]||[]),...aliases]]))]))});
const builtins = [
  {id:'generic',name:'Generic CSV',maps:base},
  starter('att','AT&T (starter)',{
    id:['ECGI'],site:['eNodeB ID'],sector:['Sector Number'],az:['Antenna Azimuth']
  },{
    id:['First ECGI','Start ECGI'],site:['First eNodeB ID'],sector:['First Sector Number'],time:['Call Start Date Time'],sub:['Target Number'],dest:['Other Party Number'],extra_CELL_ID:['First Cell ID'],extra_LAC_ID:['First LAC']
  }),
  starter('tmobile','T-Mobile (starter)',{
    id:['Global Cell ID'],site:['Site Number'],sector:['Sector Number'],az:['Antenna Bearing']
  },{
    id:['Start Global Cell ID'],site:['Start Site Number'],sector:['Start Sector Number'],time:['Event Start UTC'],sub:['Target MSISDN'],dest:['Other Party MSISDN'],extra_LAC_ID:['Start LAC'],extra_CELL_ID:['Start Cell ID']
  }),
  starter('verizon','Verizon (starter)',{
    id:['Cell Sector ID'],site:['Cell Site Number'],sector:['Sector Number'],az:['Sector Bearing']
  },{
    id:['Start Cell Sector ID'],site:['Start Cell Site Number'],sector:['Start Sector Number'],time:['Origination Date Time'],sub:['Target MDN'],dest:['Dialed Digits'],extra_SWITCH_ID:['Start Switch ID']
  })
];
const storageKey='cell-phone-analysis.field-mappings.v1';
let memory;
export const builtinProfile=id=>builtins.find(p=>p.id===id);
export function loadMappings(){
  if(memory)return memory;
  try{
    const raw=JSON.parse(localStorage.getItem(storageKey)||'null');
    if(Array.isArray(raw?.profiles)&&raw?.preferred)return raw;
  }catch{}
  return {profiles:[],preferred:{sites:'',calls:''}};
}
export function saveMappings(value){
  try{localStorage.setItem(storageKey,JSON.stringify(value));memory=undefined;return true;}
  catch{memory=value;return false;}
}
export function mappingProfiles(state=loadMappings()){
  const replacements=new Map(state.profiles.map(p=>[p.id,p]));
  return [...builtins.map(p=>replacements.get(p.id)||p),...state.profiles.filter(p=>!builtinProfile(p.id))];
}
const normalized=value=>value.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

// A combined ID is an alternative to a tower/sector pair. Do not let
// one spreadsheet column stand in for two required inputs.
export function hasRequiredMapping(fields, required){
  const ids=fields.id?['id']:['site','sector'];
  const matched=[...ids,...required].map(key=>fields[key]);
  return matched.every(Boolean)&&new Set(matched).size===matched.length;
}

export function radiusUnitFromHeader(header=''){
  return ({radiusm:'METERS',radiusmeters:'METERS',radiuskm:'KILOMETERS',radiuskilometers:'KILOMETERS',radiusmi:'STATUTE_MILES',radiusmiles:'STATUTE_MILES'})[normalized(header)]||'';
}

export async function waitForMappingControls(selects){
  await customElements.whenDefined('calcite-select');
  await Promise.all(selects.map(el=>el.componentOnReady?.()));
}
function resolve(defs,headers){
  const result={};
  for(const [key,aliases] of Object.entries(defs||{})){
    for(const alias of aliases){
      const comparable=normalized(alias);if(!comparable)continue;
      const hits=headers.filter(h=>normalized(h)===comparable);
      if(hits.length===1){result[key]=hits[0];break;}
    }
  }
  return result;
}
export function detectMapping(kind,headers,state=loadMappings()){
  const profiles=mappingProfiles(state);
  const generic=profiles[0], genericMap=resolve(generic.maps[kind],headers);
  const preferred=profiles.find(p=>p.id===state.preferred[kind]);
  if(preferred){
    const fields=resolve(preferred.maps[kind],headers);
    return {fields,message:`Preferred profile: ${preferred.name} · ${Object.keys(fields).length} columns matched. Review before validating.`};
  }
  const scored=profiles.slice(1).map(profile=>{
    const fields=resolve(profile.maps[kind],headers);
    const distinctive=new Set(Object.entries(fields).filter(([key,value])=>genericMap[key]!==value&&!Object.values(genericMap).includes(value)).map(([,value])=>value));
    return {profile,fields,score:distinctive.size};
  }).filter(p=>p.score>0).sort((a,b)=>b.score-a.score);
  if(scored[0]?.score>=(builtinProfile(scored[0]?.profile.id)?2:1)&&scored[0].score!==(scored[1]?.score??0)){
    const {profile,fields}=scored[0];
    return {fields,message:`Suggested profile: ${profile.name} · ${Object.keys(fields).length} columns matched. Review before validating.`};
  }
  const suffix=scored.length>1&&scored[0].score===scored[1].score?' No clear profile match; choose a preferred profile in Settings if needed.':'';
  return {fields:genericMap,message:`${generic.name}: ${Object.keys(genericMap).length} columns matched. Review before validating.${suffix}`};
}
