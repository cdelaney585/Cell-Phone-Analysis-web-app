import { destinationOf } from './call-destination-style.js';

const pageSize = 40;
const byDestination = new Set(['Call records', 'Call sectors', 'Sector lines']);
const compareLabels = new Intl.Collator(undefined, {numeric: true});

// GraphicsLayers have per-feature symbols; the SDK legend does not support them.
export function mountLayerLegend({parent, layer, title, mapElement, onToggle}) {
  const disclosure = document.createElement('details');
  disclosure.className = 'layer-legend';
  disclosure.style.cssText = 'min-width:0;border-block:1px solid var(--calcite-color-border-3);padding-block:6px;font-size:13px';
  const summary = document.createElement('summary');
  summary.textContent = 'Legend';
  summary.style.cssText = 'cursor:pointer;font-weight:600;color:var(--calcite-color-text-1)';
  summary.setAttribute('aria-label', `Legend for ${title}`);
  const body = document.createElement('div');
  disclosure.append(summary, body);
  parent.append(disclosure);
  let legend, frame, shown = pageSize, disposed = false, version = 0, previewModule;
  const graphics = layer.type === 'graphics' ? layer.graphics : null;
  const calls = graphics && byDestination.has(title);
  if (calls) {
    const note = document.createElement('p');
    note.textContent = 'Color represents the destination phone number. Gray means the destination is unavailable.';
    disclosure.insertBefore(note, body);
  }

  async function drawGraphics() {
    const request = ++version;
    const entries = new Map();
    for (const graphic of graphics) {
      const symbol = graphic.symbol;
      if (!graphic.geometry || !symbol || symbol.type === 'text') continue;
      const destination = calls ? destinationOf(graphic.attributes) : '';
      const label = calls ? (destination || 'Destination unavailable') : title;
      const key = calls ? (symbol.outline && symbol.type === 'simple-fill' ? symbol.outline.color?.toHex() : symbol.color?.toHex()) : JSON.stringify(symbol.toJSON());
      if (!entries.has(key)) entries.set(key, {label, symbol, unknown: calls && !destination});
    }
    const sorted = [...entries.values()].sort((a,b) => Number(a.unknown) - Number(b.unknown) || compareLabels.compare(a.label,b.label));
    if (!sorted.length) {
      const empty = document.createElement('p');
      empty.textContent = calls ? 'No calls in the selected time range.' : 'No symbols to show for this layer yet.';
      body.replaceChildren(empty);
      return;
    }
    const list = document.createElement('ul');
    list.setAttribute('aria-label', calls ? 'Destination phone numbers' : 'Layer symbols');
    list.setAttribute('role', 'list');
    list.style.cssText = 'list-style:none;margin:6px 0;padding:0;display:grid;gap:4px';
    const previews = sorted.slice(0,shown).map(({label,symbol}) => {
      const row = document.createElement('li');
      const swatch = document.createElement('span');
      row.style.cssText = 'display:flex;align-items:center;gap:8px;min-height:24px;overflow-wrap:anywhere';
      swatch.style.cssText = 'display:grid;place-items:center;flex:0 0 26px;height:18px';
      swatch.setAttribute('aria-hidden','true');
      const caption = document.createElement('span');
      caption.textContent = label;
      row.append(swatch,caption);
      list.append(row);
      return {swatch,symbol};
    });
    // Keep the Show more button in place while the timeline updates or a page is added.
    const oldList = body.querySelector('ul');
    if (oldList) oldList.replaceWith(list);
    else body.replaceChildren(list);
    let more = body.querySelector('calcite-button');
    if (sorted.length > shown) {
      if (!more) {
        more = document.createElement('calcite-button');
        more.scale = 's';
        more.appearance = 'outline';
        more.addEventListener('click', () => {shown += pageSize; refresh();});
        body.append(more);
      }
      more.textContent = `Show more (${sorted.length - shown} remaining)`;
    } else if (more) {
      if (more.matches(':focus-within')) summary.focus();
      more.remove();
    }
    try {
      const {renderPreviewHTML} = await (previewModule ??= $arcgis.import('@arcgis/core/symbols/support/symbolUtils.js'));
      if (disposed || request !== version) return;
      await Promise.all(previews.map(async ({swatch,symbol}) => {
        try {
          const preview = await renderPreviewHTML(symbol,{size:{width:18,height:14},opacity:layer.opacity});
          if (preview && !disposed && request === version) swatch.append(preview);
        } catch {
          const color = (symbol.outline?.color ?? symbol.color)?.toHex();
          if (color) swatch.style.backgroundColor = color;
        }
      }));
    } catch {
      for (const {swatch,symbol} of previews) {
        const color = (symbol.outline?.color ?? symbol.color)?.toHex();
        if (color) swatch.style.backgroundColor = color;
      }
    }
  }

  function refresh() {
    if (disposed || !disclosure.open || !disclosure.isConnected) return;
    if (graphics) {
      if (frame != null) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (!disposed && disclosure.open && disclosure.isConnected) void drawGraphics();
      });
    } else if (!legend) {
      legend = document.createElement('arcgis-legend');
      legend.autoDestroyDisabled = true; // The app detaches the panel when switching actions.
      legend.referenceElement = mapElement;
      legend.ignoreLayerVisibility = true;
      legend.layerInfos = [{layer,title}];
      body.append(legend);
    }
  }
  const handle = graphics?.on('change', refresh);
  disclosure.addEventListener('toggle', () => {
    if (disposed) return;
    onToggle(disclosure.open);
    if (disclosure.open) refresh();
  });
  return {refresh, open() {disclosure.open = true;}, remove() {
    disposed = true;
    version++;
    if (frame != null) cancelAnimationFrame(frame);
    handle?.remove();
    void legend?.destroy?.();
    disclosure.remove();
  }};
}
