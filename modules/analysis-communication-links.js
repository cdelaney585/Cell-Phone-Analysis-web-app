import { destinationKey } from './call-destination-style.js';

// Only these explicit source values establish flow relative to the subscriber.
const sourceDirection = row => typeof row.directionRaw === 'string' ? row.directionRaw.trim() : '';
const isRange = range => Array.isArray(range) && range.length === 2 &&
  [range[0], range[1]].every(bound => typeof bound === 'number' && !Number.isNaN(bound)) && range[0] <= range[1];
const isTime = ts => Number.isFinite(ts) && Math.abs(ts) <= 8.64e15;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const identifier = value => typeof value === 'string' ? value.trim() : '';

/** Aggregate source rows in the inclusive epoch-ms range. The mapped
 * Destination is the other party in both directions. Keep unresolved rows
 * separate, without arrows. Counts are rows, not calls.
 */
export function analyzeCommunicationLinks(rows, range = [-Infinity, Infinity]) {
  if (!Array.isArray(rows) || !isRange(range)) throw new TypeError('Expected normalized rows and an ordered epoch-ms range.');
  const [start, end] = range;
  const counts = { inRange: 0, linked: 0, unknownDirection: 0, missingEndpoint: 0, sameEndpoint: 0, invalidTimestamp: 0 };
  const byLink = new Map();
  const unresolved = [];
  for (const row of rows) {
    if (!isTime(row?.ts)) { counts.invalidTimestamp++; continue; }
    if (row.ts < start || row.ts > end) continue;
    counts.inRange++;
    const label = sourceDirection(row);
    const direction = label.toLowerCase();
    if (direction !== 'outgoing' && direction !== 'incoming') {
      counts.unknownDirection++;
      unresolved.push({ row, reason: 'Direction unavailable' });
      continue;
    }
    const subscriber = identifier(row.sub);
    const other = identifier(row.dest);
    // Compare phone keys without changing the displayed values or link grouping.
    const subscriberKey = destinationKey(subscriber), otherKey = destinationKey(other);
    if (!subscriberKey || !otherKey) {
      counts.missingEndpoint++;
      unresolved.push({ row, reason: 'Endpoint unavailable' });
      continue;
    }
    if (subscriberKey === otherKey) {
      counts.sameEndpoint++;
      unresolved.push({ row, reason: 'Subscriber and destination are the same' });
      continue;
    }
    const [from, to] = direction === 'outgoing' ? [subscriber, other] : [other, subscriber];
    const id = JSON.stringify([from, to]);
    if (!byLink.has(id)) byLink.set(id, { id, from, to, count: 0, records: [], directions: new Set() });
    const link = byLink.get(id);
    link.records.push(row);
    link.directions.add(label);
    link.count++;
    counts.linked++;
  }
  const links = [...byLink.values()].sort((a, b) => b.count - a.count || compare(a.from, b.from) || compare(a.to, b.to));
  for (const link of links) link.records.sort((a, b) => a.ts - b.ts);
  unresolved.sort((a, b) => a.row.ts - b.row.ts);
  return { counts, links, unresolved };
}

const graphLimit = 12;
const pageSize = 20;
const svgNS = 'http://www.w3.org/2000/svg';
const defaultFormatTime = ts => new Date(ts).toISOString();

