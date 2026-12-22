// XLSX only. Keep the caller's existing CSV parser and state/validation workflow.
export const isXlsxFile = file => /\.xlsx$/i.test(file?.name ?? '');
export const XLSX_LIMITS = Object.freeze({ fileBytes: 8_000_000, expandedBytes: 32_000_000,
  entryBytes: 16_000_000, entries: 512, sheets: 32, lastRow: 50_001, lastColumn: 128,
  cells: 250_000, cellChars: 32_767, tableChars: 8_000_000, previewRows: 5, previewColumns: 12 });
const L = XLSX_LIMITS;
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const XLSX = `${MIME}sheet.main+xml`;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fail = message => { throw new Error(message); };
function parsePart(bytes, root, ns) {
  if (!bytes) fail('The XLSX workbook is missing a required part.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('XML document type or entity declarations are not supported in XLSX.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.documentElement.localName !== root || doc.documentElement.namespaceURI !== ns ||
      doc.getElementsByTagNameNS('*', 'parsererror').length) fail('The XLSX workbook contains an invalid XML part.');
  return doc;
}

// Give SheetJS only already inflated, bounded parts; never let it detect another
// spreadsheet format or unpack the original ZIP independently.
async function inflateWorkbook(file, zip, signal) {
  const reader = new zip.ZipReader(new zip.BlobReader(file), { strictness: 'strict' });
  const parts = new Map(), names = new Set();
  let entries = 0, declared = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      signal?.throwIfAborted();
      if (++entries > L.entries) fail(`XLSX contains more than ${L.entries} ZIP entries.`);
      const name = entry.filename;
      if (entry.encrypted || entry.zip64 || ![0, 8].includes(entry.compressionMethod) ||
          !/^[\x21-\x7E]{1,240}$/.test(name) || /[\\:%?#]/.test(name) ||
          name.replace(/\/$/, '').split('/').some(p => !p || p === '.' || p === '..') ||
          names.has(name.toLowerCase())) fail('XLSX contains an unsupported or ambiguous ZIP entry.');
      names.add(name.toLowerCase());
      if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 ||
          entry.uncompressedSize > L.entryBytes || (declared += entry.uncompressedSize) > L.expandedBytes)
        fail('XLSX exceeds the 16 MB per-part or 32 MB total expanded size limit.');
      if (entry.directory) continue;
      if (/\.(?:bin|xlsm|xlsb)$/i.test(name)) fail('Binary, macro-enabled, and embedded Office payloads are not supported.');
      if (!/\.(?:xml|rels)$/i.test(name)) continue; // Never inflate images or other unused parts.
      const chunks = [];
      let bytes = 0;
      await entry.getData(new WritableStream({ write(chunk) {
        bytes += chunk.byteLength;
        if (bytes > entry.uncompressedSize || bytes > L.entryBytes) fail('XLSX ZIP entry expanded past its size limit.');
        chunks.push(chunk);
      }}), { useWebWorkers: false, useCompressionStream: true, checkSignature: true, signal });
      if (bytes !== entry.uncompressedSize) fail('XLSX ZIP entry size does not match its declaration.');
      const content = new Uint8Array(bytes);
      let at = 0;
      for (const chunk of chunks) { content.set(chunk, at); at += chunk.length; }
      parts.set(name, content);
    }
    return parts;
  } finally { await reader.close(); }
}

