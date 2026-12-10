const localDescriptions = {
  'Tower sites': 'Tower locations from the current session.',
  'Tower sectors': 'Modeled coverage, not device locations.',
  'Sector lines': 'Lines showing the direction of tower sectors.',
  'Call sequence': 'Lines show call order, not travel routes.',
  'Call sectors': 'Modeled sectors matched to calls in the selected time range.',
  'Call records': 'Call records shown on the current 2D map.',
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
  const make = (tag, parent, text) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  };
  list.listItemCreatedFunction = ({item}) => {
    const layer = item.layer;
    // Map-image sublayers and ordinary operational layers both expose opacity.
    if (typeof layer?.opacity !== 'number') return;
    const content = document.createElement('div');
    content.className = 'layer-list-details';
    const portalItem = layer.portalItem;
    const isLocal = Object.values(window.__esriLayers).includes(layer);
    make('p', content, isLocal ? (localDescriptions[item.title] ?? 'Layer from the current session.') : '2D reference layer; not used for analysis.');
    const label = make('calcite-label', content);
    const value = make('span', label);
    const range = make('input', label);
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.setAttribute('aria-label', `Transparency for ${item.title}`);
    const reset = make('calcite-button', content, 'Reset transparency');
    reset.scale = 's';
    reset.appearance = 'outline';
    const initialOpacity = layer.opacity;
    const sync = () => {
      range.value = String(Math.round((1 - layer.opacity) * 100));
      value.textContent = `Transparency: ${range.value}%`;
      reset.disabled = layer.opacity === initialOpacity;
    };
    range.addEventListener('input', () => { layer.opacity = 1 - Number(range.value) / 100; sync(); });
    reset.addEventListener('click', () => { layer.opacity = initialOpacity; sync(); });
    const watch = reactive.watch(() => [item.panel?.open, layer.opacity], ([open]) => { if (open) sync(); });
    watches.add(watch);
    if (typeof item.addHandles === 'function') item.addHandles({remove() { watch.remove(); watches.delete(watch); }});
    sync();
    item.panel = {title: 'Layer details', icon: 'information', content, flowEnabled: true};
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
  list.referenceElement = document.getElementById('analysis-map');
  module.onTeardown(() => {
    list.listItemCreatedFunction = null;
    for (const watch of watches) watch.remove();
    watches.clear();
  });
  module.setController(list);
}