// The caller supplies only current, validated rows and the selected window.
// An unavailable update clears all results; this UI does not fetch data.
export function createCommunicationLinksUI(container, { formatTime = defaultFormatTime, embedded = false } = {}) {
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
  const connector = '→';
  const note = el(root, 'p', 'Counts are source rows, not unique calls. Links do not establish identity or relationships.');
  note.className = 'review-note';
  const status = el(root, 'p');
  status.setAttribute('role', 'status');
  status.className = 'review-summary';
  const overview = el(root, 'div');
  const listing = el(root, 'div');
  const details = el(root, 'div');
  details.className = 'review-card';
  if (embedded) details.id = 'recorded-link-rows';
  const unresolvedListing = el(root, 'div');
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
  function sourceCells(row) {
    return [formatTime(row.ts), Number.isInteger(row.row) ? row.row : '—', row.sub || '—', row.dest || '—', sourceDirection(row) || '—'];
  }
  function renderUnresolved(unresolved, page = 0) {
    unresolvedListing.replaceChildren();
    const body = table(unresolvedListing, 'Rows without a directed link', ['Start', 'Source row', 'Subscriber', 'Destination (mapped)', 'Direction (source)', 'Flow']);
    for (const { row, reason } of unresolved.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = el(body, 'tr');
      for (const value of [...sourceCells(row), reason]) cell(tr, value);
    }
    return pager(unresolvedListing, 'unresolved rows', page, unresolved.length, next => renderUnresolved(unresolved, next));
  }
  function renderDetails(page) {
    recordPage = page;
    details.replaceChildren();
    if (!selected) return;
    const headers = ['Start', 'Source row', 'Subscriber', 'Destination (mapped)', 'Direction (source)'];
    const body = table(details, `Records: ${selected.from} ${connector} ${selected.to}`, headers);
    for (const row of selected.records.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = el(body, 'tr');
      for (const value of sourceCells(row)) cell(tr, value);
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
    const body = table(listing, 'Directed links', ['From', 'To', 'Direction (source)', 'Records', 'Details']);
    for (const link of links.slice(page * pageSize, (page + 1) * pageSize)) {
      const tr = el(body, 'tr');
      cell(tr, link.from); cell(tr, link.to); cell(tr, [...link.directions].join(' / ')); cell(tr, link.count);
      const control = button(cell(tr), 'Records', () => select(link));
      control.setAttribute('aria-label', `Records for ${link.from} ${connector} ${link.to} (${link.count})`);
      if (embedded) control.setAttribute('aria-controls','recorded-link-rows');
      linkControls.set(link.id, control);
    }
    syncSelection();
    return pager(listing, 'links', page, links.length, renderList);
  }

  // A role-separated layout keeps arrow direction visible even for reciprocal
  // links. Limit visual clutter, not analysis or access to records: the table
  // always contains every link.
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
    const svg = svgEl(overview, 'svg', { viewBox: `0 0 280 ${height}`, role: 'group', 'aria-label': 'Directed link network, from left to right' });
    svg.style.cssText = 'display:block;width:100%';
    const y = index => 42 + index * 30;
    for (const link of shown) {
      const a = y(origins.indexOf(link.from)), b = y(destinations.indexOf(link.to));
      const d = `M 109 ${a} C 130 ${a} 150 ${b} 171 ${b}`;
      const control = svgEl(svg, 'g', { role: 'button', tabindex: 0, 'aria-label': `${link.from} ${connector} ${link.to}, ${link.count} ${link.count === 1 ? 'record' : 'records'}` });
      control.style.cursor = 'pointer';
      const title = svgEl(control, 'title', {});
      title.textContent = `${link.from} ${connector} ${link.to} (${link.count}) · ${[...link.directions].join(' / ')}`;
      svgEl(control, 'path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 18, 'pointer-events': 'stroke' });
      const path = svgEl(control, 'path', { d, fill: 'none', stroke: 'currentColor', class: 'communication-link-line', 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' });
      svgEl(control, 'path', { d: `M 163 ${b - 4} L 171 ${b} L 163 ${b + 4}`, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'pointer-events': 'none' });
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
    for (const [ids, x, label] of [[origins, 103, 'From'], [destinations, 177, 'To']]) {
      const labelAt = (text, yy, size) => {
        svgEl(svg, 'text', { x, y: yy, fill: 'currentColor', 'font-size': size, 'aria-hidden': 'true',
          'text-anchor': x === 103 ? 'end' : 'start', 'pointer-events': 'none' }).textContent = text;
      };
      labelAt(label, 16, 16);
      ids.forEach((id, index) => labelAt(id.length > 10 ? `${id.slice(0, 8)}…` : id, y(index) + 4, 13));
    }
  }

  function update({ rows, range, unavailable } = {}) {
    if (destroyed) return;
    const focused = doc.activeElement;
    const hadFocus = root.contains(focused) && focused !== focusTarget;
    const focusedKey = controls => [...controls].find(([, node]) => node === focused)?.[0];
    const graphFocus = hadFocus ? focusedKey(graphControls) : undefined;
    const listFocus = hadFocus ? focusedKey(linkControls) : undefined;
    const previous = selected?.id;
    overview.replaceChildren(); listing.replaceChildren(); details.replaceChildren(); unresolvedListing.replaceChildren();
    graphControls.clear(); linkControls.clear();
    selectionStatus.textContent = '';
    links = []; selected = undefined;
    const ready = !unavailable && Array.isArray(rows) && isRange(range);
    note.hidden = !ready;
    if (!ready) status.textContent = unavailable || 'Call records or timeline unavailable.';
    else {
      const { counts: c, links: directed, unresolved } = analyzeCommunicationLinks(rows, range);
      links = directed;
      status.textContent = [
        links.length ? `${links.length} directed ${links.length === 1 ? 'link' : 'links'}` : 'No directed links',
        `${c.inRange} ${c.inRange === 1 ? 'row' : 'rows'} in range`,
        c.unknownDirection && `${c.unknownDirection} with direction unavailable`,
        c.missingEndpoint && `${c.missingEndpoint} with an unavailable endpoint`,
        c.sameEndpoint && `${c.sameEndpoint} with the same subscriber and destination`,
        c.invalidTimestamp && `${c.invalidTimestamp} invalid times (all rows)`
      ].filter(Boolean).join(' · ');
      if (links.length) {
        selected = links.find(link => link.id === previous);
        renderGraph();
        renderList(Math.min(linkPage, Math.ceil(links.length / pageSize) - 1));
        renderDetails(selected ? Math.min(recordPage, Math.ceil(selected.count / pageSize) - 1) : 0);
      }
      if (unresolved.length) renderUnresolved(unresolved);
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
      overview.replaceChildren(); listing.replaceChildren(); details.replaceChildren(); unresolvedListing.replaceChildren();
      status.textContent = selectionStatus.textContent = '';
      root.remove();
    }
  };
}