function makeBook(parts, engine, fileName) {
  const types = parsePart(parts.get('[Content_Types].xml'), 'Types', CT);
  const bookTypes = [...types.getElementsByTagNameNS(CT, 'Override')].filter(e =>
    (e.getAttribute('ContentType') ?? '').includes('main+xml'));
  if (bookTypes.length !== 1 || bookTypes[0].getAttribute('ContentType') !== XLSX ||
      bookTypes[0].getAttribute('PartName') !== '/xl/workbook.xml' ||
      [...parts.keys()].some(name => /^(?:meta-inf\/manifest\.xml|objectdata\.xml)$/i.test(name)))
    fail('Use a standard, unencrypted .xlsx workbook (not XLS, XLSB, XLSM, ODS, or a renamed file).');
  const wb = parsePart(parts.get('xl/workbook.xml'), 'workbook', MAIN);
  const props = wb.getElementsByTagNameNS(MAIN, 'workbookPr');
  const dateFlag = props[0]?.getAttribute('date1904');
  if (props.length > 1 || (dateFlag != null && !['0', '1', 'false', 'true'].includes(dateFlag)))
    fail('The XLSX workbook has an invalid or ambiguous date system.');
  const date1904 = dateFlag === '1' || dateFlag === 'true';
  const rels = parsePart(parts.get('xl/_rels/workbook.xml.rels'), 'Relationships', PKG);
  const relations = new Map();
  for (const rel of rels.getElementsByTagNameNS(PKG, 'Relationship')) {
    const id = rel.getAttribute('Id');
    if (!id || relations.has(id)) fail('The XLSX workbook has ambiguous worksheet relationships.');
    relations.set(id, rel);
  }
  const sheets = [], seen = new Set(), seenPaths = new Set();
  const declarations = wb.getElementsByTagNameNS(MAIN, 'sheet');
  if (declarations.length > L.sheets) fail(`XLSX contains more than ${L.sheets} sheets.`);
  for (const [index, element] of Array.from(declarations).entries()) {
    const name = element.getAttribute('name');
    if (!name || name.length > 31 || seen.has(name.toLowerCase()) || name in Object.prototype)
      fail('The XLSX workbook has an unsupported or duplicate sheet name.');
    seen.add(name.toLowerCase());
    const rel = relations.get(element.getAttributeNS(REL, 'id'));
    if (!rel) fail('The XLSX workbook is missing a worksheet relationship.');
    if (rel.getAttribute('Type') !== `${REL}/worksheet`) continue; // Not a tabular sheet.
    const target = rel.getAttribute('Target') ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    if ((rel.hasAttribute('TargetMode') && rel.getAttribute('TargetMode') !== 'Internal') ||
        !/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path) || !parts.has(path) || seenPaths.has(path))
      fail('The XLSX workbook has a missing, external, or unsupported worksheet path.');
    seenPaths.add(path);
    sheets.push({ name, index, path, hidden: ['hidden', 'veryHidden'].includes(element.getAttribute('state')) });
  }
  if (!sheets.length) fail('The XLSX workbook has no worksheets to select.');
  // Give SheetJS a matching allow-listed virtual container and manifest. It
  // must not try to load metadata, links, comments, drawings, or attachments.
  const allowed = new Set(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']);
  for (const part of [...types.documentElement.children]) {
    if (part === bookTypes[0]) continue;
    const kind = part.getAttribute('ContentType') ?? '';
    const path = (part.getAttribute('PartName') ?? '').replace(/^\//, '');
    const isOverride = part.namespaceURI === CT && part.localName === 'Override';
    if (isOverride && kind === `${MIME}worksheet+xml` && seenPaths.has(path)) continue;
    if (isOverride && /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.(styles|sharedStrings)\+xml$/.test(kind) &&
        /^xl\/[A-Za-z0-9_.-]+\.xml$/.test(path) && parts.has(path) && !seenPaths.has(path)) {
      allowed.add(path);
      continue;
    }
    part.remove();
  }
  const base = Object.create(null);
  const manifest = '[Content_Types].xml';
  base[manifest] = { name: manifest, type: 2, content: new TextEncoder().encode(new XMLSerializer().serializeToString(types)) };
  for (const name of allowed) {
    if (!parts.has(name)) continue;
    const content = parts.get(name);
    if (/<!DOCTYPE|<!ENTITY/i.test(new TextDecoder('utf-8', { fatal: true }).decode(content)))
      fail('XML document type or entity declarations are not supported in XLSX.');
    base[name] = { name, type: 2, content };
  }
  const sheetParts = new Map(sheets.map(({ path }) => [path, parts.get(path)]));
  return Object.freeze({ fileName, sheets: Object.freeze(sheets.map(({ name, hidden }) => Object.freeze({ name, hidden }))),
    readWorksheet(name) {
      const sheet = sheets.find(s => s.name === name);
      if (!sheet) fail('Explicitly select a worksheet from this workbook.');
      const content = sheetParts.get(sheet.path);
      inspectWorksheet(content, engine.utils.decode_cell);
      let parsed;
      try {
        parsed = engine.parse_zip({ files: { ...base, [sheet.path]: { name: sheet.path, type: 2, content } } },
          { sheets: sheet.index, cellFormula: false, cellHTML: false, cellDates: false, cellNF: true,
            cellText: false, bookVBA: false, dense: false, nodim: true });
      } catch (error) { throw new Error('The selected worksheet could not be read. Re-save it as a standard XLSX workbook.', { cause: error }); }
      if (!own(parsed.Sheets ?? {}, name)) fail('The selected worksheet could not be read.');
      return tableFromSheet(parsed.Sheets[name], name, fileName, date1904, engine);
    } });
}

// Use the browser XML parser to enforce policy before value extraction. In
// particular, do not rely on the reader exposing shared/empty formula markers.
function inspectWorksheet(bytes, decodeCell) {
  const doc = parsePart(bytes, 'worksheet', MAIN);
  // Check any namespace: do not pass an ambiguous formula marker to a reader
  // whose XLSX value parser may accept prefix-agnostic tags.
  const formulas = doc.getElementsByTagNameNS('*', 'f');
  if (formulas.length) {
    const at = [...Array(Math.min(formulas.length, 5)).keys()].map(i => formulas[i].parentElement?.getAttribute('r'))
      .filter(a => /^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(a ?? '')).join(', ');
    fail(`Worksheet contains ${formulas.length} formula ${formulas.length === 1 ? 'cell' : 'cells'}${at ? ` (${at})` : ''}. Formulas and cached results are not imported. Paste values into a new worksheet and verify them before importing.`);
  }
  if (doc.getElementsByTagNameNS(MAIN, 'mergeCell').length) fail('Merged cells are not supported. Unmerge cells before importing.');
  const rows = doc.getElementsByTagNameNS(MAIN, 'row');
  const cells = doc.getElementsByTagNameNS(MAIN, 'c');
  if (rows.length > L.lastRow || cells.length > L.cells) fail('Worksheet exceeds the 50,001 physical row or 250,000 cell limit.');
  let last = 0;
  for (const row of rows) {
    const r = row.getAttribute('r') ?? String(last + 1);
    if (!/^[1-9]\d{0,5}$/.test(r) || +r > L.lastRow) fail(`Worksheet uses a row past ${L.lastRow} or has an invalid row number.`);
    if (+r <= last) fail('Worksheet rows are duplicated or out of order.');
    last = +r;
    let column = -1;
    for (const cell of row.children) {
      if (cell.namespaceURI !== MAIN || cell.localName !== 'c') continue;
      const address = cell.getAttribute('r');
      if (address !== null) {
        if (!/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(address)) fail('Worksheet contains an invalid cell reference.');
        const { r: physicalRow, c } = decodeCell(address);
        if (physicalRow + 1 !== last || c <= column) fail('Worksheet contains a misplaced, duplicated or out-of-order cell reference.');
        column = c;
      } else column++;
      if (column >= L.lastColumn) fail(`Worksheet exceeds its supported bounds (${L.lastColumn} columns).`);
      const type = cell.getAttribute('t');
      if (type === 'd') fail('ISO-typed Excel date cells are not supported. Use Excel numeric dates or ISO timestamp text.');
      if (cell.hasAttribute('cm')) fail('Worksheet contains cell metadata (for example dynamic arrays). Paste verified values into a new worksheet.');
      // SheetJS uses parseFloat for numeric cells. Refuse malformed prefixes
      // rather than silently allowing e.g. an invalid `123suffix` to become 123.
      if (type === null || type === 'n') for (const child of cell.children) {
        if (child.namespaceURI !== MAIN || child.localName !== 'v') continue;
        const text = child.textContent.trim();
        if (text && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text))
          fail(`Cell ${address ?? `on row ${last}`} contains an invalid numeric value.`);
      }
    }
  }
}

