export async function install(id,{enterprise}) {
  const m=window.__prowork.module(id);
  const root=document.querySelector('#panel-left calcite-block');
  if(!enterprise) { m.setController({}); return; }
  let target, section, busy=false, sessionGeneration=0;
  const invalidator=e=>{if(e.composedPath().some(x=>x.localName==='calcite-button'&&['Clear session','Try fictional example'].includes(x.textContent?.trim())))sessionGeneration++;};
  document.querySelector('#panel-left').addEventListener('click',invalidator,true);
  function make(tag,text,parent){ const e=document.createElement(tag); if(text)e.textContent=text; parent.append(e); return e; }
  function attach(){
    const host=root.querySelector('[data-coverage-mapping]');
    if(!host||host===target)return;
    section?.remove(); target=host;
    const pane=section=make('div',null,host);
    make('p','Run sends the validated tower table to the configured ArcGIS Enterprise service. Sign in before opening a CSV.',pane);
    const label=make('calcite-label','Projected output coordinate system (WKID)',pane);
    const wkid=make('calcite-input-number',null,label); wkid.min='1'; wkid.step='1';
    const run=make('calcite-button','Run tower job',pane);
    const status=make('p',null,pane); status.setAttribute('role','status');
    run.addEventListener('click',async()=>{
      if(busy){status.textContent='Another tower job is in progress in this tab.';return;}
      const coverage=window.__app['cdr-tower-import-coverage'];
      const input=coverage?.getInputs?.();
      if(!input){status.textContent='Validate your tower CSV first.';return;}
      const generation=sessionGeneration;
      if(!confirm('Send the validated tower table to the configured ArcGIS Enterprise service?')) return;
      busy=true; run.loading=true; run.disabled=true;
      status.textContent='Checking your Portal session and submitting…';
      try {
        const results=await enterprise.run(input,Number(wkid.value),message=>status.textContent=message);
        if(!pane.isConnected || generation!==sessionGeneration || coverage!==window.__app['cdr-tower-import-coverage'] || input!==coverage.getInputs()) {
          status.textContent='The job completed, but the tower inputs or session changed. The results were not applied.'; return;
        }
        window.__app['cdr-workspace'].applyTowerResult(results);
        status.textContent='Tower points and sectors added to the map.';
      } catch(error) {
        const msg=String(error?.message||'');
        status.textContent=/^(Sign in to Portal|Enter an appropriate|ArcGIS returned incomplete|Missing, incomplete|Another ArcGIS job|No job ID|Job )/.test(msg)?msg:'The tower job or result retrieval failed. Check Portal access, service permissions and browser CORS settings. No result was applied.';
      } finally {busy=false; run.loading=false; run.disabled=false;}
    });
  }
  const observer=new MutationObserver(attach);
  observer.observe(root,{subtree:true,childList:true}); attach();
  m.onTeardown(()=>{observer.disconnect();section?.remove();document.querySelector('#panel-left').removeEventListener('click',invalidator,true);});
  m.setController({});
}
