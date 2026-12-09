// Keep only message fields, never raw error objects, request URLs or payloads.
export function diagnosticRedactor(params) {
  const values=new Set();
  function collect(value) {
    if (!value || typeof value!=='object') return;
    if(Array.isArray(value.features)) {
      for(const row of value.features) for(const [key,v] of Object.entries(row.attributes||{})) {
        if (/^(objectid|fid|oid)/i.test(key) || !['string','number'].includes(typeof v)) continue;
        if(String(v).length>=3) values.add(String(v));
      }
      return;
    }
    for (const v of Object.values(value)) collect(v);
  }
  collect(params);
  // Server messages are bounded, and redaction matches exact submitted values without
  // interpolating case data into a regular expression.
  return text=>String(text).slice(0,16000)
    .replace(/https?:\/\/[^\s<>"']+/gi,'[URL removed]')
    .replace(/\b(?:Bearer\s+|(?:access[_-]?token|refresh[_-]?token|token|client[_-]?secret|authorization)\s*[=:]\s*["']?)[^\s,;"'&]+/gi,'[credential removed]')
    .replace(/(?:^|[\r\n])[ \t]*[\[{][\s\S]*$/,'\n[structured data removed]')
    .replace(/[-+]?\d[\d ().-]{5,}\d/g,value=>values.has(value.trim())||value.replace(/\D/g,'').length>=7?'[number removed]':value)
    .replace(/[\p{L}\p{N}_+@|.:-]+/gu,word=>values.has(word)?'[case value removed]':word)
    .replace(/[\p{L}\p{N}_+@|.:-]+/gu,word=>values.has(word.replace(/[.:]+$/,''))?'[case value removed]':word);
}

export function arcgisMessages(error, redact) {
  const lines=[];
  function add(value) {
    if (typeof value==='string' && value.trim() && lines.length<60) {
      const line=redact(value).trim(); if(line&&!lines.includes(line))lines.push(line);
    } else if(Array.isArray(value)) for(const item of value.slice(0,60))add(item);
    else if(value&&typeof value==='object' && typeof value.description==='string')add(value.description);
  }
  const details=error?.details;
  const server=details?.raw?.error ?? details?.raw ?? error?.error;
  const code=server?.code??details?.httpStatus??details?.code??error?.code;
  if ((typeof code==='number'||typeof code==='string') && /^\d{3,6}$/.test(String(code))) lines.push(`ArcGIS / HTTP code: ${code}`);
  add(server?.message);add(server?.details);add(server?.messages);
  add(error?.message);add(details?.messages);add(details?.message);add(details?.jobInfo?.messages);add(error?.jobInfo?.messages);add(error?.messages);
  if(Array.isArray(details))add(details);
  return lines;
}

export class JobDiagnostic extends Error {
  constructor(summary, fields) { super(summary); this.diagnostic=fields; }
}

export function jobErrorPanel(parent) {
  const make=(tag,text,p)=>{const e=document.createElement(tag);e.textContent=text;p.append(e);return e;};
  const details=make('details','',parent);details.hidden=true;
  make('summary','ArcGIS error details',details);
  const report=make('pre','',details);report.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:inherit';
  make('p','Review these details and share them only through your approved support channel. Server messages can contain sensitive text.',details);
  const copy=make('calcite-button','Copy error details',details);copy.scale='s';copy.appearance='outline';
  const copyState=make('p','',details);copyState.setAttribute('role','status');
  const retry=make('calcite-button','Retry result retrieval',parent);retry.hidden=true;retry.scale='s';retry.appearance='outline';
  let handler;
  copy.onclick=async()=>{
    try {await navigator.clipboard.writeText(report.textContent);copyState.textContent='Error details copied.';}
    catch {
      const selection=window.getSelection(), range=document.createRange();
      range.selectNodeContents(report);selection?.removeAllRanges();selection?.addRange(range);
      copyState.textContent='Clipboard unavailable. Select and copy the details manually.';
    }
  };
  retry.onclick=()=>handler?.();
  return {
    clear(){details.hidden=true;details.open=false;report.textContent='';copyState.textContent='';retry.hidden=true;handler=null;},
    busy(value){retry.disabled=value;retry.loading=value;},
    show(error,tool,onRetry){
      const d=error?.diagnostic??{tool,stage:'Apply results to map',messages:['The outputs could not be applied to the workspace. Check the input/result formats and reload the case if needed.']};
      report.textContent=[`Tool: ${d.tool}`,`Stage: ${d.stage}`,`Time (UTC): ${d.time??new Date().toISOString()}`,d.jobId&&`Job ID: ${d.jobId}`,d.status&&`ArcGIS status: ${d.status}`,d.failed?.length&&`Failed output${d.failed.length===1?'':'s'}: ${d.failed.join(', ')}`,'',...(d.messages?.length?d.messages:['No additional ArcGIS messages were available to the browser.'])].filter(v=>v!==false&&v!=null&&v!==0).join('\n');
      copyState.textContent='';details.hidden=false;
      handler=error?.retry&&onRetry?()=>onRetry(error.retry):null;retry.hidden=!handler;
    }
  };
}
