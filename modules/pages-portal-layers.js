const layerTypes=['Feature Service','Map Service','Image Service','Vector Tile Service','Scene Service','Stream Service','WMS','WMTS','WFS','OGCFeatureServer','KML','GeoJSON','CSV','Tile Layer','Group Layer','3D Tiles Service','Building Scene Layer','Oriented Imagery Layer','Web Tile Layer'];
const layerQuery=`(typekeywords:"Layer" OR ${layerTypes.map(t=>`type:"${t}"`).join(' OR ')})`;

export async function install(id,{enterprise}) {
  const mod=window.__prowork.module(id), mapElement=document.querySelector('arcgis-map');
  const {map,view}=mapElement;
  const make=(tag,parent,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
  const expand=make('arcgis-expand',mapElement);expand.id='portal-layer-widget';expand.slot='top-right';expand.expandIcon='layers';expand.expandTooltip='Add portal layers';expand.collapseTooltip='Close portal layers';
  const panel=make('section',expand);panel.className='portal-layer-panel';panel.setAttribute('aria-labelledby','portal-layer-heading');
  const heading=make('h2',panel,'Add portal layers');heading.id='portal-layer-heading';
  const form=make('form',panel);const label=make('label',form,'Search portal layers');label.htmlFor='portal-layer-search';
  const controls=make('div',form);controls.className='portal-layer-actions';
  const input=make('input',controls);input.id=label.htmlFor;input.type='search';input.maxLength=150;input.placeholder='Name, tag, or item ID';input.autocomplete='off';
  const search=make('button',controls,'Search');search.type='submit';
  const status=make('p',panel);status.setAttribute('role','status');
  const results=make('ul',panel);results.className='portal-layer-results';results.setAttribute('aria-label','Portal search results');
  const more=make('button',panel,'Load more');more.type='button';more.hidden=true;
  const addedSection=make('section',panel);addedSection.hidden=true;make('h3',addedSection,'Added to this map');const addedList=make('ul',addedSection);
  const entries=new Map(), added=new Map(), pending=new Map();let revision=0, epoch=0, portalPromise, next, dead=false, searched=false;
  const ready=()=>Boolean(enterprise?.portalUrl&&enterprise?.isSignedIn());
  function syncSignIn(){search.disabled=input.disabled=!ready();if(!ready())status.textContent=enterprise?.portalUrl?'Sign in to Portal to browse layers.':'No portal is configured for this deployment.';else if(!searched)status.textContent='Enter a search term or leave it blank to browse layers.';}
  async function getPortal(){
    if(!portalPromise)portalPromise=$arcgis.import('@arcgis/core/portal/Portal.js').then(async Portal=>{
      const portal=new Portal({url:enterprise.portalUrl,authMode:'auto'});await portal.load();return portal;
    }).catch(error=>{portalPromise=null;throw error;});
    return portalPromise;
  }
  function redraw(){
    results.replaceChildren();
    for(const item of entries.values()){
      const li=make('li',results);make('strong',li,item.title||'Untitled layer');make('small',li,[item.type,item.owner].filter(Boolean).join(' · '));
      const button=make('button',li,added.has(item.id)?'Added':pending.has(item.id)?'Adding…':'Add to map');button.type='button';button.disabled=added.has(item.id)||pending.has(item.id);button.setAttribute('aria-label',`${button.textContent}: ${item.title}`);button.onclick=()=>add(item);
    }
    addedList.replaceChildren();addedSection.hidden=!added.size;
    for(const [key,{item,layer}] of added){
      const li=make('li',addedList);make('strong',li,item.title);const actions=make('div',li);actions.className='portal-layer-actions';
      const visibility=make('button',actions,layer.visible?'Hide':'Show');visibility.type='button';visibility.onclick=()=>{layer.visible=!layer.visible;visibility.textContent=layer.visible?'Hide':'Show';};visibility.setAttribute('aria-label',`Toggle visibility: ${item.title}`);
      if(layer.fullExtent){const zoom=make('button',actions,'Zoom to');zoom.type='button';zoom.onclick=()=>view.goTo(layer.fullExtent).catch(error=>{if(error.name!=='AbortError')status.textContent='Could not zoom to this layer.';});}
      const remove=make('button',actions,'Remove');remove.type='button';remove.setAttribute('aria-label',`Remove: ${item.title}`);remove.onclick=()=>{removeLayer(key);redraw();status.textContent=`Removed ${item.title}.`;};
    }
  }
  function removeLayer(key){const existing=added.get(key);if(!existing)return;const {layer}=existing;map.remove(layer);layer.destroy();added.delete(key);}
  async function add(item){
    if(!ready()||added.has(item.id)||pending.has(item.id))return;
    const generation=epoch, operation={};pending.set(item.id,operation);redraw();status.textContent=`Adding ${item.title}…`;let layer,success=false;
    const current=()=>!dead&&generation===epoch;
    try{
      const Layer=await $arcgis.import('@arcgis/core/layers/Layer.js');layer=await Layer.fromPortalItem({portalItem:item});operation.layer=layer;await layer.load();
      if(!current())return;
      if(layer.isTable)throw Error('table');
      map.add(layer,0);await view.whenLayerView(layer);
      if(!current())return;
      added.set(item.id,{item,layer});success=true;status.textContent=`Added ${item.title}.`;
    }catch{if(current())status.textContent=`Could not add ${item.title}. It may be unavailable, a table, or unsupported in a 2D map.`;}
    finally{
      if(layer&&!success&&operation.layer===layer){if(map.layers.includes(layer))map.remove(layer);layer.destroy();}
      if(pending.get(item.id)===operation)pending.delete(item.id);
      if(current())redraw();
    }
  }
  async function query(append=false){
    if(!ready()){syncSignIn();return;}
    const version=++revision;searched=true;
    const term=input.value.trim();const escaped=term.replace(/[\\"]/g,'\\$&');
    const params=append?next:{query:`${layerQuery}${term?` AND ${/^[\da-f]{32}$/i.test(term)?`id:${term}`:`"${escaped}"`}`:''}`,num:16,sortField:'title',sortOrder:'asc'};
    if(!params)return;
    if(!append){entries.clear();redraw();}
    more.hidden=true;status.textContent='Searching portal…';
    try{
      const portal=await getPortal();const page=await portal.queryItems(params);
      if(dead||version!==revision)return;
      for(const item of page.results)if(item.isLayer||layerTypes.includes(item.type))entries.set(item.id,item);
      next=page.nextQueryParams?.start>0?page.nextQueryParams:null;more.hidden=!next;redraw();
      status.textContent=entries.size?`Showing ${entries.size} layer items.`:next?'No compatible items on this page. Load more to keep browsing.':'No matching layers found.';
    }catch{if(!dead&&version===revision){more.hidden=!append;status.textContent='Could not search the portal. Check your sign-in and connection, then try again.';}}
  }
  form.onsubmit=event=>{event.preventDefault();void query();};more.onclick=()=>void query(true);
  function clear(){
    epoch++;revision++;next=null;more.hidden=true;entries.clear();input.value='';searched=false;
    for(const op of pending.values())if(op.layer){if(map.layers.includes(op.layer))map.remove(op.layer);op.layer.destroy();op.layer=null;}
    pending.clear();for(const key of added.keys())removeLayer(key);
    if(!dead){redraw();syncSignIn();if(ready())status.textContent='Portal layers removed from this map.';}
  }
  window.addEventListener('cdr-portal-session-change',syncSignIn);syncSignIn();
  mod.onTeardown(()=>{dead=true;revision++;window.removeEventListener('cdr-portal-session-change',syncSignIn);clear();expand.remove();});
  mod.setController({clear,hasLayers:()=>added.size>0,mapLayers:()=>[...added.values()].flatMap(({layer})=>[layer,...(layer.allLayers?.toArray()??[])])});
}
