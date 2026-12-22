// This log stores action metadata only. Never pass raw form values, service messages,
// filenames, URLs, coordinates or case identifiers to recordSessionAction.
const entries=[];
const listeners=new Set();
const limit=10000;
let sequence=0;
export function recordSessionAction(area,action){
  entries.push({number:++sequence,time:new Date().toISOString(),area,action});
  if(entries.length>limit)entries.shift();
  for(const notify of listeners)notify();
}

const actionLabels=new Set([
  'Load towers','Match calls','Map','Print','Timeline','Charts','Records','Settings','2D','3D by time','Back to 2D map',
  'Validate call inputs','Validate tower inputs','Run tower job','Run call matching','Publish','Publish layers to Portal','Publish private layers','Clear session',
  'Print map & records','Previous','Next','Play','Pause','Full range','Zoom to results',
  'Browse portal layers','Add selected','Clear selection','Load more','Search','Zoom to','Remove','Reset transparency','View chart data',
  'Switch to light mode','Switch to dark mode','CSV field mappings','Close','Cancel','Copy error details','Retry result retrieval',
  'Copy tower job inputs','Generate tower sectors','Run tool','Edit','Duplicate','Reset','Delete','Save','New profile','Open Portal item','Sign in to ArcGIS Enterprise','Retry sign-in'
]);
const scopes=Object.assign(Object.create(null),{
  'workflow-sites':'Towers','workflow-calls':'Call matching','workflow-layers':'Map','workflow-explore':'Report',
  'panel-footer':'Timeline','panel-right':'Review / Settings','publish-dialog':'Publish','workflow-publish':'Publish',
  'csv-mapping-dialog':'CSV mapping profiles','analysis-map':'2D map','analysis-scene':'3D map',
  'workflow-rail':'Workflow','analysis-rail':'Analysis panels','portal-layer-browser':'Portal layers'
});
const fields=new Map([
  ['report-title','Report title'],['report-production-date','Production date'],['report-author','Report author'],['report-notes','Report notes'],
  ['display-time-zone','Display time zone'],['show-call-labels','Show call labels'],['publish-folder-name','Portal folder name'],['portal-layer-scope','Portal browse scope']
]);
export function captureSessionActions(){
  const area=path=>path.map(node=>scopes[node.id]).find(Boolean)||'Workspace';
  const under=(path,id)=>path.some(node=>node.id===id);
  const onClick=event=>{
    const path=event.composedPath();
    if(under(path,'session-log'))return;
    const scope=area(path);
    if(under(path,'analysis-layer-list'))return; // The list records its own committed changes.
    const control=path.find(node=>node.localName==='calcite-button')||path.find(node=>['button','a','summary'].includes(node.localName));
    if(!control||control.disabled)return;
    if(path.some(node=>node.localName==='arcgis-zoom')){recordSessionAction(scope,'Use zoom control');return;}
    if(path.some(node=>node.localName==='arcgis-basemap-gallery')){recordSessionAction(scope,'Use basemap gallery');return;}
    if(control.closest?.('calcite-checkbox, calcite-select, calcite-slider, calcite-input, calcite-input-number'))return;
    const label=(control.textContent||'').trim();
    const action=actionLabels.has(label)?label:control.localName==='summary'?'Expand or collapse details':control.localName==='a'?'Open link':'Use control';
    recordSessionAction(scope,action);
  };
  const onChange=event=>{
    const target=event.target,path=event.composedPath();
    if(under(path,'session-log')||under(path,'analysis-layer-list')||target.type==='file')return;
    if(event.type==='change'&&!['input','select','textarea'].includes(target.localName))return;
    const label=fields.get(target.id);
    const isToggle=event.type==='calciteCheckboxChange'||target.type==='checkbox';
    const action=(label??(isToggle?'Option':target.localName==='select'||event.type==='calciteSelectChange'?'Selection':'Field'));
    recordSessionAction(area(path),isToggle?`${action}: ${target.checked?'on':'off'}`:`${action} changed`);
  };
  const onSubmit=event=>{const path=event.composedPath();if(!under(path,'session-log'))recordSessionAction(area(path),'Submit form');};
  const handlers={click:onClick,change:onChange,calciteSelectChange:onChange,calciteCheckboxChange:onChange,calciteInputChange:onChange,calciteInputNumberChange:onChange,submit:onSubmit};
  for(const [event,fn] of Object.entries(handlers))document.addEventListener(event,fn,true);
  return ()=>{for(const [event,fn] of Object.entries(handlers))document.removeEventListener(event,fn,true);};
}

