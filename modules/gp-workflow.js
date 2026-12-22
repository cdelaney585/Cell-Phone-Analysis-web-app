import { additionalIdTypes, callOptionParameters, hasTimingAdvanceFields, optionalCallFields } from './call-options.js';

export const DEFAULT_OUTPUT_WKID = 3857;

export const jobs = Object.freeze({
  sites:{url:'towerTaskUrl', name:'Cell Site Records To Feature Class', outputs:['out_site_feature_class','out_sector_feature_class']},
  calls:{url:'callTaskUrl', name:'Cell Phone Records To Feature Class', outputs:['out_site_feature_class','out_sector_feature_class']},
  lines:{url:'sectorLinesTaskUrl', name:'Generate Sector Lines', outputs:['out_feature_class']},
  tracks:{url:'trackSegmentsTaskUrl', name:'Points To Track Segments', outputs:['out_feature_class']},
  time:{url:'time3dTaskUrl', name:'Feature To 3D By Time', outputs:['out_feature_class']}
});

export function validateCallRows(rows, {worksheet}={}) {
  if(!rows?.length)throw Error('Choose a call spreadsheet with at least one record.');
  for(const [i,r] of rows.entries()){
    if(!Number.isFinite(r.ts)||!r.cell||!r.sub||[r.cell,r.sub,r.dest||''].some(v=>v.length>255))
      throw Error(`${worksheet ? `Worksheet ${worksheet}` : 'CSV'} row ${r.row??i+2}: Supply a valid timestamp, cell ID, and subscriber ID. Limit cell, subscriber, and destination values to 255 characters each.`);
  }
}

export function makeCallParameters(rows, sets, options={}) {
  validateCallRows(rows,options);
  const field=(name,type,length)=>({name,alias:name,type,...(length?{length}:{})});
  const fields=[field('OBJECTID','esriFieldTypeOID'),field('SyntheticID','esriFieldTypeString',255),field('Subscriber','esriFieldTypeString',255),field('EventTime','esriFieldTypeDate',8)];
  const hasDestination=options.hasDestination??rows.some(r=>r.dest);
  const p=callOptionParameters(options);
  if(hasDestination){p.destination_field=field('Destination','esriFieldTypeString',255);fields.push(p.destination_field);}
  for(const [key,name,,type] of optionalCallFields){
    if(!options.columns?.[key])continue;
    p[key]=field(name,`esriFieldType${type}`,8);fields.push(p[key]);
  }
  const additional=additionalIdTypes.filter(([type])=>options.ids?.[type]).map(([type])=>[type,field(`Extra_${type}`,'esriFieldTypeString',255)]);
  if(additional.length){p.additional_id_fields=additional;fields.push(...additional.map(([,f])=>f));}
  return {
    ...p,
    in_table:{objectIdFieldName:'OBJECTID',fields,features:rows.map((r,i)=>({attributes:{OBJECTID:i+1,SyntheticID:r.cell,Subscriber:r.sub,EventTime:r.ts,...(hasDestination?{Destination:r.dest||null}:{}),...r.extra}}))},
    in_site_features:sets.sites,in_sector_features:sets.sector,
    id_fields:[['UNIQUE_ID',fields[1]]],subscriber_field:fields[2],start_time_field:fields[3]
  };
}

export const sectorId=attributes=>String(attributes?.UNIQUEID??attributes?.uniqueid??'').trim();

export function callSectorLineInputs(sets) {
  // Keep the tower tool's site schema, but include only sectors in the matched polygon output.
  const matched=new Set((sets.callSectors?.features??[]).filter(row=>row.geometry?.rings?.length).map(row=>sectorId(row.attributes)).filter(Boolean));
  return (sets.sites?.features??[]).filter(row=>row.geometry&&matched.has(sectorId(row.attributes)));
}

export function makeDerivedParameters(kind, sets) {
  if(kind==='lines')return {in_site_features:{...sets.sites,features:callSectorLineInputs(sets)}};
  const calls=sets.calls;
  if(!calls?.features?.length)throw Error('No matched call points are available.');
  const find=name=>calls.fields?.find(f=>f.name===name);
  const date=find('STARTTIME');
  if(!date)throw Error('Matched call points are missing the STARTTIME field.');
  if(kind==='time')return {in_features:calls,date_field:date,time_z_unit:{time:1,units:'esriTimeUnitsSeconds'}};
  const group=find('SUBSCRIBER');
  if(!group)throw Error('Matched call points are missing the SUBSCRIBER field.');
  return {in_features:calls,date_field:date,group_field:group,error_on_duplicate_timestamps:false};
}