/** Open a local File. Reads names only for the chooser; readWorksheet(name) is explicit. */
export async function openXlsxWorkbook(file, { signal } = {}) {
  if (!isXlsxFile(file)) fail('Choose a file ending in .xlsx.');
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > L.fileBytes)
    fail('Choose a nonempty XLSX file no larger than 8 MB.');
  signal?.throwIfAborted();
  let zip, engine;
  try {
    [zip, engine] = await Promise.all([import('./vendor/tabular-xlsx/zipjs-2.28.0.mjs'), import('./vendor/tabular-xlsx/sheetjs-0.20.3.mjs')]);
  } catch { fail('Local XLSX support could not load. Use CSV or check that the application includes its vendored XLSX modules.'); }
  let parts;
  try { parts = await inflateWorkbook(file, zip, signal); }
  catch (error) {
    signal?.throwIfAborted();
    if (/^XLSX |^Binary,/.test(error?.message ?? '')) throw error;
    fail('The file is not a readable, unencrypted XLSX ZIP archive, or its contents failed an integrity check.');
  }
  signal?.throwIfAborted();
  return makeBook(parts, engine, file.name);
}

const DAY_MS = 86_400_000;
function serialText(value, date1904, format, address) {
  const tokens = format.replace(/"[^"]*"|\\.|_.|\*./g, '');
  if (/\[[hms]+\]/i.test(tokens)) return String(value); // Elapsed duration in days, not a timestamp.
  if (value < 0 || value >= 3_000_000 || (!date1904 && Math.floor(value) === 60))
    fail(`Cell ${address} has an invalid Excel date/time (including Excel's fictitious 1900-02-29).`);
  const codes = tokens.replace(/\[[^\]]*\]/g, '').replace(/AM\/PM|A\/P/ig, '');
  const clock = /[hs]/i.test(codes);
  const calendar = /[yd]|m{3}/i.test(codes) || (!clock && /m/i.test(codes));
  let ms = Math.round(value * DAY_MS);
  if (!calendar) {
    if (ms >= DAY_MS) fail(`Cell ${address} uses a time-only format but stores a whole day. Use explicit date/time text.`);
    return new Date(ms).toISOString().slice(11, 23);
  }
  if (!date1904 && Math.floor(ms / DAY_MS) === 60) fail(`Cell ${address} rounds to Excel's fictitious 1900-02-29.`);
  if (!date1904 && ms < DAY_MS) fail(`Cell ${address} has no valid calendar date in the Excel 1900 date system.`);
  if (!date1904 && ms >= 61 * DAY_MS) ms -= DAY_MS;
  const iso = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 31) + ms).toISOString();
  if (iso.length !== 24) fail(`Cell ${address} has an out-of-range calendar date.`);
  // No Z: these are wall-clock values; the calling workflow chooses the source zone.
  return ms % DAY_MS === 0 && !clock ? iso.slice(0, 10) : iso.slice(0, 23).replace('T', ' ');
}

