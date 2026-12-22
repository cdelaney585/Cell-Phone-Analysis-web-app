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
    sub:['Subscriber',['SubscriberPhone','SubscriberID','Subscriber','Phone']],
    dest:['Destination',['DestinationPhone','Destination','CalledNumber']],
    direction:['Direction (optional)',['Direction','Call Direction']],
    ...Object.fromEntries(optionalCallFields.map(([key,,label])=>[key,[label,({
      duration_field:['DurationSeconds','DurationSec','CallDurationSeconds'],end_time_field:['EndTime','EventEndTime'],
      location_x_field:['EstimatedX','EstimatedLongitude','LocationX'],location_y_field:['EstimatedY','EstimatedLatitude','LocationY'],
      start_timing_distance_field:['StartTimingDistance','StartTimingAdvanceDistance'],end_timing_distance_field:['EndTimingDistance','EndTimingAdvanceDistance']
    })[key]]])),
    ...Object.fromEntries(additionalIdTypes.map(([type,label])=>[`extra_${type}`,[`Additional ${label}`,[]]]))
  }
};
const base = Object.fromEntries(Object.entries(mappingFields).map(([kind,defs])=>[kind,Object.fromEntries(Object.entries(defs).map(([key,[,aliases]])=>[key,aliases]))]));
// Report-family starters are opt-in. They expect staged keys, not raw
// carrier identifiers: the app cannot validate a carrier's join from headers alone.
const stagedSites={id:['antenna_key'],site:[],sector:[],network:[],x:['longitude'],y:['latitude'],az:['azimuth_deg'],bw:['beamwidth_deg'],rad:['radius']};
const stagedCalls={id:['first_antenna_key','antenna_key'],site:[],sector:[],network:[],sub:['subscriber_phone'],dest:['destination_phone'],time:['start_time'],duration_field:['duration_seconds'],end_time_field:['end_time'],extra_UNIQUE_ID:['last_antenna_key']};
const starter=(id,name,sites={},calls={})=>({id,name,maps:{sites:{...stagedSites,...sites},calls:{...Object.fromEntries(Object.entries(base.calls).map(([key])=>[key,[]])),...stagedCalls,...calls}}});
const builtins = [
  {id:'generic',name:'Generic CSV',maps:base},
  starter('normalized','Normalized antenna keys'),
  starter('att','AT&T — legacy CAST / SCAMP (2019)',{
    az:['azimuth_deg','Sector_Orientation'],bw:['beamwidth_deg','Horizontal_Beamwidth']
  },{extra_UNIQUE_ID:[]}),
  starter('verizon','Verizon — legacy CDR with cell sites (2019)',{}, {
    time:['start_time','Seizure Dt Tm'],sub:['subscriber_phone','Mobile Directory Number','MDN'],duration_field:['duration_seconds','Seizure Duration']
  }),
  starter('tmobile','T-Mobile — legacy Mediation (2019)',{
    x:['longitude','Lon_decimal'],y:['latitude','Lat_decimal'],az:['azimuth_deg','Orientation'],bw:['beamwidth_deg','horiz_bw']
  }),
  starter('tmobile-lte','T-Mobile — LTE Mediation (2019)',{az:['azimuth_deg','Azimuth']}),
  starter('sprint-legacy','Sprint — legacy voice (2019)',{az:['azimuth_deg','Azimuth']}, {
    duration_field:['duration_seconds','DURATION (SEC)']
  }),
  starter('uscellular-legacy','U.S. Cellular — legacy voice (2019)',{az:['azimuth_deg','SECTOR AZIMUTH']},{extra_UNIQUE_ID:[]}),
  // Only add aliases whose meaning can be read directly. Split timestamps,
  // carrier IDs, duration units and row roles are resolved before import.
  starter('att-mobility-voice-2025','AT&T — mobility voice (2025 key; staged)',{}, {
    dest:['destination_phone','Terminating Number'],extra_UNIQUE_ID:[]
  }),
  starter('tmobile-cdr-2023','T-Mobile — CDR with location (2023 guide; staged)',{}, {
    dest:['destination_phone','Called Number']
  }),
  starter('sprint-cdma-2023','Sprint — legacy CDMA (2023 guide; staged)',{}, {
    time:['start_time','Start Date'],end_time_field:['end_time','End Date'],dest:['destination_phone','Called Number']
  }),
  starter('uscellular-volte-2025','UScellular — VoLTE v4.1 (2025; staged)',{}, {
    id:['last_associated_antenna_key','antenna_key'],dest:['destination_phone','Called Number'],extra_UNIQUE_ID:[]
  }),
  starter('uscellular-messaging-2025','UScellular — Messaging v4.1 (2025; staged)',{}, {
    id:['antenna_key'],dest:['destination_phone','Called Number'],extra_UNIQUE_ID:[],duration_field:[],end_time_field:[]
  }),
  starter('verizon-volte-historical','Verizon — historical VoLTE (staged)',{}, {
    sub:['subscriber_phone','MSISDN'],dest:['destination_phone','Called #'],extra_UNIQUE_ID:[]
  })
];
export const profilePreparation = Object.freeze({
  'att-mobility-voice-2025':'Combine Conn. Date and Conn. Time (UTC) into start_time ending in Z. Use the dated lookup for Cell Location; its coordinates are for towers. Verify ET units and keep transaction legs separate.',
  'tmobile-cdr-2023':'Combine Date and (UTC) Time into start_time ending in Z. Resolve first and last LTE site/sector or LAC/cell pairs against the dated lookup. Tower coordinates are not handset estimates.',
  'sprint-cdma-2023':'Confirm the time basis for Start Date and End Date, resolve Mobile Role, and prepare duration_seconds. Decode First Cell and Last Cell only for the confirmed CDMA layout; preserve leading zeros.',
  'uscellular-volte-2025':'Separate call-detail rows from signaling rows. Stage start_time with the documented offset and use last_associated_antenna_key for the reported last location, not an inferred first sector.',
  'uscellular-messaging-2025':'Choose the documented message event time and stage start_time with its offset. Resolve a single sector only where location was reported. Do not infer voice duration.',
  'verizon':'Confirm the time basis of Seizure Dt Tm and resolve site/face keys using the verified switch crosswalk.',
  'verizon-volte-historical':'Put the documented start time in start_time with an explicit offset. For the GMT column, append Z. Do not use this profile for RTT records.'
});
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
    const staged=builtinProfile(preferred.id)&&preferred.id!=='generic';
    return {fields,requiresReview:!!staged,message:`Preferred profile: ${preferred.name} · ${Object.keys(fields).length} columns matched. ${staged?'Before validating, use staged sector keys and check the export legend.':'Review before validating.'}`};
  }
  const scored=profiles.slice(1).filter(profile=>!builtinProfile(profile.id)).map(profile=>{
    const fields=resolve(profile.maps[kind],headers);
    const distinctive=new Set(Object.entries(fields).filter(([key,value])=>genericMap[key]!==value&&!Object.values(genericMap).includes(value)).map(([,value])=>value));
    return {profile,fields,score:distinctive.size};
  }).filter(p=>p.score>0).sort((a,b)=>b.score-a.score);
  if(scored[0]?.score>=1&&scored[0].score!==(scored[1]?.score??0)){
    const {profile,fields}=scored[0];
    return {fields,message:`Suggested profile: ${profile.name} · ${Object.keys(fields).length} columns matched. Review before validating.`};
  }
  const suffix=scored.length>1&&scored[0].score===scored[1].score?' No clear profile match. To use another profile, set it as the default in Settings.':'';
  return {fields:genericMap,message:`${generic.name}: ${Object.keys(genericMap).length} columns matched. Review before validating.${suffix}`};
}
