import test from 'node:test';
import assert from 'node:assert/strict';
import { callOptionParameters, readOptionalCallValues } from '../modules/call-options.js';
import { jobs, jobOutputNames, makeCallParameters, readJobResults, timingAdvanceOutput as output } from '../modules/gp-workflow.js';
import { timingAdvanceStatus } from '../modules/gp-progress.js';

const start='start_timing_distance_field', end='end_timing_distance_field';
const columns={[start]:'Fictional Start TA',[end]:'Fictional End TA'};
const source={[columns[start]]:' 0 ',[columns[end]]:'125.5'};
const row={row:2,cell:'FICTIONAL-01',sub:'630-555-0101',ts:Date.UTC(2025,0,2)};
const sets={sites:{features:[]},sector:{features:[]}};
const base=jobs.calls.outputs;

function paramsFor(keys, record=source, options={unit:'Meters'}){
  const selected={...options,columns:Object.fromEntries(keys.map(key=>[key,columns[key]]))};
  const extra=readOptionalCallValues(record,row.row,selected);
  return makeCallParameters([{...row,extra}],sets,selected);
}

// No network, geometry computation, or assumption about how many bands a real job generates.
function retrieve(outputs, response, cache={}){
  const requested=[];
  const promise=readJobResults('calls','https://fictional.invalid/task',{jobId:'fictional'},async url=>{
    const key=url.split('/').at(-1);
    requested.push(key);
    return {data:key===output?response:{value:{features:[]}}};
  },cache,outputs);
  return {requested,promise};
}

const noMapCount={jobGeometryCount(){assert.fail('No band count needed');}};

test('unmapped TA omits parameters and endpoint retrieval, with explicit expected null',async()=>{
  const params=paramsFor([],source,{unit:'invalid',band:'Custom',width:'invalid'});
  for(const key of [start,end,'timing_advance_unit','timing_band_width_type','timing_band_width'])assert.ok(!Object.hasOwn(params,key));
  assert.deepEqual(params.in_table.features[0].attributes,{OBJECTID:1,SyntheticID:row.cell,Subscriber:row.sub,EventTime:row.ts});
  const {requested,promise}=retrieve(jobOutputNames('calls',params));
  const {results,failed}=await promise;
  assert.deepEqual(requested,base);
  assert.deepEqual(failed,[]);
  assert.equal(results[output],null);
  assert.match(timingAdvanceStatus(results,noMapCount),/not requested.*no timing advance columns mapped/);
});

for(const keys of [[start],[end],[start,end]]){
  test(`passes mapped endpoint distances unchanged: ${keys.join(', ')}`,()=>{
    const params=paramsFor(keys);
    assert.equal(params.timing_advance_unit,'Meters');
    assert.deepEqual(jobOutputNames('calls',params),[...base,output]);
    for(const [key,name,value] of [[start,'StartTimingDistance',0],[end,'EndTimingDistance',125.5]]){
      const attributes=params.in_table.features[0].attributes;
      if(keys.includes(key)){
        assert.deepEqual(params[key],{name,alias:name,type:'esriFieldTypeDouble',length:8});
        assert.ok(params.in_table.fields.includes(params[key]));
        assert.equal(attributes[name],value);
      }else{
        assert.ok(!Object.hasOwn(params,key));
        assert.ok(!Object.hasOwn(attributes,name));
      }
    }
  });
}

test('blank mapped values remain null independently and invalid numbers are rejected',()=>{
  const attrs=params=>params.in_table.features[0].attributes;
  assert.equal(attrs(paramsFor([start,end],{...source,[columns[start]]:' \t '})).StartTimingDistance,null);
  assert.equal(attrs(paramsFor([start,end],{...source,[columns[end]]:''})).EndTimingDistance,null);
  assert.equal(attrs(paramsFor([start],{[columns[start]]:0})).StartTimingDistance,0);
  const blanks=paramsFor([start,end],{});
  assert.equal(attrs(blanks).StartTimingDistance,null);
  assert.equal(attrs(blanks).EndTimingDistance,null);
  assert.deepEqual(jobOutputNames('calls',blanks),[...base,output]);
  for(const invalid of ['-1','4m','NaN','Infinity','1e999','0x10','1,000']){
    assert.throws(()=>paramsFor([end],{[columns[end]]:invalid}),/CSV row 2: End timing advance distance must be a nonnegative number or blank/);
  }
});