function tableFromSheet(sheet, worksheet, fileName, date1904, engine) {
  const contents = new Map(), numberColumns = new Set();
  let width = 0, textSize = 0, count = 0;
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!') || cell.t === 'z') continue;
    const { r, c } = engine.utils.decode_cell(address);
    if (!/^[A-Z]{1,3}[1-9]\d{0,5}$/.test(address) || r < 0 || r >= L.lastRow || c < 0 || c >= L.lastColumn || ++count > L.cells)
      fail(`Worksheet exceeds its supported bounds (${L.lastRow} physical rows, ${L.lastColumn} columns, ${L.cells} cells).`);
    let value;
    if (cell.t === 's' || cell.t === 'str') value = String(cell.v ?? '');
    else if (cell.t === 'b') value = cell.v ? 'TRUE' : 'FALSE';
    else if (cell.t === 'n' && Number.isFinite(cell.v)) {
      const n = cell.v, format = cell.z ?? 'General';
      if (engine.SSF.is_date(format)) value = serialText(n, date1904, format, address);
      else {
        // Honor only unambiguous zero padding, never scientific/currency/grouped display formatting.
        value = /^0{2,64}$/.test(format) && n >= 0 && Number.isSafeInteger(n) ? String(n).padStart(format.length, '0') : String(n);
        if (r > 0) numberColumns.add(c);
      }
    } else fail(`Cell ${address} has an Excel error or unsupported value. Fix it before importing.`);
    if (value.length > L.cellChars || (textSize += value.length) > L.tableChars) fail('Worksheet exceeds the cell or table text limit.');
    if (!value.trim()) continue;
    if (!contents.has(r)) contents.set(r, new Map());
    contents.get(r).set(c, value);
    width = Math.max(width, c + 1);
  }
  if (!contents.has(0) || contents.size < 2) fail('Use worksheet row 1 for headers and include at least one nonblank data row.');
  if (width * contents.size > L.cells) fail(`Worksheet exceeds the ${L.cells} cell limit after filling blank columns.`);
  const record = cells => Array.from({ length: width }, (_, j) => cells.get(j) ?? '');
  const h = record(contents.get(0)).map(v => v.replace(/^\uFEFF/, '').trim());
  if (h.some(v => !v) || new Set(h).size !== h.length) fail('Worksheet row 1 needs nonblank, unique headers for all data columns.');
  const rowNumbers = [...contents.keys()].sort((a, b) => a - b).slice(1).map(r => r + 1);
  const originals = rowNumbers.map(r => record(contents.get(r - 1)));
  const rows = originals.map(row => Object.fromEntries(h.map((key, j) => [key, row[j].trim()])));
  const numericColumns = [...numberColumns].sort((a, b) => a - b).map(c => h[c]).filter(Boolean);
  const warnings = numericColumns.length ? ['Some cells are stored as numbers. For identifiers, Excel may already have removed leading zeros or rounded digits. Simple zero-padding formats are retained, but missing original digits cannot be recovered. Verify ID columns or use source text.'] : [];
  return { format: 'xlsx', h, rows, originals, rowNumbers, worksheet, fileName,
    dateSystem: date1904 ? '1904' : '1900', numericColumns, warnings };
}

