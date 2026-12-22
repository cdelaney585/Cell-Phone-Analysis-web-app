// Publish the GP feature sets, not the timeline-filtered display graphics.
export const sessionOutputs=[
  ['sites','Sites','Point'],['sector','Sectors','Polygon'],
  ['calls','Calls_By_Site','Point'],['callSectors','Calls_By_Sector','Polygon'],
  ['bands','TA_Bands','Polygon'],['lines','Sector_Lines','Polyline'],
  ['time','Sequence_Points','Point'],['tracks','Sequence_Lines','Polyline']
];
const itemId=value=>typeof value==='string'&&/^[\da-f]{32}$/i.test(value);
const fieldTypes=new Set(['SmallInteger','Integer','Single','Double','String','Date','GUID','BigInteger','DateOnly','TimeOnly','TimestampOffset'].map(type=>`esriFieldType${type}`));
const fail=message=>{throw Error(message);};

export function sessionName(value){
  const name=value.trim();
  if(!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/.test(name))fail('Use 1–60 characters. Start with a letter or number; use only letters, numbers, spaces, hyphens, or underscores.');
  return name;
}

export function prepareSession(sets,value){
  const name=sessionName(value), layers=[], skipped=[];
  for(const [key,prefix,shape] of sessionOutputs){
    const set=sets[key], title=`${prefix}_${name}`;
    if(!set||set.features?.length===0){skipped.push({title,reason:set?'empty':'not generated'});continue;}
    try{
      const layer=prepareLayer(set,shape,key==='time');
      layers.push({...layer,title,name:title.replace(/[ -]+/g,'_')});
    }catch(error){fail(`${title}: ${error.message}`);}
  }
  if(!layers.length)fail('Run the analysis to generate outputs before publishing.');
  return {name,layers,skipped};
}