export const timingAdvanceOutput = 'out_timing_advance_bands';

export function jobOutputNames(kind, parameters) {
  const keys=[...jobs[kind].outputs];
  if(kind==='calls'){
    if(parameters.location_x_field&&parameters.location_y_field)keys.push('out_call_points');
    if(hasTimingAdvanceFields(parameters))keys.push(timingAdvanceOutput);
  }
  return keys;
}

export const optionalOutputDiagnostic=Symbol('optional output diagnostic');
export const callOptionalOutputLabels=Object.freeze({
  out_call_points:'provider-estimated call locations',
  [timingAdvanceOutput]:'timing advance bands'
});

const isEmptyTimingPolygon = geometry=>Array.isArray(geometry?.rings)&&!geometry.rings.length&&!geometry.curveRings?.length;

function isTimingBandFeature(row) {
  // The workspace skips features with no geometry. Reject malformed geometry before rendering.
  if(!row||typeof row!=='object')return false;
  if(row.geometry==null)return true;
  const {rings,curveRings}=row.geometry;
  // The Maps SDK also recognizes Esri JSON curveRings; do not flatten the server's arcs.
  if(Array.isArray(curveRings)&&curveRings.length)return curveRings.every(ring=>Array.isArray(ring)&&ring.length>1);
  return Array.isArray(rings)&&rings.length>0&&rings.every(ring=>
    Array.isArray(ring)&&ring.length>=4&&ring.every(vertex=>
      Array.isArray(vertex)&&Number.isFinite(vertex[0])&&Number.isFinite(vertex[1])));
}

export async function readJobResults(kind,task,job,request,results={},outputs=jobs[kind].outputs) {
  // A call job with no mapped TA fields does not request that optional endpoint.
  // Reserve null for this expected state; requested but unavailable outputs are failures.
  if(kind==='calls'&&!outputs.includes(timingAdvanceOutput)&&!Object.hasOwn(results,timingAdvanceOutput))results[timingAdvanceOutput]=null;
  const keys=outputs.filter(key=>!Object.hasOwn(results,key));
  const responses=await Promise.allSettled(keys.map(async key=>{
    const {data}=await request(`${task}/jobs/${encodeURIComponent(job.jobId)}/results/${encodeURIComponent(key)}`,{
      query:{f:'json',...(kind==='time'?{returnZ:true}:{})},responseType:'json',authMode:'auto'
    });
    if(data?.error)throw data.error;
    let f=data?.value;
    if(key===timingAdvanceOutput&&f==null){
      throw Error(Object.hasOwn(data??{},'value')?'ArcGIS returned a null timing advance result although timing advance fields were mapped.':'ArcGIS did not include a timing advance result value although timing advance fields were mapped.');
    }
    if(f?.exceededTransferLimit)throw Error('ArcGIS exceeded the feature transfer limit. The app did not add the incomplete output.');
    if(!Array.isArray(f?.features))throw Error('ArcGIS did not return an inline feature set.');
    if(f.features.length&&!f.spatialReference)throw Error('ArcGIS returned features without a spatial reference.');
    // Empty polygon JSON is valid, but the workspace would count it as a map graphic.
    if(key===timingAdvanceOutput&&f.features.some(row=>isEmptyTimingPolygon(row?.geometry))){
      f={...f,features:f.features.map(row=>isEmptyTimingPolygon(row?.geometry)?{...row,geometry:null}:row)};
    }
    if(key===timingAdvanceOutput&&((f.geometryType&&f.geometryType!=='esriGeometryPolygon')||!f.features.every(isTimingBandFeature)))
      throw Error('ArcGIS returned timing advance bands with unsupported polygon geometry.');
    if(kind==='time'&&f.features.length){
      // Some GP result serializers omit geometry Z even when returnZ is requested.
      // This task also returns the computed height in its ZVALUE field.
      const features=f.features.map(row=>{
        const {x,y,z}=row.geometry??{};
        const height=Number.isFinite(z)?z:row.attributes?.ZVALUE;
        if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(height))
          throw Error('ArcGIS returned a time point with invalid coordinates or height (geometry.z or ZVALUE).');
        const start=row.attributes?.STARTTIME;
        if(start==null||start===''||!Number.isFinite(Number(start)))
          throw Error('ArcGIS returned a time point without a valid STARTTIME.');
        return {...row,geometry:{...row.geometry,z:height}};
      });
      return {...f,hasZ:true,features};
    }
    return f;
  }));
  const failed=[];
  responses.forEach((r,i)=>{if(r.status==='fulfilled')results[keys[i]]=r.value;else failed.push([keys[i],r.reason]);});
  return {results,failed};
}
