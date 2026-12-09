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
const weekdayColors=[[67,154,220],[233,125,54],[90,173,111],[181,134,226],[208,169,52],[46,181,184],[225,108,151]];
const modeInfo={sector:['Calls by sector','Sector'],site:['Calls by tower','Tower'],dest:['Calls by destination','Destination'],hour:['Calls by hour','Hour'],week:['Calls by weekday and hour','Hour']};

export function chartData(mode,rows){
  const zone=displayTimeZone();
  const spatial=mode==='sector'||mode==='site';
  if(mode==='dest'&&!rows.some(row=>row.dest))return {empty:'No destination values in this range. Load the call CSV and map its destination column.'};
  const counts=new Map();
  if(mode==='week'){
    const matrix=days.map(()=>Array(24).fill(0));
    for(const {ts} of rows){const {weekday,hour}=displayWeekdayHour(ts);if(weekday&&Number.isInteger(hour))matrix[days.indexOf(weekday)][hour]++;}
    return {heading:modeInfo[mode][0],x:`Hour (${zone})`,note:`All call records in the selected range, grouped by weekday and hour in ${zone}. Repeated hours at daylight-saving transitions are combined.`,byWeekday:true,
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
  const base=mode==='site'?'Matched calls only. Towers without an ID are grouped by coordinates.':spatial?'Matched calls only.':'All call records in the selected range.';
  return {heading:modeInfo[mode][0],x:mode==='hour'?`Hour (${zone})`:modeInfo[mode][1],note:entries.length>limit?`${base} Showing the top ${limit} of ${entries.length} groups.`:base,
    values:entries.slice(0,limit).map(([category,total])=>({category,total}))};
}

export function renderCallChart(parent,mode,rows){
  const data=chartData(mode,rows);
  const make=(tag,content,p=parent)=>{const element=document.createElement(tag);element.textContent=content;p.append(element);return element;};
  if(data.empty){make('p',data.empty);return ()=>{};}
  make('h3',data.heading).className='call-chart-heading';
  make('p',data.note+(data.byWeekday||mode==='hour'?' Scroll sideways to see all hours.':'')).className='call-chart-note';
  const status=make('div','Loading chart…');status.setAttribute('role','status');
  const plot=make('div','');plot.className=`call-chart-plot${data.byWeekday||mode==='hour'?' call-chart-wide':''}`;
  if(data.byWeekday){
    const key=make('ul','');key.className='call-chart-key';key.setAttribute('aria-label','Weekday color key');
    days.forEach((day,i)=>{const item=make('li',day,key);item.style.borderInlineStartColor=`rgb(${weekdayColors[i].join(',')})`;});
  }
  const details=make('details','');details.className='call-chart-data';make('summary','View chart data',details);
  details.addEventListener('toggle',()=>{
    if(!details.open||details.querySelector('table'))return;
    const table=make('table','',details),head=make('thead','',table),header=make('tr','',head),body=make('tbody','',table);
    for(const label of [...(data.byWeekday?['Weekday']:[]),data.x,'Calls']){const cell=make('th',label,header);cell.scope='col';}
    for(const row of data.values){const tr=make('tr','',body);for(const v of [...(data.byWeekday?[row.weekday]:[]),row.category,row.total])make('td',String(v),tr);}
  });
  let disposed=false,layer,chart,loading;
  const timeout=setTimeout(()=>errorMessage(),18000);
  const errorMessage=()=>{clearTimeout(timeout);if(!disposed){status.textContent='The ArcGIS chart could not render. You can still open View chart data.';plot.hidden=true;}};
  (async()=>{
    const [{createModel},FeatureLayer]=await loadCharts();
    if(disposed)return;
    const fields=[{name:'ObjectID',alias:'Object ID',type:'oid'},{name:'category',alias:data.x,type:'string'}];
    const series=data.byWeekday?days:['total'];
    fields.push(...series.map(name=>({name,alias:data.byWeekday?name:'Calls',type:'integer'})));
    const records=data.byWeekday?Array.from({length:24},(_,h)=>({category:hourLabel(h),...Object.fromEntries(days.map((day,i)=>[day,data.values[i*24+h].total]))})):data.values;
    layer=new FeatureLayer({objectIdField:'ObjectID',geometryType:null,fields,source:records.map((attributes,i)=>({attributes:{ObjectID:i+1,...attributes}}))});
    loading=createModel({layer,chartType:'barChart'});
    const model=await loading;
    if(disposed)return;
    model.xAxisField='category';
    model.aggregationType='sum';
    model.numericFields=series;
    model.rotated=!data.byWeekday&&mode!=='hour';
    model.legendVisibility=false;
    model.setAxisTitleText('Calls',1);
    model.chartTitleVisibility=false;
    model.colorMatch=false;
    if(data.byWeekday){
      model.stackedType='stacked';
      weekdayColors.forEach((rgb,i)=>model.setSeriesColor([...rgb,255],i));
    }
    else model.setSeriesColor([0,140,191,255],0);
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