function prepareLayer(set,shape,time){
  const sr=set.spatialReference, geometryType=`esriGeometry${shape}`;
  if(!Array.isArray(set.features)||set.exceededTransferLimit||!(sr?.wkid||sr?.wkt||sr?.wkt2))fail('The feature set is incomplete or missing its spatial reference.');
  if(set.geometryType&&set.geometryType!==geometryType)fail('Unexpected geometry type.');
  const part=shape==='Polyline'?'paths':'rings';
  const hasZ=time||set.hasZ===true||set.features.some(({geometry:g})=>g?.hasZ===true||(shape==='Point'?Number.isFinite(g?.z):g?.[part]?.some(path=>path.some(v=>v.length>=4||v.length===3&&!set.hasM&&!g.hasM))));
  const hasM=set.hasM===true||set.features.some(({geometry:g})=>g?.hasM===true||Number.isFinite(g?.m));
  let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
  const visit=(x,y,z,m)=>{
    if(!Number.isFinite(x)||!Number.isFinite(y)||(hasZ&&!Number.isFinite(z))||(hasM&&m!=null&&!Number.isFinite(m)))fail('The output contains invalid coordinates or missing Z values.');
    xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);
  };
  const originalOid=set.objectIdFieldName||set.objectIdField||set.fields?.find(f=>f.type==='esriFieldTypeOID')?.name;
  const isOid=name=>name.toLowerCase()==='objectid'||name.toLowerCase()===originalOid?.toLowerCase();
  const originals=new Map((set.fields??[]).map(f=>[f.name,f]));
  const types=new Map(), lengths=new Map();
  for(const {attributes} of set.features){
    for(const [key,value] of Object.entries(attributes??{})){
      if(value==null)continue;
      if(!['string','number','boolean'].includes(typeof value)||typeof value==='number'&&!Number.isFinite(value))fail('Unsupported attribute value.');
      const type=typeof value==='string'?'String':typeof value==='boolean'?'SmallInteger':'Double';
      types.set(key,types.has(key)&&types.get(key)!==type?'String':type);
      lengths.set(key,Math.max(lengths.get(key)??0,String(value).length));
    }
    for(const key of Object.keys(attributes??{}))if(!originals.has(key))originals.set(key,{name:key});
  }
  const used=new Set([...originals.keys()].map(name=>name.toLowerCase()));
  let sourceOid='CDR_SOURCE_OID';while(used.has(sourceOid.toLowerCase()))sourceOid+='_';
  const mappings=[];
  for(const [key,field] of originals){
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))fail('The output has an unsupported field name.');
    // Managed geometry metrics are recreated by the hosting datastore.
    if(/^(shape(__|_)?(area|length)|shape)$/i.test(key)||field.type==='esriFieldTypeGeometry')continue;
    const oid=isOid(key)||field.type==='esriFieldTypeOID';
    const name=oid?sourceOid:key;
    const type=oid?'esriFieldTypeString':field.type==='esriFieldTypeGlobalID'?'esriFieldTypeGUID':field.type??`esriFieldType${types.get(key)??'String'}`;
    if(!fieldTypes.has(type))fail(`Unsupported field type ${type}.`);
    const spec={name,type,alias:oid?'Source object ID':field.alias||key,nullable:true,editable:true};
    if(type==='esriFieldTypeString')spec.length=Math.max(field.length||255,lengths.get(key)||0);
    mappings.push({key,spec});
  }
  const fields=[{name:'OBJECTID',alias:'OBJECTID',type:'esriFieldTypeOID',nullable:false,editable:false},...mappings.map(m=>m.spec)];
  const seen=new Set();for(const {name} of fields){const lower=name.toLowerCase();if(seen.has(lower))fail('The output contains conflicting field names.');seen.add(lower);}
  const features=set.features.map(({geometry:g,attributes:a})=>{
    let geometry;
    if(shape==='Point'){
      const z=time&&!Number.isFinite(g?.z)?a?.ZVALUE:g?.z;
      visit(g?.x,g?.y,z,g?.m);
      geometry={x:g.x,y:g.y,...(hasZ?{z}:{}),...(hasM&&g.m!=null?{m:g.m}:{})};
    }else{
      if(!g?.[part]?.length)fail('The output contains an empty or unsupported geometry.');
      geometry={[part]:g[part].map(path=>{
        if(path.length<(shape==='Polygon'?4:2))fail('The output contains a degenerate geometry.');
        return path.map(([x,y,z,m])=>{
          visit(x,y,hasZ?z:undefined,hasZ?m:z);
          return [x,y,...(hasZ?[z]:[]),...(hasM?[(hasZ?m:z)??null]:[])];
        });
      }),hasZ,hasM};
    }
    return {geometry:{...geometry,spatialReference:sr},attributes:Object.fromEntries(mappings.map(({key,spec})=>{
      const value=a?.[key];
      return [spec.name,value==null?null:spec.type==='esriFieldTypeString'?String(value):typeof value==='boolean'?Number(value):value];
    }))};
  });
  if(xmin===xmax){xmin-=0.000001;xmax+=0.000001;}
  if(ymin===ymax){ymin-=0.000001;ymax+=0.000001;}
  return {features,fields,hasZ,hasM,geometryType,spatialReference:sr,extent:{xmin,ymin,xmax,ymax,spatialReference:sr}};
}

