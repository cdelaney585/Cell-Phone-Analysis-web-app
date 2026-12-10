import { displayTimeZone, displayWeekdayHour } from './display-time.js';

// ArcGIS Charts Components bundled for the same SDK version as the map.
const chartsUrl='https://js.arcgis.com/5.1/charts-components/index.js';
let modules;
function loadCharts(){
  return modules??=Promise.all([import(chartsUrl),$arcgis.import('@arcgis/core/layers/FeatureLayer.js')])
    .catch(error=>{modules=undefined;throw error;});
}
const hourLabel=i=>`${String(i).padStart(2,'0')}:00`;
const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const fullDays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

function renderWeekHeatmap(make, data){
  const wrapper=make('div','');wrapper.className='call-heat-scroll';wrapper.tabIndex=0;
  wrapper.setAttribute('role','region');wrapper.setAttribute('aria-label','Weekday and hour heat chart. Scroll horizontally for more hours.');
  const table=make('table','',wrapper);table.className='call-heat-map';
  make('caption',`Call counts by weekday · ${data.x}`,table).className='call-heat-caption';
  const head=make('thead','',table), headings=make('tr','',head);
  make('th','Day',headings).scope='col';
  for(let h=0;h<24;h++)make('th',hourLabel(h),headings).scope='col';
  const body=make('tbody','',table), max=Math.max(0,...data.values.map(row=>row.total));
  for(const [i,day] of days.entries()){
    const tr=make('tr','',body), heading=make('th',day,tr);heading.scope='row';heading.title=fullDays[i];
    for(const {category,total} of data.values.slice(i*24,(i+1)*24)){
      const cell=make('td',total.toLocaleString(),tr);
      cell.title=`${fullDays[i]} ${category} · ${total.toLocaleString()} ${total===1?'call':'calls'}`;
      if(total){
        const intensity=max===1?1:0.26+0.74*(total-1)/(max-1);
        cell.className='has-calls';cell.style.setProperty('--heat-intensity',`${Math.round(100*intensity)}%`);
      }
    }
  }
  const legend=make('div','');legend.className='call-heat-legend';
  make('span','0 calls',legend).className='call-heat-zero';
  if(max){
    const scale=make('span','',legend);scale.className=max>1?'call-heat-scale':'call-heat-scale single';scale.setAttribute('aria-hidden','true');
    make('span',max>1?`1–${max.toLocaleString()} calls`:'1 call',legend);
  }
}
const modeInfo={sector:['Calls by sector','Sector'],site:['Calls by tower','Tower'],dest:['Calls by destination','Destination'],hour:['Calls by hour','Hour'],week:['Calls by weekday and hour','Hour']};

export function chartData(mode,rows){
  const zone=displayTimeZone();
  const spatial=mode==='sector'||mode==='site';
  if(mode==='dest'&&!rows.some(row=>row.dest))return {empty:'No destinations in range. Check the call CSV’s destination mapping.'};
  const counts=new Map();
  if(mode==='week'){
    const matrix=days.map(()=>Array(24).fill(0));
    for(const {ts} of rows){const {weekday,hour}=displayWeekdayHour(ts);if(weekday&&Number.isInteger(hour))matrix[days.indexOf(weekday)][hour]++;}
    return {heading:modeInfo[mode][0],x:`Hour (${zone})`,note:`All records in range, using ${zone}. Repeated hours when clocks turn back are combined.`,byWeekday:true,
      values:matrix.flatMap((hours,i)=>hours.map((total,h)=>({category:hourLabel(h),weekday:days[i],total})))};
  }
  if(mode==='hour')for(let i=0;i<24;i++)counts.set(hourLabel(i),0);
  for(const row of rows){
    if(spatial&&!row.match)continue;
    const key=mode==='site'?row.tower:mode==='sector'?row.cell:mode==='dest'?row.dest||'Not supplied':hourLabel(displayWeekdayHour(row.ts).hour);
    if(mode==='hour'&&!counts.has(key))continue;
    counts.set(key,(counts.get(key)||0)+1);
  }
  if(!counts.size)return {empty:'No matched calls in range.'};
  const entries=[...counts];
  if(mode!=='hour')entries.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const limit=mode==='hour'?24:15;
  const base=mode==='site'?'Matched calls only. Towers without IDs are grouped by coordinates.':spatial?'Matched calls only.':'All records in range.';
  return {heading:modeInfo[mode][0],x:mode==='hour'?`Hour (${zone})`:modeInfo[mode][1],note:entries.length>limit?`${base} Top ${limit} of ${entries.length} groups by call count.`:base,
    values:entries.slice(0,limit).map(([category,total])=>({category,total}))};
}

