// A source is one rectangular table. Roles are assigned by the workflow, never
// by columns or row contents. An opted-in tower table can be reused verbatim.
export function prepareTabularSource({name, headers, rows, rowNumbers, worksheet}) {
  if (!Array.isArray(headers) || !headers.length || !Array.isArray(rows) || !rows.length)
    throw Error('The spreadsheet needs headers and at least one record.');
  const h = Array.from(headers, cell => String(cell ?? '').replace(/^\uFEFF/, '').trim());
  if (h.some(cell => !cell) || new Set(h).size !== h.length)
    throw Error('Spreadsheet headers must be nonblank and unique.');
  const numbers = rowNumbers === undefined ? rows.map((_, i) => i + 2) : [...rowNumbers];
  if (numbers.length !== rows.length || Array.from(numbers).some((n, i) => !Number.isSafeInteger(n) || n < 1 || (i > 0 && n <= numbers[i - 1])))
    throw Error('Source row numbers must be positive integers in increasing order, one per data row.');
  const originals = Array.from(rows, (row, i) => {
    if (!Array.isArray(row) || row.length !== h.length)
      throw Error(`Row ${numbers[i]} has the wrong number of columns.`);
    return Object.freeze(Array.from(row, cell => String(cell ?? '')));
  });
  return Object.freeze({name: String(name || 'Spreadsheet'), ...(worksheet == null ? {} : {worksheet: String(worksheet)}), h: Object.freeze(h), originals: Object.freeze(originals),
    rowNumbers: Object.freeze(numbers),
    rows: Object.freeze(originals.map(row => Object.freeze(Object.fromEntries(h.map((key, j) => [key, row[j].trim()])))))
  });
}

export function parseCombinedImportCsv(input, name) {
  const records = [], lines = [];
  let row = [], value = '', quoted = false, line = 1, start = 1;
  const field = () => {row.push(value); value = '';};
  const record = () => {
    field();
    if (row.some(cell => cell.trim())) {records.push(row); lines.push(start);}
    row = [];
  };
  const s = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      if (quoted && s[i + 1] === '"') {value += '"'; i++;}
      else if (quoted || value === '') quoted = !quoted;
      else value += c;
    } else if (!quoted && c === ',') field();
    else if (c === '\r' || c === '\n') {
      const crlf = c === '\r' && s[i + 1] === '\n';
      if (quoted) value += crlf ? '\r\n' : c;
      else {record(); start = line + 1;}
      if (crlf) i++;
      line++;
    } else value += c;
  }
  if (quoted) throw Error(`CSV row ${start}: a quoted field was not closed.`);
  record();
  return prepareTabularSource({name, headers: records[0], rows: records.slice(1), rowNumbers: lines.slice(1)});
}

export function reuseTowerTableForCalls(tower) {
  if (tower?.role !== 'sites' || !tower.combined) throw Error('Enable combined reuse in Load towers first.');
  return {role: 'calls', table: tower.table, reusedFrom: tower};
}

const definitionFields = ['Longitude','Latitude','Azimuth','Beamwidth','Radius'];
// Flags describe the first retained source row's assumptions, not its geometry.
// Units and beamwidth format are applied by the tower stage before comparison.
export function collectTowerDefinitions({rows, rowNumbers, name}, normalize, combined = false) {
  const seen = new Map(), features = [];
  let duplicates = 0;
  rows.forEach((row, i) => {
    const sourceRow = rowNumbers[i];
    const attributes = normalize(row, sourceRow);
    const uid = attributes.SyntheticID;
    const prior = seen.get(uid);
    if (prior) {
      if (!combined) throw Error(`Row ${sourceRow}: duplicate cell ID ${uid}.`);
      const differences = definitionFields.filter(key => attributes[key] !== prior.attributes[key]);
      if (differences.length) throw Error(`${name}: conflicting tower definitions for ${uid} at rows ${prior.sourceRow} and ${sourceRow} (${differences.join(', ')}). Correct the source or use a separate tower inventory.`);
      duplicates++;
      return;
    }
    const feature = {attributes: {OBJECTID: features.length + 1, ...attributes}};
    seen.set(uid, {sourceRow, attributes});
    features.push(feature);
  });
  return {features, duplicates};
}
