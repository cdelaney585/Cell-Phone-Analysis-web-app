import { mountSectorUsage } from './analysis-sector-usage.js';
import { createCommunicationLinksUI } from './analysis-communication-links.js';
import { mountDeviceComparison } from './analysis-device-comparison.js';
import { displayTimeChange, formatDisplayTime } from './display-time.js';

const selectedFill = count => [61,131,255,0.26 + 0.11 * Math.min(4,count-1)];
const selectedOutline = '#6ea9ff', comparisonOutline = '#ffbf42';

const joinId = attrs => {
  const id = attrs?.UNIQUEID ?? attrs?.uniqueid;
  return typeof id === 'string' && id.trim() ? id : null;
};
const polygonKey = (set, feature) => {
  const { rings, spatialReference = set.spatialReference } = feature.geometry ?? {};
  const sr = spatialReference?.latestWkid ?? spatialReference?.wkid ?? spatialReference?.wkt;
  if (!sr || !Array.isArray(rings) || !rings.length || !rings.every(r =>
    Array.isArray(r) && r.length >= 4 && r.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) &&
    r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1])) return null;
  return JSON.stringify([sr, rings]);
};
const eventKey = (id, sub, ts) => JSON.stringify([id, sub, ts]);

// Do not select the first geometry for a duplicate key. For uploaded rows also
// require one-to-one corroboration in the active call results and the same
// modeled footprint as the active inventory. No coercion or fuzzy geometry join.
export function indexSectorGeometry({inventory, callSectors, rows, fictional}) {
  const inventoryById = new Map(), evidence = new Map(), sourceCounts = new Map();
  for (const feature of inventory?.features ?? []) {
    const id = joinId(feature.attributes);
    if (!id) continue;
    inventoryById.set(id, inventoryById.has(id) ? null : feature);
  }
  if (!fictional && inventoryById.size) {
    for (const row of rows ?? []) {
      const key = eventKey(row.cell, row.sub, row.ts);
      sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
    }
    for (const feature of callSectors?.features ?? []) {
      const attrs = feature.attributes;
      const id = joinId(attrs);
      if (!id || typeof attrs.SUBSCRIBER !== 'string' || !Number.isSafeInteger(attrs.STARTTIME)) continue;
      const key = eventKey(id, attrs.SUBSCRIBER, attrs.STARTTIME);
      const shape = polygonKey(callSectors, feature);
      evidence.set(key, evidence.has(key) ? null : shape);
    }
  }
  return (sectorId, sourceRows) => {
    const feature = inventoryById.get(sectorId);
    const shape = feature && polygonKey(inventory, feature);
    if (!shape || !sourceRows.length) return null;
    if (!fictional && !sourceRows.every(row => {
      const key = eventKey(row.cell, row.sub, row.ts);
      return sourceCounts.get(key) === 1 && evidence.get(key) === shape;
    })) return null;
    return feature;
  };
}

const add = (parent, type, text) => {
  const node = document.createElement(type);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
};
const button = (parent, text, action) => {
  const control = add(parent, 'calcite-button', text);
  control.setAttribute('scale','s');
  control.setAttribute('appearance','outline');
  control.addEventListener('click', action);
  return control;
};

