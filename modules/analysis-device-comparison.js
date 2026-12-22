// Browser-local comparison of validated call starts. No SDK, network, or persistence.
export const deviceComparisonLimits = Object.freeze({
  windowMs: 31 * 24 * 60 * 60 * 1000,
  startGapMs: 60 * 60 * 1000,
  leadExamples: 100
});

export const deviceComparisonCaveats = Object.freeze([
  'Sectors can be broad, overlap, or change. A shared sector does not show communication or identity.',
  'Missing data can hide leads. Check timestamps and inventory dates against the source.',
  'Starts do not show duration or presence. Duplicates can inflate counts. A line does not identify a device or person.'
]);

const nonblank = value => typeof value === 'string' && value.trim().length > 0;
const epoch = value => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;

function activeCase(snapshot) {
  if (!nonblank(snapshot?.caseId) || !Array.isArray(snapshot.rows)) {
    throw new Error('No validated call records are available for the active case.');
  }
}

function verifiedSector(value) {
  const { carrierId, inventoryId, sectorId } = value ?? {};
  return [carrierId, inventoryId, sectorId].every(nonblank)
    ? { carrierId, inventoryId, sectorId } : null;
}

/**
 * Compare two exact subscriber tokens in one case snapshot; never uses `dest`.
 * snapshot: {caseId, rows, verifiedSectors?}. Rows are existing normalized
 * {sub, ts, cell, row, ...} objects. All rows must be from this one active case.
 * verifiedSectors is an optional Map keyed by the exact row object, containing
 * {carrierId, inventoryId, sectorId} for independently verified serving-sector
 * assignments. The caller must verify the carrier, inventory/version effective
 * at that event, and the sector; omit ambiguous or missing assignments. Raw cell
 * equality, GP match status, or tower coordinates are never verification here.
 * request: {caseId, leftId, rightId, fromMs, toMs, maxGapMs}; endpoints and
 * the absolute start-time gap are inclusive. All times are epoch milliseconds.
 */
export function compareDevices(snapshot, request) {
  activeCase(snapshot);
  const { caseId, leftId, rightId, fromMs, toMs, maxGapMs } = request ?? {};
  if (caseId !== snapshot.caseId) throw new Error('The requested case is not active.');
  if (!nonblank(leftId) || !nonblank(rightId) || leftId === rightId) {
    throw new Error('Enter two different subscriber IDs.');
  }
  if (!epoch(fromMs) || !epoch(toMs) || toMs < fromMs || toMs - fromMs > deviceComparisonLimits.windowMs) {
    throw new Error('Use ordered UTC times within 31 days.');
  }
  if (!Number.isSafeInteger(maxGapMs) || maxGapMs < 0 || maxGapMs > deviceComparisonLimits.startGapMs) {
    throw new Error('Set a start gap of 0–60 min.');
  }
  const left = { id: leftId, events: [], missingTime: 0, unverifiedSector: 0 };
  const right = { id: rightId, events: [], missingTime: 0, unverifiedSector: 0 };
  const sides = new Map([[leftId, left], [rightId, right]]);
  let missingIdentifier = 0;
  for (const [index, row] of snapshot.rows.entries()) {
    // A declared row case must agree with the case envelope. Legacy rows do
    // not declare a case; their provenance is the caller's responsibility.
    if (row && Object.hasOwn(row, 'caseId') && row.caseId !== caseId) {
      throw new Error('The supplied records are not scoped to one case.');
    }
    if (!nonblank(row?.sub)) {
      if (!epoch(row?.ts) || (row.ts >= fromMs && row.ts <= toMs)) missingIdentifier++;
      continue;
    }
    const side = sides.get(row.sub);
    if (!side) continue;
    if (!epoch(row.ts)) { side.missingTime++; continue; }
    if (row.ts < fromMs || row.ts > toMs) continue;
    const sector = verifiedSector(snapshot.verifiedSectors?.get(row));
    if (!sector) side.unverifiedSector++;
    side.events.push({ index, ts: row.ts, sourceRow: Number.isSafeInteger(row.row) ? row.row : null,
      reportedCell: nonblank(row.cell) ? row.cell : null, sector });
  }
  for (const side of sides.values()) {
    if (!side.events.length && !side.missingTime && !snapshot.rows.some(row => row?.sub === side.id)) {
      throw new Error('A subscriber ID does not match these records.');
    }
    side.events.sort((a, b) => a.ts - b.ts || a.index - b.index);
  }

  // Each sector gets a sliding window over the sorted right timeline. Count
  // all qualifying pairs without materializing a potentially quadratic list.
  const sectorKey = ({ carrierId, inventoryId, sectorId }) => JSON.stringify([carrierId, inventoryId, sectorId]);
  const rightBySector = new Map();
  for (const event of right.events) {
    if (!event.sector) continue;
    const key = sectorKey(event.sector);
    if (!rightBySector.has(key)) rightBySector.set(key, { events: [], lo: 0, hi: 0 });
    rightBySector.get(key).events.push(event);
  }
  let leadCount = 0;
  const leadExamples = [];
  for (const event of left.events) {
    if (!event.sector) continue;
    const group = rightBySector.get(sectorKey(event.sector));
    if (!group) continue;
    const { events } = group;
    while (group.lo < events.length && event.ts - events[group.lo].ts > maxGapMs) group.lo++;
    group.hi = Math.max(group.lo, group.hi);
    while (group.hi < events.length && events[group.hi].ts - event.ts <= maxGapMs) group.hi++;
    leadCount += group.hi - group.lo;
    for (let i = group.lo; i < group.hi && leadExamples.length < deviceComparisonLimits.leadExamples; i++) {
      leadExamples.push({ left: event, right: events[i], gapMs: Math.abs(event.ts - events[i].ts) });
    }
  }
  return { caseId, fromMs, toMs, maxGapMs, left, right, missingIdentifier, leadCount, leadExamples,
    caveats: deviceComparisonCaveats };
}