const format=entry=>`${entry.number}. ${entry.time} | ${entry.area} | ${entry.action}`;
const omitted=()=>sequence-entries.length;
function logText(){
  return ['Cell Phone Analysis — Session log','Timestamps are UTC.',...(omitted()?[`${omitted()} older actions omitted (session log limit).`]:[]),'',...entries.map(format),''].join('\n');
}

async function printLog(text){
  const frame=document.createElement('iframe');
  frame.title='Printable session log';frame.style.cssText='width:0;height:0;border:0;position:fixed';
  document.body.append(frame);
  try{
    const doc=frame.contentDocument;doc.title='Session log';doc.documentElement.lang='en';
    const style=doc.createElement('style');style.textContent='@page{margin:15mm}body{margin:0;color:#152733;font:10pt/1.45 system-ui,sans-serif}h1{font-size:17pt}pre{font:9pt/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere}';doc.head.append(style);
    const heading=doc.createElement('h1');heading.textContent='Session log';doc.body.append(heading);
    const body=doc.createElement('pre');body.textContent=text.split('\n').slice(1).join('\n');doc.body.append(body);
    const win=frame.contentWindow;
    win.addEventListener('afterprint',()=>frame.remove(),{once:true});
    win.focus();win.print();
  }catch(error){frame.remove();throw error;}
}

export function mountSessionLog(parent){
  const make=(tag,host,text)=>{const el=document.createElement(tag);el.textContent=text??'';host.append(el);return el;};
  const section=make('section',parent);section.id='session-log';section.setAttribute('aria-labelledby','session-log-heading');
  const heading=make('h3',section,'Session log');heading.id='session-log-heading';
  make('p',section,'Actions are timestamped in UTC and kept in this tab until reload or close. The log does not include case data, filenames, search terms, or text you enter. Clear session keeps this activity history.');
  const actions=make('div',section);actions.className='session-log-actions';
  const download=make('calcite-button',actions,'Download log');download.appearance='outline';
  const print=make('calcite-button',actions,'Print log');print.appearance='outline';
  const details=make('details',section);
  const summary=make('summary',details);
  make('p',details,'Shows up to 100 recent actions. Print or download includes up to 10,000 retained actions.');
  const preview=make('pre',details);preview.tabIndex=0;preview.setAttribute('aria-label','Recent session actions');
  const status=make('p',section);status.setAttribute('role','status');
  const update=()=>{
    summary.textContent=`Recent activity (${entries.length}${omitted()?' retained':''})`;
    if(details.open)preview.textContent=entries.slice(-100).reverse().map(format).join('\n')||'No actions recorded.';
  };
  details.addEventListener('toggle',update);listeners.add(update);update();
  download.onclick=()=>{
    recordSessionAction('Session log','Download log requested');
    const url=URL.createObjectURL(new Blob([logText()],{type:'text/plain;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=`session-log-${new Date().toISOString().slice(0,10)}.txt`;
    section.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    status.textContent='Session log download requested.';
  };
  print.onclick=async()=>{
    recordSessionAction('Session log','Print log requested');
    try{await printLog(logText());status.textContent='Session log sent to the browser print dialog.';}
    catch{status.textContent='Could not open the print dialog. Download the log instead.';recordSessionAction('Session log','Could not open print dialog');}
  };
  return ()=>{listeners.delete(update);section.remove();};
}
