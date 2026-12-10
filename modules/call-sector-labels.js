import { formatMapLabelTime } from './display-time.js';

const value=(attributes,...names)=>{
  for(const name of names){
    const entry=Object.entries(attributes??{}).find(([key])=>key.toLowerCase()===name.toLowerCase());
    if(entry?.[1]!=null&&String(entry[1]).trim())return entry[1];
  }
};
const cell=a=>String(value(a,'UNIQUEID','Sector','CELLID')??'');
const subscriber=a=>String(value(a,'SUBSCRIBER')??'');
const time=a=>Number(value(a,'STARTTIME'));
const key=(id,sub,ts)=>JSON.stringify([id,sub,ts]);
const numeric=v=>v==null||String(v).trim()===''?NaN:Number(v);

export function callLabel(a,row,ts=time(a)){
  const dest=row?.dest||value(a,'DESTINATION','CALLEDNUMBER','DIALEDNUMBER','DEST');
  let duration=numeric(row?.extra?.DurationSeconds??value(a,'DurationSeconds','DURATION_SECONDS','DURATION_SEC','DURATION','CALLDURATION'));
  if(!Number.isFinite(duration)||duration<0){
    const end=numeric(row?.extra?.EndTime??value(a,'ENDTIME','END_TIME'));
    duration=end>=ts?(end-ts)/1000:NaN;
  }
  const destText=dest==null?'Not available':String(dest).replace(/\s+/g,' ').trim();
  return `To: ${destText} · ${Number.isFinite(duration)?`${duration.toLocaleString(undefined,{maximumFractionDigits:3})} s`:'Duration unavailable'}\n${formatMapLabelTime(ts)}`;
}

// Sector polygon object IDs need not match the call-point object IDs.
export function sectorLabelEntries(set,rows,lo,hi,anchorFor){
  const matching=new Map();
  for(const row of rows){
    if(!row.match||row.ts<lo||row.ts>hi)continue;
    const k=key(row.cell,row.sub,row.ts);
    if(!matching.has(k))matching.set(k,[]);
    matching.get(k).push(row);
  }
  const perCall=new Map(), perEvent=new Map(), entries=[];
  for(const f of set?.features??[]){
    const a=f.attributes,ts=time(a);
    if(!Number.isFinite(ts)||ts<lo||ts>hi||!f.geometry)continue;
    const k=key(cell(a),subscriber(a),ts), row=matching.get(k)?.shift();
    const anchor=anchorFor(set,f);
    if(!anchor)continue;
    const entry={anchor,feature:f,ts,text:callLabel(a,row,ts)};
    entries.push(entry);
    if(row)perCall.set(JSON.stringify([String(row.oid),k]),entry);
    // The time service can assign new object IDs; only fall back for unambiguous events.
    perEvent.set(k,perEvent.has(k)?null:entry);
  }
  return {entries,forPoint:a=>{
    const k=key(cell(a),subscriber(a),time(a));
    return perCall.get(JSON.stringify([String(value(a,'OBJECTID')),k]))??perEvent.get(k);
  }};
}

export const sectorTextStyle={type:'text',color:'#fff2d7',haloColor:'#17191d',haloSize:1.25,font:{size:8,weight:'bold'},horizontalAlignment:'left',verticalAlignment:'middle',xoffset:8,yoffset:4};