function serviceEndpoints(raw){
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!/\/rest\/services\/.+\/FeatureServer\/?$/i.test(url.pathname))fail('ArcGIS did not return an HTTPS feature service URL.');
  const service=url.href.replace(/\/$/,'');
  return {service,admin:service.replace(/\/rest\/services\//i,'/rest/admin/services/')};
}

// The caller supplies the app's authenticated SDK transport. No credential is copied.
export async function publishSession({sharingRest,username,orgId,call},plan,onStatus=()=>{}){
  const user=`${sharingRest}/content/users/${encodeURIComponent(username)}`;
  const completed=[];
  let folderId, current, stage='check existing folders';
  try{
    onStatus('Checking folder and layer names…');
    const root=await call(user,{num:1});
    if(!Array.isArray(root?.folders))fail('Could not check your folders in My Content.');
    if(root.folders.some(f=>f.title?.toLowerCase()===plan.name.toLowerCase()))fail('A folder with that name already exists. Choose a different folder name.');
    stage='check service names';
    for(const layer of plan.layers){
      const available=await call(`${sharingRest}/portals/${encodeURIComponent(orgId||'self')}/isServiceNameAvailable`,{name:layer.name,type:'Feature Service'});
      if(available?.available!==true)fail(`The service name ${layer.name} is unavailable or could not be verified. Choose a different folder name.`);
    }
    stage='create folder';
    const folder=await call(`${user}/createFolder`,{title:plan.name},true);
    if(folder?.success!==true||!itemId(folder.folder?.id))fail('Could not confirm folder creation.');
    folderId=folder.folder.id;
    for(const [index,layer] of plan.layers.entries()){
      current={title:layer.title};
      const progress=text=>onStatus(`${index+1} of ${plan.layers.length} · ${layer.title}: ${text}`);
      stage='create hosted service';progress('creating hosted service…');
      const created=await call(`${user}/${folderId}/createService`,{
        outputType:'featureService',title:layer.title,isView:false,
        createParameters:JSON.stringify({name:layer.name,description:'Cell Phone Analysis session output',hasStaticData:false,
          spatialReference:layer.spatialReference,initialExtent:layer.extent,capabilities:'Query,Create',maxRecordCount:2000,allowGeometryUpdates:false})
      },true);
      if(itemId(created?.itemId))current.itemId=created.itemId;
      else if(itemId(created?.serviceItemId))current.itemId=created.serviceItemId;
      if(created?.success===false||!current.itemId)fail('ArcGIS did not confirm creation of the hosted service item.');
      const {service,admin}=serviceEndpoints(created.serviceurl??created.serviceUrl);
      stage='set item title';
      const updated=await call(`${user}/${folderId}/items/${current.itemId}/update`,{title:layer.title},true);
      if(updated?.success!==true)fail('ArcGIS did not confirm the item title update.');
      stage='verify item privacy and folder';
      const item=await call(`${sharingRest}/content/items/${current.itemId}`,{});
      if(item?.access!=='private'||item.owner!==username||item.ownerFolder!==folderId||item.title!==layer.title)fail('Could not verify that the item is yours, private, and in the requested folder with the expected title. No features were uploaded to this item.');
      stage='define hosted layer';progress('defining layer…');
      const {fields,geometryType,extent,hasZ,hasM,spatialReference}=layer;
      const definition=await call(`${admin}/addToDefinition`,{addToDefinition:JSON.stringify({layers:[{
        id:0,name:layer.title,type:'Feature Layer',geometryType,extent,spatialReference,hasZ,hasM,
        fields,objectIdField:'OBJECTID',objectIdFieldName:'OBJECTID',capabilities:'Query,Create'
      }]})},true);
      if(definition?.success!==true)fail('ArcGIS did not confirm the layer definition.');
      stage='verify hosted layer schema';
      const target=`${service}/0`, schema=await call(target,{});
      if(schema?.geometryType!==geometryType||Boolean(schema.hasZ)!==hasZ||Boolean(schema.hasM)!==hasM)fail('The hosted layer does not match the output geometry type or Z/M settings.');
      stage='upload features';
      for(let i=0;i<layer.features.length;i+=250){
        const batch=layer.features.slice(i,i+250);
        progress(`uploading ${i+1}–${i+batch.length} of ${layer.features.length} features…`);
        const edits=await call(`${target}/addFeatures`,{features:JSON.stringify(batch),rollbackOnFailure:true},true);
        if(edits?.addResults?.length!==batch.length||edits.addResults.some(result=>result.success!==true))fail('ArcGIS did not confirm all features in this upload batch.');
      }
      stage='verify feature count';
      const count=await call(`${target}/query`,{where:'1=1',returnCountOnly:true},true);
      if(count?.count!==layer.features.length)fail('The hosted layer and source output have different feature counts.');
      completed.push({...current,count:count.count});current=null;
    }
    return {folderId,completed};
  }catch(error){
    // Never replay writes after an ambiguous response; some may already have succeeded.
    return {folderId,completed,failure:{stage,current,message:error instanceof Error?error.message:'ArcGIS request failed.'}};
  }
}
