import { recordSessionAction } from './session-log.js';
import { parameterHelp } from './parameter-help.js';
const layerTypes=['Feature Service','Map Service','Image Service','Vector Tile Service','Stream Service','WMS','WMTS','WFS','OGCFeatureServer','KML','GeoJSON','CSV','Tile Layer','Group Layer','Oriented Imagery Layer','Web Tile Layer'];
const layerQuery=`(${layerTypes.map(type=>`type:"${type}"`).join(' OR ')})`;
const quote=value=>`"${String(value).replace(/[\\"]/g,'\\$&')}"`;

export async function install(id,{enterprise}) {
  const mod=window.__prowork.module(id), mapElement=document.querySelector('arcgis-map');
  const {map,view}=mapElement, widget=document.getElementById('portal-layer-widget');
  const make=(tag,parent,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
  const button=(parent,text)=>{const el=make('button',parent,text);el.type='button';return el;};
  const panel=make('calcite-panel',widget);panel.id='portal-layer-browser';panel.className='portal-layer-panel';
  panel.closable=true;panel.setAttribute('aria-label','Add Data');
  const body=make('div',panel);body.className='portal-layer-content';
  const header=make('div',panel);header.slot='header-content';header.className='portal-layer-header';
  make('h2',header,'Add Data');
  const tabs=make('div',header);tabs.className='portal-layer-tabs';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Add Data views');
  const browseTab=button(tabs,'Portal'), addedTab=button(tabs,'Added (0)');
  const browse=make('div',body);browse.id='portal-layer-browse';browseTab.setAttribute('aria-controls',browse.id);
  const referenceNote=make('p',browse,'Added layers are for 2D map reference only.');referenceNote.className='portal-layer-note';
  const form=make('form',browse);
  function selectField(labelText,id,options){
    const field=make('div',form);
    const label=make('label',field,labelText);label.htmlFor=id;
    const select=make('select',field);select.id=id;
    for(const [value,text] of options)select.add(new Option(text,value));
    return select;
  }
  const scope=selectField('Content source','portal-layer-scope',[
    ['all','All accessible layers'],['mine','My content'],['groups','My groups'],['org','My organization']
  ]);
  const group=selectField('Group','portal-layer-group',[]);group.parentElement.hidden=true;
  parameterHelp(scope,'Where to search for reference layers: all accessible content, your content, your groups, or your organization.');
  parameterHelp(group,'The Portal group whose layers appear when browsing your groups.');
  const label=make('label',form,'Search layers');label.htmlFor='portal-layer-search';
  const controls=make('div',form);controls.className='portal-layer-actions';
  const input=make('input',controls);input.id=label.htmlFor;input.type='search';input.maxLength=150;input.placeholder='Title, tag, or item ID';input.autocomplete='off';
  parameterHelp(input,'A title, tag, or item ID to look for within the selected Portal scope.');
  const search=button(controls,'Search');search.type='submit';
  const status=make('p',browse);status.className='portal-layer-state';status.setAttribute('role','status');
  const resultBox=make('ul',browse);resultBox.className='portal-layer-results';resultBox.setAttribute('aria-label','Portal layer results');
  const more=button(browse,'Load more');more.hidden=true;
  const addedSection=make('section',body);addedSection.id='portal-layer-added';addedTab.setAttribute('aria-controls',addedSection.id);
  const addedEmpty=make('p',addedSection,'No reference layers added. Use Portal to find layers and add them to the map.');addedEmpty.className='portal-layer-state';
  const addedList=make('ul',addedSection);addedList.setAttribute('aria-label','Added reference layers');
  const footer=make('div',panel);footer.slot='footer';footer.className='portal-layer-footer';
  const feedback=make('p',footer);feedback.setAttribute('role','status');
  const toolbar=make('div',footer);toolbar.className='portal-layer-actions portal-layer-selection';
  const unselect=button(toolbar,'Clear selection'), addSelected=button(toolbar,'Add to map');
  let showingAdded=false;
  function showAdded(show){
    showingAdded=show;browse.hidden=show;addedSection.hidden=!show;toolbar.hidden=show;
    browseTab.setAttribute('aria-pressed',String(!show));addedTab.setAttribute('aria-pressed',String(show));
  }
  browseTab.onclick=()=>showAdded(false);addedTab.onclick=()=>showAdded(true);showAdded(false);
  const entries=new Map(), selected=new Map(), added=new Map(), pending=new Map();
  let revision=0, epoch=0, portalPromise, groupsPromise, next, querySource, dead=false, importing=false, wasReady=false, queried=false;
  const ready=()=>Boolean(enterprise?.portalUrl&&enterprise?.isSignedIn());
  function getPortal(){
    if(!portalPromise)portalPromise=$arcgis.import('@arcgis/core/portal/Portal.js').then(async Portal=>{
      const portal=new Portal({url:enterprise.portalUrl,authMode:'auto'});await portal.load();
      if(!portal.user?.username)throw Error('Portal did not return a signed-in user.');
      return portal;
    });
    return portalPromise;
  }
  function syncSelection(){
    addSelected.textContent=selected.size?`Add to map (${selected.size})`:'Add to map';
    addSelected.disabled=unselect.disabled=!ready()||!selected.size||importing;
  }
  function redrawResults(){
    resultBox.replaceChildren();
    for(const item of entries.values()){
      const title=item.title||'Untitled layer', li=make('li',resultBox);
      const row=make('label',li);row.className='portal-layer-result';
      const pick=make('input',row);pick.type='checkbox';pick.checked=selected.has(item.id);pick.disabled=added.has(item.id)||importing;
      parameterHelp(pick,'Select this layer to add it as a 2D map reference. It will not be used as an analysis input.');
      // Do not put credentials or private thumbnail URLs into DOM attributes.
      if(item.access==='public'&&item.thumbnailUrl){
        try{
          const url=new URL(item.thumbnailUrl);const portalUrl=new URL(enterprise.portalUrl);
          if(url.origin===portalUrl.origin&&!url.search&&!url.hash){
            const img=make('img',row);img.src=url.href;img.alt='';img.loading='lazy';img.addEventListener('error',()=>img.remove(),{once:true});
          }
        }catch{/* The title remains available without a thumbnail. */}
      }
      if(!row.querySelector('img')){const icon=make('calcite-icon',row);icon.icon='layers';icon.scale='s';icon.setAttribute('aria-hidden','true');}
      const detail=make('span',row);make('strong',detail,title);
      make('small',detail,[item.type,item.owner].filter(Boolean).join(' · ')+(added.has(item.id)?' · Added':''));
      pick.onchange=()=>{if(pick.checked)selected.set(item.id,item);else selected.delete(item.id);syncSelection();};
    }
    syncSelection();
  }
  function redrawAdded(){
    addedList.replaceChildren();addedEmpty.hidden=Boolean(added.size);addedTab.textContent=`Added (${added.size})`;
    for(const [key,{item,layer}] of added){
      const li=make('li',addedList);make('strong',li,item.title||'Untitled layer');const actions=make('div',li);actions.className='portal-layer-actions';
      if(layer.fullExtent){const zoom=button(actions,'Zoom to');zoom.onclick=()=>view.goTo(layer.fullExtent).catch(error=>{if(error.name!=='AbortError')feedback.textContent='Could not zoom to this layer.';});}
      const remove=button(actions,'Remove');remove.setAttribute('aria-label',`Remove ${item.title||'layer'}`);remove.onclick=()=>{removeLayer(key);redrawAdded();redrawResults();feedback.textContent=`Removed ${item.title||'layer'}.`;};
    }
  }
  function removeLayer(key){const existing=added.get(key);if(!existing)return;map.remove(existing.layer);existing.layer.destroy();added.delete(key);}
  async function add(item,generation){
    const current=()=>!dead&&ready()&&generation===epoch;
    if(!current()||added.has(item.id)||pending.has(item.id))return false;
    const operation={};pending.set(item.id,operation);let layer,success=false;
    try{
      const Layer=await $arcgis.import('@arcgis/core/layers/Layer.js');if(!current())return false;
      layer=await Layer.fromPortalItem({portalItem:item});operation.layer=layer;if(!current())return false;
      await layer.load();if(!current()||layer.isTable)return false;
      map.add(layer,0);await view.whenLayerView(layer);if(!current())return false;
      added.set(item.id,{item,layer});selected.delete(item.id);success=true;
      return true;
    }catch{return false;}
    finally{
      if(layer&&!success&&operation.layer===layer){if(map.layers.includes(layer))map.remove(layer);layer.destroy();}
      if(pending.get(item.id)===operation)pending.delete(item.id);
    }
  }
  async function addBatch(){
    if(importing||!ready()||!selected.size)return;
    const generation=epoch, items=[...selected.values()], failed=[];let count=0;
    importing=true;redrawResults();
    for(let i=0;i<items.length&&generation===epoch;i++){
      feedback.textContent=`Adding layer ${i+1} of ${items.length}…`;
      if(await add(items[i],generation))count++;else failed.push(items[i].title||'Untitled layer');
    }
    if(generation!==epoch||dead)return;
    importing=false;redrawAdded();redrawResults();
    recordSessionAction('Portal layers',`Add layers: ${count} added, ${failed.length} not added`);
    feedback.textContent=`Added ${count} ${count===1?'layer':'layers'}.${failed.length?` Could not add ${failed.length}: ${failed.join(', ')}. Check layer access and 2D map support.`:''}`;
    if(widget.expanded&&!showingAdded){if(addSelected.disabled)status.focus();else addSelected.focus();}
  }
  status.tabIndex=-1;
  async function query(append=false){
    if(!ready()||dead)return;
    if(append&&!next)return;
    queried=true;
    const version=++revision, mode=scope.value, term=input.value.trim(), current=()=>!dead&&ready()&&revision===version;
    if(!append){next=null;entries.clear();redrawResults();}
    more.hidden=true;status.textContent=mode==='groups'&&!groupsPromise?'Loading your groups…':'Loading portal layers…';
    try{
      const portal=await getPortal();if(!current())return;
      if(!append){
        querySource=portal;
        let filter='';
        if(mode==='mine')filter=` AND owner:${quote(portal.user.username)}`;
        if(mode==='org'){
          if(!portal.id){status.textContent='Cannot browse by organization: Portal did not provide an organization ID.';return;}
          filter=` AND orgid:${quote(portal.id)}`;
        }
        if(mode==='groups'){
          groupsPromise??=portal.user.fetchGroups().catch(error=>{groupsPromise=null;throw error;});
          const groups=await groupsPromise;if(!current())return;
          const previous=group.value;
          group.replaceChildren(...groups.map(g=>new Option(g.title||'Untitled group',g.id)));
          if(groups.some(g=>g.id===previous))group.value=previous;
          group.disabled=!groups.length;
          querySource=groups.find(g=>g.id===group.value);
          if(!querySource){status.textContent='You do not belong to any portal groups.';return;}
        }
        next={query:`${layerQuery}${filter}${term?` AND ${/^[\da-f]{32}$/i.test(term)?`id:${term}`:quote(term)}`:''}`,num:16,sortField:'title',sortOrder:'asc'};
      }
      const page=await querySource.queryItems(next);if(!current())return;
      for(const item of page.results??[])if(item.id&&layerTypes.includes(item.type))entries.set(item.id,item);
      next=page.nextQueryParams?.start>0?page.nextQueryParams:null;more.hidden=!next;redrawResults();
      status.textContent=entries.size?`Showing ${entries.size} ${entries.size===1?'layer':'layers'}.`:next?'No compatible layers on this page. Load more to continue.':'No matching layers in this scope.';
    }catch{
      if(!current())return;
      portalPromise=null;more.hidden=!append;
      status.textContent='Could not load layers. Check your Portal sign-in and connection, then try again.';
    }
  }
  function clear(){
    epoch++;revision++;queried=false;next=null;querySource=null;more.hidden=true;entries.clear();selected.clear();input.value='';feedback.textContent='';importing=false;
    for(const op of pending.values())if(op.layer){if(map.layers.includes(op.layer))map.remove(op.layer);op.layer.destroy();op.layer=null;}
    pending.clear();for(const key of added.keys())removeLayer(key);
    if(!dead){redrawAdded();redrawResults();}
  }
  function syncSignIn(){
    const active=ready();form.querySelectorAll('input,select,button').forEach(el=>{el.disabled=!active;});
    if(!active){
      portalPromise=groupsPromise=null;
      if(wasReady)clear();
      status.textContent=enterprise?.portalUrl?'Sign in to Portal to browse layers.':'No Portal is configured.';
    }else if(!wasReady){
      status.textContent='Browse or search for layers you can access.';
      if(widget.expanded)void query();
    }
    wasReady=active;syncSelection();
  }
  form.onsubmit=event=>{event.preventDefault();void query();};
  scope.onchange=()=>{group.parentElement.hidden=scope.value!=='groups';void query();};
  group.onchange=()=>void query();more.onclick=()=>void query(true);
  addSelected.onclick=()=>void addBatch();unselect.onclick=()=>{selected.clear();redrawResults();status.focus();};
  const onExpand=event=>{if(event.target===widget&&widget.expanded&&!queried)void query();};
  widget.addEventListener('arcgisPropertyChange',onExpand);
  panel.addEventListener('calcitePanelClose',()=>{widget.expanded=false;panel.closed=false;});
  window.addEventListener('cdr-portal-session-change',syncSignIn);syncSignIn();
  mod.onTeardown(()=>{dead=true;widget.removeEventListener('arcgisPropertyChange',onExpand);window.removeEventListener('cdr-portal-session-change',syncSignIn);clear();panel.remove();});
  mod.setController({clear(){clear();showAdded(false);if(ready()){if(widget.expanded)void query();else status.textContent='Browse or search for layers you can access.';}},hasLayers:()=>added.size>0,mapLayers:()=>[...added.values()].flatMap(({layer})=>[layer,...(layer.allLayers?.toArray()??[])])});
}
