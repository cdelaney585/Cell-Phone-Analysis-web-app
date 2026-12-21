import { createSynchronizedReview } from './synchronized-review-model.js';
import { displayTimeChange, displayTimeZone, formatDisplayTime, parseInputDateTime } from './display-time.js';

const pageSize = 25;
const parseBound = value => {
  const text = value.trim();
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/i.test(text)) return NaN;
  return parseInputDateTime(text, 'UTC');
};
const exactTime = time => `${formatDisplayTime(time)} [${new Date(time).toISOString()}]`;

export function install(id) {
  const module = window.__prowork.module(id), workspace = window.__app['multi-input-workspace'];
  const adapter = createSynchronizedReview(workspace);
  const root = document.createElement('details');
  root.className = 'enterprise-job synchronized-review';
  document.querySelector('.multi-input-workspace').after(root);
  const add = (parent, tag, text) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    parent.append(element);
    return element;
  };
  add(root, 'summary', 'Synchronized source review (records)');
  add(root, 'p', 'Review selected source rows together. Source labels and subscriber values do not identify a device or person. A sector is not a measured location; shared sectors do not establish co-location, identity or a route.');
  add(root, 'p', 'Current service row lineage is unverified. Multi-input map layers are hidden while this review is open; synchronized 2D and 3D results and record-to-map selection are unavailable. The separate map, timeline, records and charts show only legacy or reference data, not this review.');
  add(root, 'p', 'Source map visibility is a preference for outside this review. Individual layers may also be hidden in the layer list; changing a source visibility preference applies to its layers.');
  const noticeText = 'Multi-source record review is active. Map, 3D, legacy timeline, records and charts are not synchronized with these records; multi-input layers are hidden.';
  const mapNotice = add(document.querySelector('main'), 'p', noticeText);
  mapNotice.className = 'synchronized-review-map-notice'; mapNotice.hidden = true;
  const timelineNotice = add(document.querySelector('#panel-footer .panel-body'), 'p',
    'Legacy timeline only; the synchronized source-review window is in the multi-source review panel.');
  timelineNotice.className = 'synchronized-review-timeline-notice'; timelineNotice.hidden = true;
  const status = add(root, 'p', 'Select validated call sources to review.');
  status.setAttribute('role', 'status');
  const roster = add(root, 'fieldset'); add(roster, 'legend', 'Call sources');
  const rosterBody = add(roster, 'div'); rosterBody.dataset.reviewRoster = '';
  const windowBox = add(root, 'fieldset'); add(windowBox, 'legend', 'Shared inclusive time window');
  add(windowBox, 'p', 'Enter explicit UTC or offset timestamps, for example 2025-01-02T12:00:00Z. Both endpoints are included.');
  const input = (caption, name) => {
    const label = add(windowBox, 'label', caption + ' '), element = add(label, 'input');
    element.type = 'text'; element.placeholder = 'YYYY-MM-DDTHH:mm:ssZ'; element.dataset.focus = name;
    return element;
  };
  const start = input('Start', 'start'), end = input('End', 'end');
  const button = (parent, label, action) => {
    const element = add(parent, 'button', label); element.type = 'button'; element.onclick = action; return element;
  };
  const rangeLabel = add(windowBox, 'p', 'All known times.'); rangeLabel.dataset.reviewRange = '';
  const apply = button(windowBox, 'Apply window', () => {
    const lo = parseBound(start.value), hi = parseBound(end.value);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      status.textContent = 'Enter valid offset timestamps with start no later than end. The previous window is unchanged.';
      return;
    }
    const result = adapter.setWindow(lo, hi); page = 0;
    status.textContent = result.clearedSelection ? 'The selected record is outside the new window.' : 'Shared window applied.';
    render();
  });
  apply.dataset.focus = 'apply';
  const full = button(windowBox, 'Full range', () => {
    const result = adapter.fullRange();
    status.textContent = result.applied ? 'Full range applied for included sources.' : 'No known times in the included sources; the window is unchanged.';
    page = 0; render();
  });
  full.dataset.focus = 'full';
  const step = direction => {
    const times = adapter.timelineTimes(), current = adapter.snapshot().window;
    const target = !current ? (direction > 0 ? times[0] : times.at(-1)) : direction > 0 ?
      times.find(time => time > current.end) : times.findLast(time => time < current.start);
    if (target === undefined) { status.textContent = 'No further known event time in that direction.'; return; }
    const result = adapter.setWindow(target, target);
    status.textContent = result.clearedSelection ? 'Moved to another event time; previous selection cleared.' : 'Moved to an event time.';
    page = 0; render();
  };
  const previousTime = button(windowBox, 'Previous event time', () => step(-1)); previousTime.dataset.focus = 'previous-time';
  const nextTime = button(windowBox, 'Next event time', () => step(1)); nextTime.dataset.focus = 'next-time';
  add(windowBox, 'p', 'Stepping groups equal instants and skips empty intervals; it does not imply continuous activity.');
  const results = add(root, 'section'); results.setAttribute('aria-label', 'Source records');
  const details = add(root, 'section'); details.setAttribute('aria-label', 'Selected source row');
  let page = 0, unknownPage = 0;
  function focusKey(key) {
    return [...root.querySelectorAll('[data-focus]')].find(element => element.dataset.focus === key);
  }
  function render() {
    const activeFocus = root.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const view = adapter.snapshot();
    rosterBody.replaceChildren();
    if (!view.sources.length) add(rosterBody, 'p', 'No call sources loaded.');
    for (const source of view.sources) {
      const meta = adapter.metadata(source.key), section = add(rosterBody, 'section');
      section.className = 'synchronized-review-source';
      add(section, 'strong', `${source.label} · ${source.key}${source.sourceRef ? ` · ${source.sourceRef}` : ''}`);
      const includeLabel = add(section, 'label', 'Include in review '), include = add(includeLabel, 'input');
      include.type = 'checkbox'; include.checked = source.included; include.dataset.focus = `include:${source.key}`;
      include.onchange = () => {
        const result = adapter.setIncluded(source.key, source.revision, include.checked);
        status.textContent = result.clearedSelection ? 'The selected record is no longer included.' : 'Source inclusion changed.';
        page = 0; unknownPage = 0; render();
      };
      const mapLabel = add(section, 'label', 'Show source results outside review '), map = add(mapLabel, 'input');
      map.type = 'checkbox'; map.checked = source.mapVisible; map.dataset.focus = `map:${source.key}`;
      map.onchange = () => {
        if (!adapter.setMapVisible(source.key, source.revision, map.checked)) {
          status.textContent = 'The source changed; its visibility was not updated.';
          adapter.sync(); render();
        } else status.textContent = 'Visibility preference changed. Source results remain hidden until review is closed.';
      };
      const counts = meta?.source.counts;
      add(section, 'p', `${source.status}. ${meta?.available ? '' : 'Validated rows are unavailable for review. '}${meta?.source.hasResults ? 'Source-level results exist; row lineage is unverified.' : 'No source-level results available.'}`);
      if (counts) add(section, 'p', `Full source: ${counts.input} input · ${counts.matched} matched · ${counts.unmatched} unmatched · ${counts.rejected} rejected · ${counts.unresolved} unresolved.`);
    }
    const zone = displayTimeZone();
    rangeLabel.textContent = view.window ?
      `${exactTime(view.window.start)} – ${exactTime(view.window.end)} (${zone}, inclusive).` :
      `All known times (${zone}); time-unknown rows are separate.`;
    if (view.window) {
      start.value = new Date(view.window.start).toISOString();
      end.value = new Date(view.window.end).toISOString();
    }
    results.replaceChildren();
    const recordsHeading = add(results, 'h3', 'Records in the shared window'); recordsHeading.tabIndex = -1;
    const included = view.sources.filter(source => source.included);
    const incomplete = included.some(source => source.status !== 'validated');
    add(results, 'p', `${view.events.length} available in range · ${view.unknownTimeEvents.length} with unknown or unvalidated time, excluded from range counts. No records in a window do not establish no activity.`);
    if (incomplete) add(results, 'p', 'Some included sources have unavailable or unvalidated rows; review counts are incomplete.');
    const sorted = [...view.events].sort((a, b) => a.event.time - b.event.time || a.sourceKey.localeCompare(b.sourceKey) || a.event.key.localeCompare(b.event.key));
    page = Math.min(page, Math.max(0, Math.ceil(sorted.length / pageSize) - 1));
    const table = add(results, 'table'); table.className = 'synchronized-review-table';
    const head = add(table, 'thead'), heading = add(head, 'tr');
    for (const name of ['Source', 'Time', 'Source row', 'Status', 'Action']) {
      const th = add(heading, 'th', name); th.scope = 'col';
    }
    const body = add(table, 'tbody');
    function appendRow(item, parent) {
      const source = view.sources.find(candidate => candidate.key === item.sourceKey);
      const tr = add(parent, 'tr');
      for (const value of [`${source.label} · ${source.key}`, item.event.time === null ? 'Unknown or unvalidated' : exactTime(item.event.time),
        item.event.rowRef || 'Unavailable', item.event.status || 'Unknown']) add(tr, 'td', value);
      const cell = add(tr, 'td');
      const select = button(cell, 'View source row', () => {
        const result = adapter.selectEvent({sourceKey:item.sourceKey, revision:item.revision, eventKey:item.event.key});
        status.textContent = result.applied ? 'Source row selected. Map association is unavailable.' : 'This row is no longer available under the current filters.';
        render();
      });
      select.dataset.focus = `row:${item.sourceKey}:${item.revision}:${item.event.key}`;
      select.setAttribute('aria-label', `View ${source.label}, ${source.key}, ${item.event.rowRef || 'row unavailable'}`);
    }
    for (const item of sorted.slice(page * pageSize, (page + 1) * pageSize)) appendRow(item, body);
    if (!sorted.length) add(results, 'p', !included.length ? 'No sources included.' :
      incomplete ? 'No available records in this window; some included source rows are unavailable.' :
      'No records from included sources in this window.');
    if (sorted.length > pageSize) {
      add(results, 'p', `Page ${page + 1} of ${Math.ceil(sorted.length / pageSize)}`);
      const previous = button(results, 'Previous records', () => { page--; render(); }); previous.disabled = page === 0; previous.dataset.focus = 'previous';
      const next = button(results, 'Next records', () => { page++; render(); }); next.disabled = (page + 1) * pageSize >= sorted.length; next.dataset.focus = 'next';
    }
    if (view.unknownTimeEvents.length) {
      const unknown = add(results, 'details'), summary = add(unknown, 'summary', `Time unknown or unvalidated (${view.unknownTimeEvents.length})`);
      summary.dataset.focus = 'unknown';
      const unknownTable = add(unknown, 'table'); unknownTable.className = 'synchronized-review-table';
      const unknownHead = add(unknownTable, 'thead'), row = add(unknownHead, 'tr');
      for (const name of ['Source', 'Time', 'Source row', 'Status', 'Action']) { const th = add(row, 'th', name); th.scope = 'col'; }
      const unknownBody = add(unknownTable, 'tbody');
      unknownPage = Math.min(unknownPage, Math.max(0, Math.ceil(view.unknownTimeEvents.length / pageSize) - 1));
      for (const item of view.unknownTimeEvents.slice(unknownPage * pageSize, (unknownPage + 1) * pageSize)) appendRow(item, unknownBody);
      if (view.unknownTimeEvents.length > pageSize) {
        add(unknown, 'p', `Page ${unknownPage + 1} of ${Math.ceil(view.unknownTimeEvents.length / pageSize)}`);
        const previous = button(unknown, 'Previous unknown-time rows', () => { unknownPage--; render(); });
        previous.disabled = unknownPage === 0; previous.dataset.focus = 'previous-unknown';
        const next = button(unknown, 'Next unknown-time rows', () => { unknownPage++; render(); });
        next.disabled = (unknownPage + 1) * pageSize >= view.unknownTimeEvents.length; next.dataset.focus = 'next-unknown';
      }
      unknown.open = unknownOpen;
      unknown.ontoggle = () => { unknownOpen = unknown.open; };
    }
    details.replaceChildren();
    add(details, 'h3', 'Selected source row');
    if (view.selection) {
      const resolved = adapter.resolve(view.selection);
      if (!resolved) add(details, 'p', 'Source row is unavailable or has changed; no map association is asserted.');
      else {
        const {description, row} = resolved;
        add(details, 'p', `${description.label} · ${description.id} · ${description.fileName} · ${row.startLine === row.endLine ? `line ${row.startLine}` : `lines ${row.startLine}–${row.endLine}`} · record ${row.ordinal} · ${row.status || 'Unknown'}`);
        add(details, 'p', `Input time zone: ${description.config?.zone || 'Unknown'}. Status reasons: ${row.reasons?.length ? row.reasons.join(' ') : 'None supplied'}. Row-to-result lineage is unverified.`);
        const list = add(details, 'dl');
        description.headers.forEach((header, index) => {
          add(list, 'dt', header); add(list, 'dd', row.values[index] ?? 'Not supplied');
        });
        if (row.values.length > description.headers.length) add(details, 'p', `Additional source values: ${JSON.stringify(row.values.slice(description.headers.length))}`);
      }
    } else add(details, 'p', 'Select a source row to inspect its original values and status.');
    if (activeFocus) {
      const target = focusKey(activeFocus);
      (target && !target.disabled ? target : recordsHeading).focus();
    }
  }
  let unknownOpen = false;
  function sync() {
    const selected = adapter.snapshot().selection;
    adapter.sync();
    if (selected && !adapter.snapshot().selection) status.textContent = 'The selected row changed or was removed; select it again if available.';
    render();
  }
  const toggle = () => {
    workspace.setReviewActive(root.open);
    mapNotice.hidden = !root.open; timelineNotice.hidden = !root.open;
    if (root.open) sync();
  };
  const clear = event => {
    if (!event.composedPath().some(element => element?.id === 'clear-session')) return;
    adapter.reset(); page = 0; unknownPage = 0; unknownOpen = false; root.open = false;
    workspace.setReviewActive(false); mapNotice.hidden = true; timelineNotice.hidden = true;
    start.value = ''; end.value = ''; status.textContent = 'Multi-source review cleared.'; render();
  };
  root.addEventListener('toggle', toggle);
  window.addEventListener('multi-input-workspace-change', sync);
  window.addEventListener(displayTimeChange, render);
  document.addEventListener('click', clear, true);
  module.onTeardown(() => {
    workspace.setReviewActive(false);
    root.removeEventListener('toggle', toggle);
    window.removeEventListener('multi-input-workspace-change', sync);
    window.removeEventListener(displayTimeChange, render);
    document.removeEventListener('click', clear, true);
    mapNotice.remove(); timelineNotice.remove(); root.remove();
  });
  module.setController({snapshot:() => adapter.snapshot()});
  sync();
}