export async function install(id) {
  const module = window.__prowork.module(id);
  const workspace = window.__app['cdr-workspace'];
  const map = window.__esriMap, view = window.__esriView;
  const [GraphicsLayer, Graphic, geometry] = await $arcgis.import([
    '@arcgis/core/layers/GraphicsLayer.js','@arcgis/core/Graphic.js','@arcgis/core/geometry/support/jsonUtils.js'
  ]);
  const overlay = new GraphicsLayer({ title:'Sector usage (review overlay)', listMode:'hide', popupEnabled:false });
  map.add(overlay);
  const panel = document.querySelector('#panel-right');
  const host = add(panel, 'div');
  host.className = 'panel-body review-analyses';
  add(host, 'p', 'Single-source review · Call timeline').className = 'review-context';
  const panes = Object.fromEntries(['sector-usage','links','device-comparison'].map(key => {
    const pane = add(host, 'div');
    pane.id = `review-${key}`;
    return [key,pane];
  }));
  const sectorPane = panes['sector-usage'];
  const sectorOutput = add(sectorPane,'div');
  const mapCard = add(sectorPane,'section');
  mapCard.className = 'review-card';
  add(mapCard,'h3','2D overlay');
  const mapHelp = add(mapCard,'p');
  mapHelp.setAttribute('role','status');
  const mapKey = add(mapCard,'ul');
  mapKey.className = 'review-map-key';
  for (const [count, label] of [
    [1,'Blue: 1 selected start'],
    [5,'Deep blue: 5+ selected starts'],
    [0,'Dashed gold: comparison only']
  ]) {
    const item = add(mapKey,'li');
    if (!count) item.dataset.comparisonOnly = '';
    const swatch = add(item,'span');
    swatch.setAttribute('aria-hidden','true');
    swatch.dataset.symbol = count ? 'selected' : 'comparison';
    swatch.style.setProperty('--sector-outline',count ? selectedOutline : comparisonOutline);
    swatch.style.setProperty('--sector-fill',`rgba(${(count ? selectedFill(count) : [255,191,66,.10]).join(',')})`);
    add(item,'span',label);
  }
  const zoom = button(mapCard,'Zoom to sectors',async () => {
    if (!overlay.graphics.length) return;
    workspace.closeScene();
    try {
      await view.goTo({target:overlay.graphics.toArray()},{animate:false});
      if (active === 'sector-usage' && matchMedia('(max-width: 1020px)').matches) {
        document.querySelector('#analysis-map').scrollIntoView({block:'nearest'});
      }
    }
    catch (error) { if (error.name !== 'AbortError' && active === 'sector-usage' && overlay.graphics.length) mapHelp.textContent='Could not zoom to sectors.'; }
  });
  const records = add(sectorPane,'section');
  records.id = 'sector-source-records';
  records.className = 'review-card';
  const linkScope = add(panes.links,'p');
  linkScope.className = 'review-note';
  const association = add(panes.links,'div');
  association.className = 'review-card';
  const label = add(association,'calcite-label');
  label.setAttribute('layout','inline');
  const confirm = add(label,'calcite-checkbox');
  label.append('I confirm from provider documentation that the mapped subscriber and destination are the two recorded endpoints.');
  const links = createCommunicationLinksUI(panes.links,{ formatTime:formatDisplayTime, recordedPairs:true, embedded:true });
  const devicePane = panes['device-comparison'];
  const deviceHelp = add(devicePane,'p');
  const deviceListeners = new Set();
  let active, state = workspace.analysisSnapshot(), revision = 0, sourceRows, rowIndex, geometryIndex, inventory, callSectors, lastWindow;
  const clearOverlay = () => {
    overlay.removeAll();
    zoom.disabled = true;
    mapKey.hidden = true;
  };
  function drillDown({sectorId,period,rowRefs,window,caseKey}) {
    if (state.caseKey !== caseKey || active !== 'sector-usage') return;
    const rows = rowRefs.map(ref=>rowIndex.get(ref)).filter(Boolean);
    records.replaceChildren();
    const heading = add(records,'h3',`${sectorId} · ${period === 'comparison' ? 'Comparison' : 'Selected'} records`);
    heading.tabIndex = -1;
    add(records,'p',`${formatDisplayTime(window.startMs)} – ${formatDisplayTime(window.endMs)}`);
    const list = add(records,'ol');
    const nav = add(records,'div');
    nav.className = 'review-pager';
    const prev = button(nav,'Previous records',()=>{paint(page-1); if (prev.disabled) next.focus();});
    const count = add(nav,'span');
    count.setAttribute('role','status');
    const next = button(nav,'Next records',()=>{paint(page+1); if (next.disabled) prev.focus();});
    const pageSize = 15;
    let page;
    function paint(index) {
      page = index;
      list.replaceChildren();
      list.start = page * pageSize + 1;
      for (const row of rows.slice(page*pageSize,(page+1)*pageSize)) {
        const item = add(list,'li');
        add(item,'strong',`${state.fictional?'Example record':'CSV record'} ${row.row} · ${formatDisplayTime(row.ts)}`);
        add(item,'div',`Reported sector: ${row.cell} · Subscriber: ${row.sub} · Mapped destination: ${row.dest || '—'}`);
        if (state.directionColumn) add(item,'div',`Direction (source): ${row.directionRaw || '—'}`);
        const original = state.originals?.[row.row-2];
        if (original) {
          const details = add(item,'details');
          add(details,'summary','Source CSV fields');
          const fields = add(details,'dl');
          for (const [index,key] of state.headers.entries()) { add(fields,'dt',key); add(fields,'dd',original[index] || '—'); }
        }
      }
      prev.disabled = page === 0;
      next.disabled = (page+1)*pageSize >= rows.length;
      count.textContent = `Page ${page+1} of ${Math.max(1,Math.ceil(rows.length/pageSize))}`;
    }
    nav.hidden = rows.length <= pageSize;
    paint(0);
    heading.focus();
  }
  const sectors = mountSectorUsage(sectorOutput,{
    getSnapshot:()=>state, formatTime:formatDisplayTime, onDrillDown:drillDown, embedded:true, afterScope:mapCard,
    onSummary(summary) {
      records.replaceChildren();
      clearOverlay();
      mapCard.hidden = true;
      if (active !== 'sector-usage' || !summary) return;
      mapCard.hidden = false;
      const mapped = [];
      for (const group of summary.sectors) {
        const rows = [...group.selectedRefs,...(group.comparisonRefs ?? [])].map(ref=>rowIndex.get(ref));
        const feature = rows.every(Boolean) && geometryIndex(group.sectorId, rows);
        if (!feature) continue;
        let shape;
        try { shape = geometry.fromJSON({...feature.geometry,spatialReference:feature.geometry.spatialReference ?? state.inventory.spatialReference}); }
        catch { continue; }
        if (shape?.type !== 'polygon') continue;
        const n = group.selectedCount;
        mapped.push(new Graphic({geometry:shape,
          attributes:{sectorId:group.sectorId,selectedCount:n,comparisonCount:group.comparisonCount},
          symbol:n ? {type:'simple-fill',color:selectedFill(n),outline:{color:selectedOutline,width:2}} :
            {type:'simple-fill',color:[255,191,66,0.10],outline:{color:comparisonOutline,width:2,style:'dash'}}}));
      }
      overlay.addMany(mapped);
      zoom.disabled = mapKey.hidden = !mapped.length;
      mapKey.querySelector('[data-comparison-only]').hidden = !summary.comparison;
      const skipped = summary.sectors.length - mapped.length;
      mapHelp.textContent = `${mapped.length} mapped${skipped ? ` · ${skipped} table only (no confirmed geometry match)` : ''}`;
    }
  });
  const device = mountDeviceComparison(devicePane,{
    followTimeline:true, formatTime:formatDisplayTime,
    getSnapshot:()=>state.rows?.length ? {...state,caseId:`session-${state.caseKey}`,revision} : null,
    subscribe(listener){deviceListeners.add(listener);return ()=>deviceListeners.delete(listener);}
  });

  function updateLinks() {
    const { selectedWindow:w, rows, fictional, hasDestination } = state;
    association.hidden = fictional || !rows?.length || !hasDestination;
    linkScope.textContent = !rows?.length ? 'Load the example or validate a call CSV.' : !fictional && !hasDestination ?
      'Map a documented destination in Match calls and revalidate.' :
      `${fictional ? 'Fictional example · ' : ''}${w ? `${formatDisplayTime(w.startMs)} – ${formatDisplayTime(w.endMs)} (inclusive)` : 'Select a timeline window.'}`;
    links.update({rows, fictional, endpointsConfirmed:hasDestination && confirm.checked, range:w && [w.startMs,w.endMs], showConfirmationPrompt:!association.hidden});
  }
  confirm.addEventListener('calciteCheckboxChange',updateLinks);
  function sync(force=false) {
    const next = workspace.analysisSnapshot();
    const sourceChanged = state.caseKey !== next.caseKey || sourceRows !== next.rows;
    const w = next.selectedWindow;
    const windowChanged = w?.startMs !== lastWindow?.startMs || w?.endMs !== lastWindow?.endMs;
    const geometryChanged = next.inventory !== inventory || next.callSectors !== callSectors;
    state = next;
    lastWindow = w;
    if (sourceChanged) {
      sourceRows = state.rows;
      rowIndex = new Map((sourceRows ?? []).map(row=>[row.row,row]));
      confirm.checked = false;
      links.update(); // Never carry a selected link across sources, even if IDs repeat.
    }
    if (!geometryIndex || sourceChanged || geometryChanged) {
      inventory = next.inventory;
      callSectors = next.callSectors;
      geometryIndex = indexSectorGeometry(state);
    }
    if (sourceChanged || (active === 'sector-usage' && (force || windowChanged || geometryChanged))) sectors.refresh();
    if (active === 'links') updateLinks();
    if (sourceChanged || windowChanged) {
      revision++;
      deviceListeners.forEach(listener=>listener());
      deviceHelp.className = 'review-note';
      deviceHelp.textContent = state.fictional ? 'Fictional example: 555-0101 and 555-0102.' : '';
    }
  }
  const unsubscribe = workspace.subscribeAnalysis(()=>sync());
  const zoneListener = () => {sync(true); device.updateDisplayTime();};
  window.addEventListener(displayTimeChange,zoneListener);
  function show(kind) {
    active = Object.hasOwn(panes,kind) ? kind : null;
    host.hidden = !active;
    for (const [key,pane] of Object.entries(panes)) pane.hidden = key !== active;
    if (active !== 'sector-usage') { clearOverlay(); records.replaceChildren(); }
    sync(true);
  }
  show(null);
  module.setController({show});
  module.onTeardown(()=>{
    unsubscribe();window.removeEventListener(displayTimeChange,zoneListener);
    sectors.destroy();links.destroy();device.destroy();host.remove();map.remove(overlay);overlay.destroy();
  });
}
