// A direction is relative to `sub`, never inferred from a tower match, field
// name, or row order. `dest` may be a called number (even on inbound rows).
const isRange = range => Array.isArray(range) && range.length === 2 &&
  [range[0], range[1]].every(bound => typeof bound === 'number' && !Number.isNaN(bound)) && range[0] <= range[1];
const isTime = ts => Number.isFinite(ts) && Math.abs(ts) <= 8.64e15;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const identifier = value => {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^(?:n\/?a|none|null|unknown|not available|[-—]+)$/i.test(id) ? '' : id;
};

/**
 * Aggregate one record per normalized source row in the inclusive epoch-ms
 * range. `direction` must be explicitly verified as incoming or outgoing with
 * respect to `sub`. Incoming requires `counterparty` (the verified caller);
 * outgoing uses `counterparty` if supplied, otherwise the mapped `dest`.
 * To use a verified other-party field for inbound calls, map it to counterparty.
 * With recordedPairs, group mapped sub/dest as unordered endpoint pairs.
 * Callers must establish field semantics before enabling that mode.
 * Neither GP features nor popup attributes are inputs. No ID fuzzy matching,
 * person/relationship inference, or deduplication of repeated source rows.
 * Links sort by count descending, then from/to; records sort by time, then
 * input order. Records are read-only references into the caller's rows.
 */
export function analyzeCommunicationLinks(rows, range = [-Infinity, Infinity], { recordedPairs = false } = {}) {
  if (!Array.isArray(rows) || !isRange(range)) throw new TypeError('Expected normalized rows and an ordered epoch-ms range.');
  const [start, end] = range;
  const counts = { inRange: 0, linked: 0, unknownDirection: 0, missingEndpoint: 0, invalidTimestamp: 0 };
  const byLink = new Map();
  for (const row of rows) {
    if (!isTime(row?.ts)) { counts.invalidTimestamp++; continue; }
    if (row.ts < start || row.ts > end) continue;
    counts.inRange++;
    const direction = typeof row.direction === 'string' ? row.direction.trim().toLowerCase() : '';
    if (!recordedPairs && direction !== 'outgoing' && direction !== 'incoming') { counts.unknownDirection++; continue; }
    const subscriber = identifier(row.sub);
    const other = identifier(recordedPairs ? row.dest : row.counterparty ?? (direction === 'outgoing' ? row.dest : ''));
    if (!subscriber || !other) { counts.missingEndpoint++; continue; }
    const [from, to] = recordedPairs ? [subscriber, other].sort(compare) : direction === 'outgoing' ? [subscriber, other] : [other, subscriber];
    const id = JSON.stringify([from, to]);
    if (!byLink.has(id)) byLink.set(id, { id, from, to, count: 0, records: [] });
    const link = byLink.get(id);
    link.records.push(row);
    link.count++;
    counts.linked++;
  }
  const links = [...byLink.values()].sort((a, b) => b.count - a.count || compare(a.from, b.from) || compare(a.to, b.to));
  for (const link of links) link.records.sort((a, b) => a.ts - b.ts);
  return { counts, links };
}

const graphLimit = 12;
const pageSize = 20;
const svgNS = 'http://www.w3.org/2000/svg';
const defaultFormatTime = ts => new Date(ts).toISOString();

/**
 * Mount into a caller-owned container. Call update({rows, range, fictional})
 * with source rows and the current inclusive epoch-ms range, after both data
 * and timeline changes. `fictional: true` is a required provenance assertion,
 * not something this UI can infer from values. An explicit recordedPairs UI
 * may alternatively accept endpointsConfirmed per update after source review.
 * Omission clears prior results.
 * destroy() removes only this instance. No subscriptions or network requests.
 */