const utc = ms => new Date(ms).toISOString();
function parseUtc(text) {
  // Reject local times and Date.parse rollover (e.g., February 30).
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z$/.exec(text.trim());
  if (!parts) return NaN;
  const canonical = `${parts[1]}:${parts[2] ?? '00'}.${(parts[3] ?? '').padEnd(3, '0')}Z`;
  const ms = Date.parse(canonical);
  return epoch(ms) && utc(ms) === canonical ? ms : NaN;
}

/**
 * Mount into an owned container. context.getSnapshot() returns the current
 * case snapshot above plus `revision`; context.subscribe(onChange) returns an
 * unsubscribe callback and must notify synchronously on invalidation, data or
 * verification replacement, or case change. Keep snapshot rows and Map stable
 * within a revision. Returns {refresh, destroy}; refresh wipes the panel state.
 */
export function mountDeviceComparison(container, context) {
  const doc = container.ownerDocument;
  const add = (parent, tag, text) => {
    const node = doc.createElement(tag);
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  };
  const root = add(container, 'section');
  root.className = 'device-comparison';
  if (!context.followTimeline) add(root, 'h3', 'Same-case line comparison');
  const form = add(root, 'form');
  form.autocomplete = 'off';
  form.noValidate = true;
  const fields = add(form, 'fieldset');
  const formatTime = context.formatTime ?? utc;
  const addTime = (parent, ts) => {
    const time = add(parent,'time',formatTime(ts));
    time.dateTime = utc(ts);
    time.dataset.displayTime = ts;
  };
  const updateDisplayTime = () => {
    for (const time of root.querySelectorAll('time[data-display-time]')) {
      time.textContent = formatTime(Number(time.dataset.displayTime));
    }
  };
  add(fields, 'legend', 'Subscribers');
  const field = (label, type = 'text') => {
    const wrapper = add(fields, 'label', label);
    wrapper.className = 'review-field';
    const input = add(wrapper, 'input');
    input.type = type;
    input.required = true;
    input.spellcheck = false;
    input.autocapitalize = 'none';
    return input;
  };
  const left = field('Subscriber A');
  const right = field('Subscriber B');
  const from = field('From (UTC)');
  const to = field('To (UTC)');
  const windowText = add(fields,'p');
  windowText.className = 'review-note';
  windowText.hidden = !context.followTimeline;
  if (context.followTimeline) from.parentElement.hidden = to.parentElement.hidden = true;
  const gap = field('Max start gap (min)', 'number');
  gap.min = '0'; gap.max = '60'; gap.step = '1'; gap.defaultValue = '5';
  const submit = add(fields, 'button', 'Compare');
  submit.type = 'submit';
  submit.className = 'review-primary';
  const status = add(root, 'p');
  status.setAttribute('role', 'status');
  status.className = 'review-summary';
  const output = add(root, 'div');
  output.className = 'device-comparison-results';
  const limitations = add(root, 'details');
  limitations.className = 'review-card';
  add(limitations, 'summary', 'Limits');
  add(limitations, 'p', 'No candidates does not rule out co-location.');
  const caveats = add(limitations, 'ul');
  for (const caveat of deviceComparisonCaveats) add(caveats, 'li', caveat);

  let current, destroyed = false;
  function refresh() {
    if (destroyed) return;
    output.replaceChildren();
    const previous = current;
    if (!context.followTimeline) form.reset();
    fields.disabled = true;
    current = null;
    windowText.textContent = '';
    try {
      const snapshot = context.getSnapshot();
      if (context.followTimeline && (snapshot?.caseId == null || snapshot.caseId !== previous?.caseId)) form.reset();
      activeCase(snapshot);
      if (snapshot.revision == null) throw new Error();
      const identifiers = new Set(snapshot.rows.map(row => row?.sub).filter(nonblank));
      if (identifiers.size < 2) {
        status.textContent = 'At least two subscriber IDs are needed.';
        return;
      }
      if (context.followTimeline) {
        const { startMs, endMs } = snapshot.selectedWindow ?? {};
        from.readOnly = to.readOnly = true;
        from.value = epoch(startMs) ? utc(startMs) : '';
        to.value = epoch(endMs) ? utc(endMs) : '';
        if (from.value && to.value) {
          windowText.append('Timeline: ');
          addTime(windowText,startMs);
          windowText.append(' – ');
          addTime(windowText,endMs);
          windowText.append(' (inclusive)');
        }
        if (!from.value || !to.value || endMs - startMs > deviceComparisonLimits.windowMs) {
          status.textContent = 'Select a timeline window ≤31 days.';
          return;
        }
      }
      current = { ...snapshot };
      fields.disabled = false;
      status.textContent = context.followTimeline && snapshot.fictional === false ? 'No verified sector assignments. Timelines only.' : '';
    } catch {
      form.reset();
      status.textContent = 'Load the example or validate a call CSV.';
    }
  }

  const sectorText = sector => `${sector.carrierId} / ${sector.inventoryId} / ${sector.sectorId}`;
  const addEvent = (parent, event) => {
    addTime(parent,event.ts);
    if (event.sourceRow != null) parent.append(` · Row ${event.sourceRow}`);
  };
  function renderTimeline(parent, side, title) {
    const pane = add(parent, 'section');
    pane.className = 'review-card';
    add(pane, 'h4', `${title}: ${side.id}`);
    const counts = [
      side.events.length ? `${side.events.length} ${side.events.length === 1 ? 'start' : 'starts'}` : 'No starts in window',
      side.unverifiedSector && `${side.unverifiedSector} unverified`,
      side.missingTime && `${side.missingTime} invalid or missing times (all dates)`
    ].filter(Boolean);
    add(pane, 'p', counts.join(' · '));
    if (!side.events.length) return;
    const list = add(pane, 'ol');
    const pageSize = 20;
    const pages = Math.ceil(side.events.length / pageSize);
    let page = 0;
    const nav = add(pane, 'div');
    nav.className = 'review-pager';
    const prev = add(nav, 'button', 'Previous');
    const next = add(nav, 'button', 'Next');
    prev.type = next.type = 'button';
    prev.setAttribute('aria-label', `Previous page for ${title}`);
    next.setAttribute('aria-label', `Next page for ${title}`);
    const pageLabel = add(nav, 'span');
    pageLabel.setAttribute('aria-live', 'polite');
    nav.hidden = pages === 1;
    const paint = () => {
      list.replaceChildren();
      list.start = page * pageSize + 1;
      for (const event of side.events.slice(page * pageSize, (page + 1) * pageSize)) {
        const item = add(list, 'li');
        addEvent(item,event);
        add(item, 'div', event.sector ? `Verified: ${sectorText(event.sector)}` :
          `Unverified${event.reportedCell ? ` · reported cell ${event.reportedCell}` : ''}`);
      }
      pageLabel.textContent = `Page ${page + 1} of ${pages}`;
      prev.disabled = page === 0;
      next.disabled = page + 1 === pages;
    };
    prev.onclick = () => { page--; paint(); if (prev.disabled) next.focus(); };
    next.onclick = () => { page++; paint(); if (next.disabled) prev.focus(); };
    paint();
  }

  function render(result) {
    const { left, right } = result;
    if (!left.events.length || !right.events.length) {
      status.textContent = 'Both lines need starts in this window.';
    } else if (left.events.length === left.unverifiedSector && right.events.length === right.unverifiedSector) {
      status.textContent = 'No verified sector assignments. Timelines only.';
    } else if (left.events.length === left.unverifiedSector || right.events.length === right.unverifiedSector) {
      status.textContent = 'One line has no verified sector assignments. Timelines only.';
    } else {
      status.textContent = result.leadCount ? `${result.leadCount} candidate record ${result.leadCount === 1 ? 'pair' : 'pairs'} · Not proof of co-location.` :
        'No same-sector candidates in this window.';
    }
    if (result.missingIdentifier) add(output, 'p', `${result.missingIdentifier} rows missing subscriber IDs (in window or time unknown).`);
    if (!context.followTimeline) add(output, 'p', `${utc(result.fromMs)} to ${utc(result.toMs)} (inclusive).`);
    const columns = add(output, 'div');
    columns.className = 'review-timelines';
    renderTimeline(columns, result.left, 'Subscriber A');
    renderTimeline(columns, result.right, 'Subscriber B');
    if (!result.leadExamples.length) return;
    const details = add(output, 'details');
    add(details, 'summary', `Candidate details${result.leadExamples.length < result.leadCount ? ` (first ${result.leadExamples.length})` : ''}`);
    const list = add(details, 'ol');
    for (const pair of result.leadExamples) {
      const item = add(list, 'li', `Verified sector: ${sectorText(pair.left.sector)} · Start gap: ${pair.gapMs / 1000} s`);
      addEvent(add(item,'div','A: '),pair.left);
      addEvent(add(item,'div','B: '),pair.right);
    }
    details.className = 'review-card';
  }

  form.oninput = () => {
    output.replaceChildren();
    status.textContent = 'Inputs changed. Compare again.';
  };
  form.onsubmit = event => {
    event.preventDefault();
    output.replaceChildren();
    let active;
    try { active = context.getSnapshot(); } catch { /* treat as unavailable */ }
    if (!current || active?.caseId !== current.caseId || active.revision !== current.revision ||
        active.rows !== current.rows || active.verifiedSectors !== current.verifiedSectors) {
      refresh();
      return;
    }
    try {
      if (!gap.value || !Number.isInteger(gap.valueAsNumber)) throw new Error('Use whole minutes (0–60).');
      render(compareDevices(current, { caseId: current.caseId, leftId: left.value.trim(), rightId: right.value.trim(),
        fromMs: parseUtc(from.value), toMs: parseUtc(to.value), maxGapMs: gap.valueAsNumber * 60000 }));
    } catch (error) { status.textContent = error.message; }
  };
  let unsubscribe;
  try { unsubscribe = context.subscribe(refresh); }
  catch (error) { root.remove(); throw error; }
  refresh();
  return { refresh, updateDisplayTime, destroy() {
    if (destroyed) return;
    destroyed = true;
    current = null;
    form.oninput = form.onsubmit = null;
    try { unsubscribe(); } finally { root.remove(); }
  } };
}
