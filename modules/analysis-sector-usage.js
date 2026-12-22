// Browser-local analysis of normalized source call records. No map or service dependency.
export const sectorUsageCaveat = 'Counts use reported sector IDs, not handset locations or verified assignments.';

const epoch = value => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
const validRef = value => (typeof value === 'string' && value.trim() !== '') || Number.isSafeInteger(value);
const validWindow = window => epoch(window?.startMs) && epoch(window?.endMs) && window.startMs <= window.endMs;
const inside = (ts, window) => ts >= window.startMs && ts <= window.endMs;
const compareKey = (a,b) => a < b ? -1 : a > b ? 1 : 0;

/**
 * Normalize one active case's source events ({ts, cell, rowRef? / row?}).
 * `rowRef ?? row` must uniquely and stably identify a source record within this
 * snapshot (nonblank string or safe integer; use one representation per record).
 * Deduplicate only by that reference, never by time, subscriber, cell or feature ID.
 * Repeated references with conflicting timestamps/cells are excluded entirely.
 * A blank (or missing/nonstring) cell is an event without a usable sector ID.
 */
export function prepareSectorUsageEvents(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Supply an array of source rows.');
  const byRef = new Map();
  let duplicateRows = 0, conflictingRefs = 0, missingRefs = 0, invalidTimes = 0;
  for (const row of rows) {
    const ref = row?.rowRef ?? row?.row;
    if (!validRef(ref)) { missingRefs++; continue; }
    const ts = epoch(row?.ts) ? row.ts : null;
    const sectorId = typeof row?.cell === 'string' ? row.cell.trim() : '';
    const previous = byRef.get(ref);
    if (!previous) byRef.set(ref, { ref, ts, sectorId, copies: 1 });
    else if (!previous.conflict) {
      if (previous.ts === ts && previous.sectorId === sectorId) previous.copies++;
      else { previous.conflict = true; conflictingRefs++; }
    }
  }
  const events = [];
  for (const { ref, ts, sectorId, conflict, copies } of byRef.values()) {
    if (conflict) continue;
    if (ts === null) { invalidTimes++; continue; }
    duplicateRows += copies - 1;
    events.push({ ref, ts, sectorId });
  }
  // Deterministic drill-down in call-start order; ties retain source order.
  events.sort((a,b) => a.ts - b.ts);
  return { events, diagnostics: { duplicateRows, conflictingRefs, missingRefs, invalidTimes } };
}

/**
 * Summarize prepared events by reported sector ID (case-sensitive).
 * Windows are inclusive `{startMs, endMs}` in epoch milliseconds; a one-instant
 * window is valid. Overlapping windows are independent. Delta = selected minus
 * comparison; counts are not rates, regardless of window length.
 * A period's `total` counts only events with a sector ID. `missingSector` counts
 * otherwise usable events in that period that had no reported ID.
 */
export function summarizeSectorUsage(prepared, { selectedWindow, comparisonWindow = null } = {}) {
  if (!validWindow(selectedWindow)) throw new RangeError('Select a valid time window with start at or before end.');
  if (comparisonWindow !== null && !validWindow(comparisonWindow)) throw new RangeError('Select a valid comparison window with start at or before end.');
  const selected = { startMs: selectedWindow.startMs, endMs: selectedWindow.endMs, total: 0, missingSector: 0 };
  const comparison = comparisonWindow && { startMs: comparisonWindow.startMs, endMs: comparisonWindow.endMs, total: 0, missingSector: 0 };
  const sectors = new Map();
  for (const { ref, ts, sectorId } of prepared.events) {
    const inSelected = inside(ts, selected), inComparison = comparison && inside(ts, comparison);
    if (!inSelected && !inComparison) continue;
    if (!sectorId) {
      if (inSelected) selected.missingSector++;
      if (inComparison) comparison.missingSector++;
      continue;
    }
    if (!sectors.has(sectorId)) sectors.set(sectorId, { sectorId, selectedRefs: [], comparisonRefs: comparison ? [] : null });
    const sector = sectors.get(sectorId);
    if (inSelected) { sector.selectedRefs.push(ref); selected.total++; }
    if (inComparison) { sector.comparisonRefs.push(ref); comparison.total++; }
  }
  const groups = [...sectors.values()].map(group => {
    const selectedCount = group.selectedRefs.length, comparisonCount = group.comparisonRefs?.length ?? null;
    return { ...group, selectedCount, comparisonCount, delta: comparison ? selectedCount - comparisonCount : null };
  }).sort((a,b) => b.selectedCount - a.selectedCount || (b.comparisonCount ?? 0) - (a.comparisonCount ?? 0) || compareKey(a.sectorId,b.sectorId));
  return { selected, comparison, sectors: groups, diagnostics: { ...prepared.diagnostics } };
}

