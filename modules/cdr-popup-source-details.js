const key = (cell, subscriber, ts) => JSON.stringify([String(cell), String(subscriber), Number(ts)]);
const durationAliases = ['duration', 'callduration', 'durationsec', 'durationseconds'];

export async function install(id) {
  const module = window.__prowork.module(id);
  const app = window.__app['cdr-workspace'];
  const layer = window.__esriLayers['Call sectors'];
  const added = new WeakMap();
  let indexedRows, source = new Map();

  function apply() {
    const { rows, originals, headers, fictional } = app.analysisSnapshot();
    if (rows !== indexedRows) {
      indexedRows = rows;
      source = new Map();
      const durationIndex = headers?.findIndex(header => durationAliases.includes(header.toLowerCase().replace(/[^a-z0-9]/g, ''))) ?? -1;
      for (const row of rows ?? []) {
        const id = key(row.cell, row.sub, row.ts);
        const values = {
          DESTINATION: row.dest || '',
          DURATION: originals?.[row.row - 2]?.[durationIndex]?.trim() || '',
          SourceDirection: row.directionRaw || ''
        };
        // The GP output does not establish a source row ID. Suppress each
        // detail on which indistinguishable input records disagree.
        const previous = source.get(id);
        if (!previous) source.set(id, values);
        else for (const name of Object.keys(values)) {
          if (previous[name] !== values[name]) previous[name] = '';
        }
      }
    }
    for (const graphic of layer.graphics) {
      const attrs = graphic.attributes;
      if (!attrs) continue;
      for (const name of added.get(graphic) ?? []) delete attrs[name];
      const values = fictional ? {DESTINATION: ({'LAB-A-N':'555-0111','LAB-A-S':'555-0111','LAB-B-S':'555-0122','LAB-B-N':'555-0133'})[attrs.UNIQUEID]} :
        source.get(key(attrs.UNIQUEID, attrs.SUBSCRIBER, attrs.STARTTIME));
      const written = [];
      for (const [name, value] of Object.entries(values ?? {})) {
        if (!value || (attrs[name] != null && attrs[name] !== '')) continue;
        attrs[name] = value;
        written.push(name);
      }
      if (written.length) added.set(graphic, written);
      else added.delete(graphic);
    }
  }
  const unsubscribe = app.subscribeAnalysis(apply);
  apply();
  module.onTeardown(unsubscribe);
  module.setController({ apply });
}
