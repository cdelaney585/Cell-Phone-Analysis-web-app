import { DEFAULT_OUTPUT_WKID } from './gp-workflow.js';

// Use a local WGS 84 UTM zone only when the entire view fits in one
// standard zone and hemisphere. Leave polar and exception areas to the user.
export function suggestProjectedWkid(extent) {
  const fallback = {wkid:DEFAULT_OUTPUT_WKID,name:'Web Mercator',local:false};
  const sr=extent?.spatialReference;
  if(!sr?.isWebMercator&&sr?.wkid!==4326)return fallback;
  const width=sr.isWebMercator?extent.width/111319.49079327358:extent.width;
  const {latitude,longitude}=extent.center;
  const south=sr.isWebMercator?mercatorLatitude(extent.ymin):extent.ymin;
  const north=sr.isWebMercator?mercatorLatitude(extent.ymax):extent.ymax;
  if(![width,latitude,longitude,south,north].every(Number.isFinite)||width<=0||width>6||south< -80||north>84||(south<0&&north>0))return fallback;
  const lon=((longitude+180)%360+360)%360-180;
  const west=lon-width/2,east=lon+width/2;
  if(west< -180||east>180)return fallback;
  if((north>56&&south<64&&west<12&&east>3)||(north>72&&west<42&&east>0))return fallback;
  const zone=Math.floor((lon+180)/6)+1, zoneWest=-180+(zone-1)*6;
  if(west<zoneWest||east>zoneWest+6)return fallback;
  const northern=latitude>=0;
  return {wkid:(northern?32600:32700)+zone,name:`WGS 84 / UTM zone ${zone}${northern?'N':'S'}`,local:true};
}
const mercatorLatitude=y=>Math.atan(Math.sinh(y/6378137))*180/Math.PI;