/**
 * Owns only a temporary picker under container. Resolves the confirmed table or
 * null on Cancel/abort. A malformed workbook rejects; invalid sheets remain
 * unconfirmed and can be changed. Supply an AbortSignal for superseded uploads.
 */
export async function chooseXlsxWorksheet(container, file, { roleLabel = 'this import', signal, returnFocus } = {}) {
  let book;
  try { book = await openXlsxWorkbook(file, { signal }); }
  catch (error) { if (signal?.aborted) return null; throw error; }
  if (signal?.aborted) return null;
  const doc = container.ownerDocument;
  const add = (parent, tag, content) => {
    const el = doc.createElement(tag);
    if (content != null) el.textContent = content;
    parent.append(el);
    return el;
  };
  const host = add(container, 'fieldset');
  host.dataset.xlsxWorksheetPicker = '';
  add(host, 'legend', `Select a worksheet for ${roleLabel}`);
  const label = add(host, 'label', 'Worksheet ');
  const select = add(label, 'select');
  add(select, 'option', 'Choose a worksheet').value = '';
  book.sheets.forEach(({ name, hidden }, i) => { add(select, 'option', hidden ? `${name} (hidden)` : name).value = String(i); });
  const status = add(host, 'p', 'Choose a worksheet to preview its headers and records.');
  status.setAttribute('role', 'status');
  const preview = add(host, 'div');
  preview.style.overflowX = 'auto';
  const use = add(host, 'button', 'Use this worksheet');
  const cancel = add(host, 'button', 'Cancel');
  use.type = cancel.type = 'button';
  use.disabled = true;
  select.focus();
  return new Promise(resolve => {
    let candidate;
    const finish = result => {
      signal?.removeEventListener('abort', abort);
      if (host.contains(doc.activeElement)) returnFocus?.focus({preventScroll:true});
      host.remove();
      resolve(result);
    };
    const abort = () => finish(null);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) return abort();
    const clip = text => text.length > 120 ? `${text.slice(0, 120)}…` : text;
    select.addEventListener('change', () => {
      candidate = undefined;
      use.disabled = true;
      preview.replaceChildren();
      if (select.value === '') { status.textContent = 'Choose a worksheet to preview.'; return; }
      try {
        const table = book.readWorksheet(book.sheets[Number(select.value)].name);
        status.textContent = `${table.rows.length} records; ${table.h.length} columns. Excel ${table.dateSystem} date system. Serial dates have no timezone; use the workflow’s source time zone. ${table.warnings.join(' ')}`;
        if (table.numericColumns.length) add(preview, 'p', `Columns with numeric cells: ${table.numericColumns.slice(0, 12).map(clip).join(', ')}${table.numericColumns.length > 12 ? ', …' : ''}`);
        const grid = add(preview, 'table');
        add(grid, 'caption', `Preview: first ${Math.min(table.rows.length, L.previewRows)} records and ${Math.min(table.h.length, L.previewColumns)} columns`);
        const headers = add(add(grid, 'thead'), 'tr');
        for (const text of ['Worksheet row', ...table.h.slice(0, L.previewColumns)]) add(headers, 'th', clip(text)).scope = 'col';
        const body = add(grid, 'tbody');
        table.originals.slice(0, L.previewRows).forEach((record, i) => {
          const tr = add(body, 'tr');
          add(tr, 'th', String(table.rowNumbers[i])).scope = 'row';
          record.slice(0, L.previewColumns).forEach(text => add(tr, 'td', clip(text)));
        });
        candidate = table;
        use.disabled = false;
      } catch (error) { status.textContent = error.message; }
    });
    use.addEventListener('click', () => { if (candidate) finish(candidate); });
    cancel.addEventListener('click', abort);
  });
}
