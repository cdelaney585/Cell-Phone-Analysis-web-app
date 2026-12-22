// Keep phone numbers as strings. Ignore common formatting, but preserve + and
// leading zeros: no country code or dialing plan is assumed.
export function destinationKey(value){
  const text=String(value??'').trim();
  if(!text||/^(?:n\/?a|none|null|unknown|not available|[-—]+)$/i.test(text))return '';
  return /^\+?[\d().\s-]+$/.test(text)?text.replace(/[().\s-]/g,''):text;
}
const destinationFields=['destination','destinationnumber','destinationphonenumber','callednumber','dialednumber','destnum','dest'];
const field=value=>value.toLowerCase().replace(/[^a-z0-9]/g,'');
export function destinationOf(attributes){
  const entries=Object.entries(attributes??{});
  for(const name of destinationFields){
    const value=entries.find(([key])=>field(key)===name)?.[1];
    if(destinationKey(value))return String(value).trim();
  }
  return '';
}
const eventKey=(cell,subscriber,time)=>cell!=null&&String(cell).trim()&&Number.isFinite(time)?JSON.stringify([String(cell),String(subscriber??''),time]):null;
const featureKey=a=>a?.STARTTIME!=null&&a.STARTTIME!==''?eventKey(a.UNIQUEID,a.SUBSCRIBER,Number(a.STARTTIME)):null;
const swatches=['#56b4e9','#ef9f35','#e77ebb','#39c39a','#f0d557','#a895f1','#ed6f6a','#93c553','#64d9dd','#f6a878','#db8fed','#9cb7f5'];
const unknown='#a2aab4';

export function buildDestinationStyle(rawRows,pointFeatures,sectorFeatures){
  const events=new Map(), keys=new Set();
  const add=(event,value,fromSource=false)=>{
    const key=destinationKey(value);
    if(key)keys.add(key);
    if(!event)return;
    if(!events.has(event))events.set(event,{values:new Map(),missingSource:false});
    const entry=events.get(event);
    if(key)entry.values.set(key,String(value).trim());
    else if(fromSource)entry.missingSource=true;
  };
  for(const row of rawRows)add(eventKey(row.cell,row.sub,row.ts),row.dest,true);
  for(const f of pointFeatures)add(featureKey(f.attributes),destinationOf(f.attributes));
  for(const f of sectorFeatures)add(featureKey(f.attributes),destinationOf(f.attributes));
  const colors=new Map(), used=new Set([unknown,...swatches]);
  let next=0;
  // Assign once from the full result, never from the visible timeline window.
  for(const key of [...keys].sort()){
    if(next<swatches.length){colors.set(key,swatches[next++]);continue;}
    let color;
    do {
      const i=next++-swatches.length;
      const hue=(i*137.507764)%360, l=[0.59,0.72,0.52,0.79][i%4], s=0.56+(Math.floor(i/4)%4)*0.10;
      const a=s*Math.min(l,1-l);
      const channel=n=>{const k=(n+hue/30)%12;return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0');};
      color=`#${channel(0)}${channel(8)}${channel(4)}`;
      // At very high cardinality, preserve unique RGB values after the hue palette.
      if(i>=20000)color=`#${(0x100000+((i*65537)%0xe00000)).toString(16)}`;
    }while(used.has(color));
    colors.set(key,color);used.add(color);
  }
  const resolve=a=>{
    const direct=destinationOf(a);
    if(direct)return direct;
    const entry=events.get(featureKey(a));
    // Different result layers can assign independent object IDs. Do not guess
    // which destination applies when multiple calls share the same event key.
    return entry&&!entry.missingSource&&entry.values.size===1?entry.values.values().next().value:'';
  };
  return {resolve,color:value=>colors.get(destinationKey(value))??unknown};
}

export function colorWithAlpha(hex,alpha){
  return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).concat(alpha);
}