test('source units are explicit and custom widths use REST linear-unit tokens',()=>{
  for(const unit of ['', 'esriMeters','metres'])assert.throws(()=>callOptionParameters({columns,unit}),/source timing advance unit/);
  for(const unit of ['3G','4G LTE','5G'])assert.deepEqual(callOptionParameters({columns,unit,band:'Custom',width:'bad',widthUnit:'bad'}),{
    convert_utc:false,timing_advance_unit:unit
  });
  assert.throws(()=>callOptionParameters({columns,unit:'Meters',band:'unknown'}),/band width type/);
  assert.deepEqual(callOptionParameters({columns,unit:'Kilometers',band:'4G LTE',width:'bad'}),{
    convert_utc:false,timing_advance_unit:'Kilometers',timing_band_width_type:'4G LTE'
  });
  for(const [width, widthUnit] of [['','esriMeters'],['0','esriMeters'],['-1','esriMeters'],['0x10','esriMeters'],['1',''],['1','esriUSSurveyFeet']]){
    assert.throws(()=>callOptionParameters({columns,unit:'Meters',band:'Custom',width,widthUnit}),/custom band width/);
  }
  for(const widthUnit of ['esriIntMiles','esriIntYards','esriIntFeet','esriMiles','esriYards','esriFeet','esriMeters','esriKilometers']){
    assert.deepEqual(callOptionParameters({columns,unit:'Meters',band:'Custom',width:'12.5',widthUnit}),{
      convert_utc:false,timing_advance_unit:'Meters',timing_band_width_type:'Custom',timing_band_width:{distance:12.5,units:widthUnit}
    });
  }
});

const polygonSet={geometryType:'esriGeometryPolygon',spatialReference:{wkid:3857},features:[
  {geometry:{rings:[[[0,0],[0,1],[1,0],[0,0]]]},attributes:{TASTART:125.5}}
]};
const mapped=jobOutputNames('calls',paramsFor([start]));

test('requested null, absent, invalid, or inaccessible bands are optional failures; retry only fetches bands',async()=>{
  for(const [response, message] of [
    [{value:null},/null timing advance result/], [{},/did not include a timing advance result value/],
    [{error:{code:404,message:'Fictional result unavailable'}},/Fictional result unavailable/],
    [{value:{url:'https://fictional.invalid/bands'}},/inline feature set/],
    [{value:{...polygonSet,exceededTransferLimit:true}},/feature transfer limit/],
    [{value:{...polygonSet,features:[{geometry:{x:1,y:2}}]}},/unsupported polygon geometry/]
  ]){
    const {results,failed}=await retrieve(mapped,response).promise;
    assert.deepEqual(Object.keys(results),base);
    assert.equal(failed.length,1);
    assert.equal(failed[0][0],output);
    assert.match(failed[0][1].message,message);
    assert.equal(timingAdvanceStatus(results,noMapCount),'');
    const retry=retrieve(mapped,{value:polygonSet},results);
    const recovered=await retry.promise;
    assert.deepEqual(retry.requested,[output]);
    assert.deepEqual(recovered.failed,[]);
    assert.equal(recovered.results[output],polygonSet);
  }
});

test('empty, non-mappable, and mapped polygon results have different statuses',async()=>{
  const workspace=count=>({jobGeometryCount(kind){assert.equal(kind,'bands');return count;}});
  for(const [value, count, text] of [
    [{features:[]},noMapCount,/empty timing advance band result/],
    [{...polygonSet,features:[{geometry:null}]},workspace(0),/no mappable timing advance bands/],
    [polygonSet,workspace(1),/1 timing advance band added to the map/]
  ]){
    const {results,failed}=await retrieve(mapped,{value}).promise;
    assert.deepEqual(failed,[]);
    assert.equal(results[output],value);
    assert.match(timingAdvanceStatus(results,count),text);
  }
});

test('preserves curved polygons but does not count an empty polygon as map geometry',async()=>{
  const curved={geometry:{curveRings:[[[0,0],{c:[[1,1],[0,1]]},[0,0]]]},attributes:{TASTART:100}};
  const empty={geometry:{rings:[]},attributes:{TASTART:200}};
  const {results,failed}=await retrieve(mapped,{value:{...polygonSet,features:[curved,empty]}}).promise;
  assert.deepEqual(failed,[]);
  assert.equal(results[output].features[0],curved);
  assert.deepEqual(results[output].features[1],{...empty,geometry:null});
  assert.deepEqual(empty.geometry,{rings:[]});
});