const asUtc = ms => new Date(ms).toISOString();
const readUtc = value => {
  const m = /^(\d{4,6}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!m) return NaN;
  const iso = `${m[1]}:${m[2] ?? '00'}.${(m[3] ?? '').padEnd(3,'0')}Z`;
  const ms = Date.parse(iso);
  return epoch(ms) && asUtc(ms) === iso ? ms : NaN;
};
const pageSize = 25;

/**
 * Mount once in a host-owned container. The host calls refresh() after source,
 * selected-window, or display-zone changes and destroy() on teardown.
 * context.getSnapshot(): {rows, selectedWindow, caseKey?, fictional?}; rows are
 * immutable until replaced; change caseKey when replacing/clearing the source.
 * context.formatTime?(epochMs): display string (UTC ISO otherwise).
 * context.onDrillDown?({sectorId, period, rowRefs, window, caseKey}): open the
 * corresponding source records. May return a Promise; refs are a detached copy.
 * context.onSummary?(summary, snapshot): host visualization callback; null
 * clears the previous visualization before refreshing.
 * context.afterScope?: host-owned additional content below the window summary.
 * No drilldown callback = summary only. This module never reads or alters the map.
 */
export function mountSectorUsage(container, context) {
  const doc = container.ownerDocument;
  const make = (tag, parent, value) => {
    const element = doc.createElement(tag);
    if (value != null) element.textContent = value;
    parent.append(element);
    return element;
  };
  const root = make('section', container);
  root.className = 'analysis-sector-usage';
  root.setAttribute('aria-label','Sector usage');
  if (!context.embedded) make('h3', root, 'Sector usage');
  const status = make('p', root);
  status.setAttribute('role','status');
  status.className = 'review-summary';
  make('p', root, context.afterScope
    ? 'Reported-sector counts and modeled coverage do not locate handsets or verify assignments.'
    : sectorUsageCaveat).className = 'review-note';
  const controls = make('div', root);
  const compareLabel = make('label', controls);
  compareLabel.className = 'review-check';
  const enabled = make('input', compareLabel);
  enabled.type = 'checkbox';
  compareLabel.append(' Compare periods');
  const fields = make('fieldset', controls);
  make('legend', fields, 'Comparison');
  const dateInput = label => {
    const wrap = make('label', fields, label);
    const input = make('input', wrap);
    input.type = 'datetime-local';
    input.step = '0.001';
    return input;
  };
  const start = dateInput('Start (UTC)'), end = dateInput('End (UTC)');
  const compareStatus = make('p', fields);
  compareStatus.setAttribute('role','status');
  const scope = make('div', root);
  scope.className = 'review-periods';
  if (context.afterScope) root.append(context.afterScope);
  const output = make('div', root);
  const actionStatus = make('p', root);
  actionStatus.setAttribute('role','status');
  let sourceRows, prepared, caseKey, hasSnapshot = false, dead = false, generation = 0;
  const time = context.formatTime ?? asUtc;
  const button = (parent, label, run) => {
    const element = make('calcite-button', parent, label);
    element.scale = 's';
    element.appearance = 'outline';
    element.addEventListener('click',run);
    return element;
  };

  function compareWindow() {
    compareStatus.textContent = '';
    if (!enabled.checked) return null;
    const comparison = { startMs: readUtc(start.value), endMs: readUtc(end.value) };
    if (!start.value || !end.value) compareStatus.textContent = 'Set both UTC times to compare.';
    else if (!validWindow(comparison)) compareStatus.textContent = 'Use valid UTC times: start ≤ end.';
    else return comparison;
    return null;
  }

  function render(snapshot, result) {
    const { selected, comparison, sectors, diagnostics } = result;
    status.textContent = `${selected.total.toLocaleString()} ${selected.total === 1 ? 'call start' : 'call starts'} with sector IDs${snapshot.fictional ? ' · Fictional example' : ''}`;
    const showPeriod = (label, period) => {
      const description = make('p', scope);
      make('strong',description,`${label}: `);
      description.append(`${time(period.startMs)} – ${time(period.endMs)} (inclusive)`);
      if (period === comparison) description.append(` · ${period.total.toLocaleString()} with sector IDs`);
      if (period.missingSector) description.append(` · ${period.missingSector.toLocaleString()} missing sector IDs`);
    };
    showPeriod('Timeline', selected);
    if (comparison) {
      showPeriod('Comparison', comparison);
      const unequal = BigInt(selected.endMs) - BigInt(selected.startMs) !== BigInt(comparison.endMs) - BigInt(comparison.startMs);
      const overlap = selected.startMs <= comparison.endMs && comparison.startMs <= selected.endMs;
      make('p', scope, ['Change: selected − comparison (counts, not rates).', unequal && 'Window lengths differ.', overlap && 'Overlapping starts count in both.'].filter(Boolean).join(' '));
    }
    const notices = [
      diagnostics.duplicateRows && `${diagnostics.duplicateRows.toLocaleString()} repeats collapsed`,
      diagnostics.conflictingRefs && `${diagnostics.conflictingRefs.toLocaleString()} conflicting refs excluded`,
      diagnostics.missingRefs && `${diagnostics.missingRefs.toLocaleString()} rows without valid refs`,
      diagnostics.invalidTimes && `${diagnostics.invalidTimes.toLocaleString()} refs with invalid times`
    ].filter(Boolean);
    if (notices.length) make('p', scope, `Source checks: ${notices.join('; ')}.`);
    if (!sectors.length) { make('p', output, 'No reported sectors in range.'); return; }

    const scroll = make('div',output);
    scroll.className = 'review-table-wrap';
    const table = make('table',scroll);
    table.className = 'review-table';
    make('caption',table,'Starts by reported sector');
    const top = make('tr',make('thead',table));
    const headers = ['Reported sector','Selected'];
    if (comparison) headers.push('Comparison','Change');
    for (const label of headers) make('th', top, label).scope = 'col';
    const body = make('tbody',table);
    const pages = Math.ceil(sectors.length / pageSize);
    const version = generation;
    let page = 0, pageStatus, prev, next;
    const countCell = (tr, sector, period, periodName, label) => {
      const refs = sector[`${periodName}Refs`];
      const count = refs.length.toLocaleString();
      const td = make('td', tr);
      if (!context.onDrillDown || !refs.length) { td.textContent = count; return; }
      const control = button(td, count, async () => {
        if (dead || version !== generation) return;
        actionStatus.textContent = '';
        try {
          await context.onDrillDown({ sectorId: sector.sectorId, period: periodName, rowRefs: [...refs], window: { startMs: period.startMs, endMs: period.endMs }, caseKey: snapshot.caseKey });
        } catch {
          if (!dead && version === generation) actionStatus.textContent = 'Could not open records.';
        }
      });
      control.setAttribute('aria-label', `View ${count} ${label} source records for sector ${sector.sectorId}`);
    };
    function paintPage() {
      body.replaceChildren();
      for (const sector of sectors.slice(page * pageSize, (page + 1) * pageSize)) {
        const tr = make('tr',body);
        const title = make('th',tr,sector.sectorId);
        title.scope = 'row';
        title.style.overflowWrap = 'anywhere';
        countCell(tr,sector,selected,'selected','selected-window');
        if (comparison) {
          countCell(tr,sector,comparison,'comparison','comparison-period');
          make('td',tr,`${sector.delta > 0 ? '+' : ''}${sector.delta.toLocaleString()}`);
        }
      }
      if (pages > 1) {
        pageStatus.textContent = `Page ${page + 1} of ${pages}`;
        prev.disabled = page === 0;
        next.disabled = page === pages - 1;
      }
    }
    if (pages > 1) {
      const bar = make('div',output);
      bar.className = 'review-pager';
      pageStatus = make('span', bar);
      pageStatus.setAttribute('role','status');
      prev = button(bar,'Previous sectors',() => { if (page > 0) { page--; paintPage(); if (page === 0) next.focus(); } });
      next = button(bar,'Next sectors',() => { if (page < pages - 1) { page++; paintPage(); if (page === pages - 1) prev.focus(); } });
    }
    paintPage();
  }

  function refresh() {
    if (dead) return;
    generation++;
    scope.replaceChildren();
    output.replaceChildren();
    actionStatus.textContent = '';
    try {
      context.onSummary?.(null);
      const snapshot = context.getSnapshot();
      const available = Array.isArray(snapshot?.rows) && snapshot.rows.length > 0;
      if (!hasSnapshot || snapshot?.caseKey !== caseKey || !available) {
        enabled.checked = false;
        start.value = end.value = '';
      }
      hasSnapshot = true;
      caseKey = snapshot?.caseKey;
      controls.hidden = !available || !validWindow(snapshot.selectedWindow);
      fields.hidden = !enabled.checked;
      if (!available) {
        sourceRows = prepared = undefined;
        status.textContent = 'Load the example or validate a call CSV.';
        return;
      }
      if (!validWindow(snapshot.selectedWindow)) { status.textContent = 'Select a timeline window.'; return; }
      if (snapshot.rows !== sourceRows) {
        prepared = prepareSectorUsageEvents(snapshot.rows);
        sourceRows = snapshot.rows;
      }
      const summary = summarizeSectorUsage(prepared,{ selectedWindow: snapshot.selectedWindow, comparisonWindow: compareWindow() });
      render(snapshot,summary);
      context.onSummary?.(summary, snapshot);
    } catch {
      controls.hidden = true;
      scope.replaceChildren();
      output.replaceChildren();
      status.textContent = 'Sector usage unavailable.';
    }
  }
  controls.addEventListener('change',refresh);
  refresh();
  return { refresh, destroy() {
    if (dead) return;
    dead = true;
    controls.removeEventListener('change',refresh);
    root.remove();
    sourceRows = prepared = caseKey = undefined;
  } };
}