export function renderCallChart(parent,mode,rows){
  const data=chartData(mode,rows);
  const make=(tag,content,p=parent)=>{const element=document.createElement(tag);element.textContent=content;p.append(element);return element;};
  if(data.empty){make('p',data.empty);return ()=>{};}
  make('h3',data.heading).className='call-chart-heading';
  make('p',data.note+(data.byWeekday||mode==='hour'?' Scroll across to see all hours.':'')).className='call-chart-note';
  if(data.byWeekday){renderWeekHeatmap(make,data);return ()=>{};}
  const status=make('div','Loading chart…');status.setAttribute('role','status');
  const plot=make('div','');plot.className=`call-chart-plot${mode==='hour'?' call-chart-wide':''}`;
  const details=make('details','');details.className='call-chart-data';make('summary','View chart data',details);
  details.addEventListener('toggle',()=>{
    if(!details.open||details.querySelector('table'))return;
    const table=make('table','',details),head=make('thead','',table),header=make('tr','',head),body=make('tbody','',table);
    for(const label of [data.x,'Calls']){const cell=make('th',label,header);cell.scope='col';}
    for(const row of data.values){const tr=make('tr','',body);for(const v of [row.category,row.total])make('td',String(v),tr);}
  });
  let disposed=false,layer,chart,loading;
  const timeout=setTimeout(()=>errorMessage(),18000);
  const errorMessage=()=>{clearTimeout(timeout);if(!disposed){status.textContent='Chart unavailable. Open View chart data for the table.';plot.hidden=true;}};
  (async()=>{
    const [{createModel},FeatureLayer]=await loadCharts();
    if(disposed)return;
    const fields=[{name:'ObjectID',alias:'Object ID',type:'oid'},{name:'category',alias:data.x,type:'string'}];
    fields.push({name:'total',alias:'Calls',type:'integer'});
    layer=new FeatureLayer({objectIdField:'ObjectID',geometryType:null,fields,source:data.values.map((attributes,i)=>({attributes:{ObjectID:i+1,...attributes}}))});
    loading=createModel({layer,chartType:'barChart'});
    const model=await loading;
    if(disposed)return;
    model.xAxisField='category';
    model.aggregationType='sum';
    model.numericFields=['total'];
    model.rotated=mode!=='hour';
    model.legendVisibility=false;
    model.setAxisTitleText('Calls',1);
    model.chartTitleVisibility=false;
    model.colorMatch=false;
    model.setSeriesColor([0,140,191,255],0);
    chart=document.createElement('arcgis-chart');
    chart.setAttribute('aria-label',data.heading);
    chart.animationsEnabled=false;
    chart.timeZone=displayTimeZone();
    chart.skipChartCreationQueue=true;
    chart.addEventListener('arcgisRenderingComplete',()=>{clearTimeout(timeout);if(!disposed){status.textContent='';plot.hidden=false;}});
    chart.addEventListener('arcgisDataProcessError',errorMessage);
    chart.addEventListener('arcgisRuntimeError',errorMessage);
    chart.model=model;
    plot.append(chart);
  })().catch(error=>{if(!disposed){console.warn('ArcGIS chart initialization failed:',error?.name);errorMessage();}});
  return ()=>{disposed=true;clearTimeout(timeout);chart?.remove();if(layer){const release=()=>layer.destroy();if(loading&&!chart)loading.then(release,release);else release();}};
}
