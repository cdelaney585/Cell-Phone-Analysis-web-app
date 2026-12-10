import { parameterHelp } from './parameter-help.js';
import { recordSessionAction } from './session-log.js';
import { mountLayerLegend } from './layer-legend.js';
const localDescriptions = {
  'Tower sites': 'Tower locations from the current session.',
  'Tower sectors': 'Modeled coverage, not device locations.',
  'Sector lines': 'Lines showing the direction of tower sectors.',
  'Call sequence': 'Lines show call order, not travel routes.',
  'Call sectors': 'Calls by sector, colored by destination phone number. Gray means the destination is unavailable.',
  'Call records': 'Calls by site, colored by destination phone number. Gray means the destination is unavailable.',
  'Case annotations': 'Notes placed on the 2D map during this session.',
  '3D time results': 'Time-sequence points displayed on the 2D map.',
  'Provider-estimated call locations': 'Location estimates supplied by the provider, not confirmed device positions.',
  'Timing advance bands': 'Modeled distance bands based on timing advance.'
};

export async function install(id) {
  const module = window.__prowork.module(id);
  const list = document.getElementById('analysis-layer-list');
  await customElements.whenDefined(list.localName);
  const reactive = await $arcgis.import('@arcgis/core/core/reactiveUtils.js');
  const watches = new Set();
  let userEditingUntil=0;
  const markLayerInteraction=()=>{userEditingUntil=performance.now()+1500;};
  const interactionEvents=['pointerdown','pointerup','keydown','click'];
  for(const name of interactionEvents)list.addEventListener(name,markLayerInteraction,true);
  const map=window.__esriMap;
  const order=map.layers.on('after-reorder',()=>{if(userEditingUntil&&performance.now()<userEditingUntil)recordSessionAction('Map layers','Drawing order changed');});
  const make = (tag, parent, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  };
  const mapElement = document.getElementById('analysis-map');
  const status = document.createElement('p');
  status.id = 'layer-zoom-status';
  status.setAttribute('role', 'status');
  list.before(status);
  const details = document.createElement('section');
  details.id = 'map-layer-details';
  details.hidden = true;
  details.setAttribute('aria-label','Layer details');
  list.after(details);
  const options = new WeakMap();
  let selected;
  function closeDetails() {
    details.hidden = true;
    details.replaceChildren();
    selected = undefined;
  }
  function toggleDetails(item) {
    if (selected === item) {closeDetails();return;}
    const option = options.get(item);
    if (!option) return;
    selected = item;
    details.replaceChildren(option.content);
    details.hidden = false;
    option.refresh();
    option.heading.focus();
    recordSessionAction('Map layers',`Layer details opened (${option.labelText})`);
  }
  let zoomRequest = 0;
  const zoomToLayer = async ({detail}) => {
    if (detail.action.id === 'layer-details') {toggleDetails(detail.item);return;}
    if (detail.action.id !== 'zoom-to-layer') return;
    const {layer, title} = detail.item;
    const label=Object.hasOwn(localDescriptions,title)&&Object.values(window.__esriLayers).includes(layer)?title:'Reference layer';
    recordSessionAction('Map layers',`Zoom to layer requested (${label})`);
    const request = ++zoomRequest;
    status.textContent = `Finding the extent of ${title}…`;
    try {
      await layer.load?.();
      // Session graphics are already filtered to the selected timeline range.
      const geometries = layer.graphics?.filter(graphic => graphic.geometry && graphic.symbol?.type !== 'text').map(graphic => graphic.geometry).toArray();
      const extent = layer.fullExtent;
      const target = geometries ? (geometries.length === 1 ? geometries[0] : geometries) : extent;
      if (request !== zoomRequest) return;
      if (!target || geometries?.length === 0 || (extent && !geometries && ![extent.xmin, extent.ymin, extent.xmax, extent.ymax].every(Number.isFinite))) {
        status.textContent = `No features or extent to zoom to for ${title}.`;
        return;
      }
      window.__app['cdr-workspace']?.closeScene();
      await mapElement.view.goTo(target.type === 'point' ? {target, scale: 10000} : target, {animate: false});
      if (request === zoomRequest) status.textContent = `Zoomed to ${title}.`;
    } catch (error) {
      if (request === zoomRequest) status.textContent = error?.name === 'AbortError' ? '' : `Could not zoom to ${title}.`;
    }
  };
  list.addEventListener('arcgisTriggerAction', zoomToLayer);
  list.listItemCreatedFunction = ({item}) => {
    const layer = item.layer;
    if (!layer) return;
    item.actionsSections = [[{id: 'layer-details', title: 'Layer details', icon: 'information'}, {id: 'zoom-to-layer', title: 'Zoom to layer', icon: 'zoom-to-object'}]];
    const content = document.createElement('div');
    content.className = 'layer-list-details';
    const heading = make('h4', content, `Layer details: ${item.title}`);
    heading.tabIndex = -1;
    const portalItem = layer.portalItem;
    const isLocal = Object.values(window.__esriLayers).includes(layer);
    make('p', content, isLocal ? (localDescriptions[item.title] ?? 'Layer from the current session.') : '2D reference layer; not used for analysis.');
    const labelText=isLocal&&Object.hasOwn(localDescriptions,item.title)?item.title:'Reference layer';
    const legend = mountLayerLegend({parent:content,layer,title:item.title,mapElement,
      onToggle:open=>recordSessionAction('Map layers',`${open?'Show':'Hide'} legend (${labelText})`)
    });
    let sync = () => {};
    // Map-image sublayers and ordinary operational layers both expose opacity.
    if (typeof layer.opacity === 'number') {
      const label = make('calcite-label', content);
      const value = make('span', label);
      const range = make('input', label);
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.step = '1';
      range.setAttribute('aria-label', `Transparency for ${item.title}`);
      parameterHelp(range,'How much of the map shows through this layer: 0% is opaque and 100% is invisible. This only affects the 2D display.');
      const reset = make('calcite-button', content, 'Reset transparency');
      reset.scale = 's';
      reset.appearance = 'outline';
      const initialOpacity = layer.opacity;
      sync = () => {
        range.value = String(Math.round((1 - layer.opacity) * 100));
        value.textContent = `Transparency: ${range.value}%`;
        reset.disabled = layer.opacity === initialOpacity;
      };
      range.addEventListener('input', () => { layer.opacity = 1 - Number(range.value) / 100; sync(); });
      reset.addEventListener('click', () => { layer.opacity = initialOpacity; sync(); });
      range.addEventListener('change',()=>recordSessionAction('Map layers',`Transparency adjusted (${labelText})`));
      reset.addEventListener('click',()=>recordSessionAction('Map layers',`Transparency reset (${labelText})`));
    }
    const refresh = () => {sync();legend.refresh();};
    options.set(item,{content,heading,refresh,labelText});
    const watch = reactive.watch(() => [layer.opacity, layer.visible], ([,visible],[,wasVisible]) => {
      if(selected===item)refresh();
      if(visible!==wasVisible&&userEditingUntil&&performance.now()<userEditingUntil)recordSessionAction('Map layers',`${visible?'Show':'Hide'} ${labelText}`);
    });
    const handle = {remove() {
      if (selected===item) closeDetails();
      watch.remove();legend.remove();options.delete(item);watches.delete(handle);
    }};
    watches.add(handle);
    item.addHandles?.(handle);
    sync();
    if (portalItem?.id) {
      const portalUrl = portalItem.portal?.url;
      if (portalUrl?.startsWith('https://')) {
        const link = make('a', content, 'Open Portal item');
        link.href = `${portalUrl.replace(/\/$/, '')}/home/item.html?id=${encodeURIComponent(portalItem.id)}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
    }
  };
  list.referenceElement = mapElement;
  module.onTeardown(() => {
    zoomRequest++;
    order.remove();
    for(const name of interactionEvents)list.removeEventListener(name,markLayerInteraction,true);
    list.removeEventListener('arcgisTriggerAction', zoomToLayer);
    status.remove();
    closeDetails();
    details.remove();
    list.listItemCreatedFunction = null;
    for (const watch of watches) watch.remove();
    watches.clear();
  });
  module.setController(list);
}