export function createCommunicationLinksUI(container, { formatTime = defaultFormatTime, recordedPairs = false, embedded = false } = {}) {
  const doc = container.ownerDocument;
  function el(parent, tag, text) {
    const node = doc.createElement(tag);
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  }
  function button(parent, text, action) {
    const node = el(parent, 'button', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function table(parent, caption, columns) {
    const outer = el(parent, 'div');
    outer.className = 'review-table-wrap';
    const node = el(outer, 'table');
    node.className = 'review-table';
    el(node, 'caption', caption);
    const header = el(el(node, 'thead'), 'tr');
    for (const column of columns) el(header, 'th', column).scope = 'col';
    return el(node, 'tbody');
  }
  function cell(tr, value) {
    const td = el(tr, 'td', value);
    td.style.overflowWrap = 'anywhere';
    return td;
  }
  function pager(parent, label, page, length, go) {
    const total = Math.ceil(length / pageSize);
    if (total <= 1) return;
    const bar = el(parent, 'div');
    bar.className = 'review-pager';
    function step(delta) {
      const controls = go(page + delta);
      const primary = delta > 0 ? controls.next : controls.prev;
      const fallback = delta > 0 ? controls.prev : controls.next;
      (primary.disabled ? fallback : primary).focus();
    }
    const prev = button(bar, `Previous ${label}`, () => step(-1));
    el(bar, 'span', `Page ${page + 1} of ${total}`).setAttribute('role','status');
    const next = button(bar, `Next ${label}`, () => step(1));
    prev.disabled = page === 0;
    next.disabled = page + 1 === total;
    return { prev, next };
  }
  const root = el(container, 'section');
  root.className = 'communication-links';
  root.setAttribute('aria-label', 'Communication links');
  const focusTarget = embedded ? root : el(root, 'h3', 'Communication links');
  focusTarget.tabIndex = -1;
  const connector = recordedPairs ? '—' : '→';
  el(root, 'p', recordedPairs ? 'Counts are source rows, not unique calls. Pairs do not establish direction, identity, or relationships.' : 'Fictional data only. Directed links count rows with two endpoints, not unique calls.').className = 'review-note';
  const status = el(root, 'p');
  status.setAttribute('role', 'status');
  status.className = 'review-summary';
  const overview = el(root, 'div');
  const listing = el(root, 'div');
  const details = el(root, 'div');
  details.className = 'review-card';
  if (embedded) details.id = 'recorded-link-rows';
  const selectionStatus = el(root, 'p');
  selectionStatus.setAttribute('role', 'status');
  // Keep the live region in the accessibility tree without adding a duplicate
  // visual heading below the detail controls.
  selectionStatus.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
  let links = [], selected, linkPage = 0, recordPage = 0, destroyed = false;
  const linkControls = new Map(), graphControls = new Map();

  function syncSelection() {
    for (const controls of [linkControls, graphControls]) {
      for (const [id, node] of controls) {
        const active = selected?.id === id;
        node.setAttribute('aria-pressed', String(active));
        if (node.namespaceURI === svgNS) node.querySelector('.communication-link-line').setAttribute('stroke-width', active ? 4 : 2);
      }
    }
  }
  function renderDetails(page) {
    recordPage = page;
    details.replaceChildren();
    if (!selected) return;
    const showRawDirection = recordedPairs && selected.records.some(row => row.directionRaw);
    const headers = ['Start', 'Source row', 'Subscriber', recordedPairs ? 'Mapped endpoint' : 'Direction'];
    if (showRawDirection) headers.push('Direction (source)');
    const body = table(details, `Records: ${selected.from} ${connector} ${selected.to}`, headers);
    for (const row of selected.records.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = el(body, 'tr');
      for (const value of [formatTime(row.ts), Number.isInteger(row.row) ? row.row : '—', row.sub, recordedPairs ? row.dest : row.direction.trim().toLowerCase()]) cell(tr, value);
      if (showRawDirection) cell(tr, row.directionRaw || '—');
    }
    return pager(details, 'records', page, selected.count, renderDetails);
  }
  function select(link) {
    selected = selected?.id === link.id ? undefined : link;
    syncSelection();
    renderDetails(0);
    selectionStatus.textContent = selected ? `Records open for ${link.from} ${connector} ${link.to}.` : 'Link details closed.';
  }
  function renderList(page) {
    linkPage = page;
    listing.replaceChildren();
    linkControls.clear();
    const body = table(listing, recordedPairs ? 'Recorded pairs' : 'Directed links', recordedPairs ? ['ID 1', 'ID 2', 'Records', 'Details'] : ['From', 'To', 'Records', 'Details']);
    for (const link of links.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = el(body, 'tr');
      cell(tr, link.from); cell(tr, link.to); cell(tr, link.count);
      const control = button(cell(tr), 'Records', () => select(link));
      control.setAttribute('aria-label', `Records for ${link.from} ${connector} ${link.to} (${link.count})`);
      if (embedded) control.setAttribute('aria-controls','recorded-link-rows');
      linkControls.set(link.id, control);
    }
    syncSelection();
    return pager(listing, 'links', page, links.length, renderList);
  }

  // A role-separated layout keeps arrow direction visible even for reciprocal
  // links and for the same identifier on both ends. Limit visual clutter, not
  // analysis or access to records: the table always contains every link.
  function renderGraph() {
    const shown = links.slice(0, graphLimit);
    overview.className = 'review-card review-network';
    el(overview, 'h4', 'Network');
    if (shown.length < links.length) el(overview, 'p', `Top ${shown.length} of ${links.length}`);
    const origins = [...new Set(shown.map(l => l.from))];
    const destinations = [...new Set(shown.map(l => l.to))];
    const height = 48 + 30 * Math.max(origins.length, destinations.length);
    function svgEl(parent, tag, attrs) {
      const node = doc.createElementNS(svgNS, tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
      parent.append(node);
      return node;
    }
    const svg = svgEl(overview, 'svg', { viewBox: `0 0 280 ${height}`, role: 'group', 'aria-label': recordedPairs ? 'Undirected recorded association network' : 'Directed link network, from left to right' });
    svg.style.cssText = 'display:block;width:100%';
    const y = index => 42 + index * 30;
    for (const link of shown) {
      const a = y(origins.indexOf(link.from)), b = y(destinations.indexOf(link.to));
      const d = `M 109 ${a} C 130 ${a} 150 ${b} 171 ${b}`;
      const control = svgEl(svg, 'g', { role: 'button', tabindex: 0, 'aria-label': `${link.from} ${connector} ${link.to}, ${link.count} ${link.count === 1 ? 'record' : 'records'}` });
      control.style.cursor = 'pointer';
      const title = svgEl(control, 'title', {});
      title.textContent = `${link.from} ${connector} ${link.to} (${link.count})`;
      svgEl(control, 'path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 18, 'pointer-events': 'stroke' });
      const path = svgEl(control, 'path', { d, fill: 'none', stroke: 'currentColor', class: 'communication-link-line', 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' });
      if (!recordedPairs) svgEl(control, 'path', { d: `M 163 ${b - 4} L 171 ${b} L 163 ${b + 4}`, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'pointer-events': 'none' });
      control.addEventListener('click', () => select(link));
      control.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) select(link);
      });
      control.addEventListener('focus', () => path.setAttribute('stroke-dasharray', '5 3'));
      control.addEventListener('blur', () => path.removeAttribute('stroke-dasharray'));
      graphControls.set(link.id, control);
    }
    for (const [ids, x, label] of [[origins, 103, recordedPairs ? 'ID 1' : 'From'], [destinations, 177, recordedPairs ? 'ID 2' : 'To']]) {
      const labelAt = (text, yy, size) => {
        svgEl(svg, 'text', { x, y: yy, fill: 'currentColor', 'font-size': size, 'aria-hidden': 'true',
          'text-anchor': x === 103 ? 'end' : 'start', 'pointer-events': 'none' }).textContent = text;
      };
      labelAt(label, 16, 16);
      ids.forEach((id, index) => labelAt(id.length > 10 ? `${id.slice(0, 8)}…` : id, y(index) + 4, 13));
    }
  }

  function update({ rows, range, fictional, endpointsConfirmed = false, showConfirmationPrompt = !embedded } = {}) {
    if (destroyed) return;
    const focused = doc.activeElement;
    const hadFocus = root.contains(focused) && focused !== focusTarget;
    const focusedKey = controls => [...controls].find(([, node]) => node === focused)?.[0];
    const graphFocus = hadFocus ? focusedKey(graphControls) : undefined;
    const listFocus = hadFocus ? focusedKey(linkControls) : undefined;
    const previous = selected?.id;
    overview.replaceChildren(); listing.replaceChildren(); details.replaceChildren();
    graphControls.clear(); linkControls.clear();
    selectionStatus.textContent = '';
    links = []; selected = undefined;
    if (recordedPairs && fictional !== true && !endpointsConfirmed) status.textContent = showConfirmationPrompt ? 'Confirm both endpoints to see pairs.' : '';
    else if (!recordedPairs && fictional !== true) status.textContent = 'Load fictional call records.';
    else if (!Array.isArray(rows) || !isRange(range)) status.textContent = 'Call records or timeline unavailable.';
    else {
      const analysis = analyzeCommunicationLinks(rows, range, { recordedPairs });
      const c = analysis.counts;
      links = analysis.links;
      const kind = recordedPairs ? (links.length === 1 ? 'pair' : 'pairs') : (links.length === 1 ? 'directed link' : 'directed links');
      status.textContent = [
        links.length ? `${links.length} ${kind}` : recordedPairs ? 'No recorded pairs' : 'No directed links',
        `${c.inRange} ${c.inRange === 1 ? 'row' : 'rows'} in range`,
        !recordedPairs && c.unknownDirection && `${c.unknownDirection} unknown direction`,
        c.missingEndpoint && `${c.missingEndpoint} rows missing an endpoint`,
        c.invalidTimestamp && `${c.invalidTimestamp} invalid times (all rows)`
      ].filter(Boolean).join(' · ');
      if (links.length) {
        selected = links.find(link => link.id === previous);
        renderGraph();
        renderList(Math.min(linkPage, Math.ceil(links.length / pageSize) - 1));
        renderDetails(selected ? Math.min(recordPage, Math.ceil(selected.count / pageSize) - 1) : 0);
      }
    }
    if (!links.length) linkPage = recordPage = 0;
    if (hadFocus) (graphControls.get(graphFocus) ?? linkControls.get(listFocus) ?? focusTarget).focus();
  }
  update();
  return {
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      links = []; selected = undefined;
      linkControls.clear(); graphControls.clear();
      overview.replaceChildren(); listing.replaceChildren(); details.replaceChildren();
      status.textContent = selectionStatus.textContent = '';
      root.remove();
    }
  };
}
