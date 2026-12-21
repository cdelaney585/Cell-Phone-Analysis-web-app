import { parseInputDateTime } from './display-time.js';
import { sourceSectorId } from './source-identifiers.js';

// Ordinals count nonblank CSV data records; line numbers are physical lines.
export function parseSourceCsv(text) {
  const records = [];
  let fields = [], value = '', quoted = false, afterQuote = false, line = 1, start = 1;
  const field = () => { fields.push(value); value = ''; afterQuote = false; };
  const record = () => {
    field();
    if (fields.some(v => v.trim())) records.push({ values: fields, startLine: start, endLine: line });
    fields = [];
  };
  text = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; afterQuote = true; }
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        value += '\n'; line++;
      } else value += c;
    } else if (c === '"') {
      if (value !== '' || afterQuote) throw Error(`Invalid quote on line ${line}.`);
      quoted = true;
    } else if (c === ',') field();
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record(); line++; start = line;
    } else {
      if (afterQuote && !/\s/.test(c)) throw Error(`Invalid text after quote on line ${line}.`);
      if (!afterQuote) value += c;
    }
  }
  if (quoted) throw Error('A quoted CSV field was not closed.');
  record();
  if (records.length < 2) throw Error('CSV needs headers and at least one nonblank record.');
  const headers = records.shift().values.map(v => v.trim());
  if (headers.some(v => !v) || new Set(headers).size !== headers.length) throw Error('CSV headers must be nonblank and unique.');
  return {
    headers,
    rows: records.map((r, i) => ({
      ordinal: i + 1, startLine: r.startLine, endLine: r.endLine,
      values: r.values,
      malformed: r.values.length !== headers.length
    }))
  };
}

const field = (name, type, length) => ({ name, alias: name, type, ...(length ? { length } : {}) });
const get = (source, row, name) => {
  const index = source.headers.indexOf(name);
  return index < 0 ? '' : String(row.values[index] ?? '').trim();
};
const present = value => String(value ?? '').trim() !== '';

export function submittedRowsAfterFailure(diagnostic, attempted, previous) {
  if (previous != null) return previous;
  // The transport creates retrieval diagnostics only after a job succeeds.
  const stage = diagnostic?.stage;
  const acknowledged = stage === 'Result retrieval' ||
    (['Processing', 'Job status check'].includes(stage) && !!diagnostic?.jobId);
  return acknowledged ? attempted : null;
}

export function validateSource(source, config) {
  const m = config.mapping;
  const identity = m.id ? [m.id] : [m.site, m.sector];
  const required = source.kind === 'calls' ? [...identity, m.time, m.sub] : [...identity, m.x, m.y];
  if (required.some(x => !x) || new Set(required).size !== required.length)
    throw Error('Choose distinct required ID, time/subscriber or coordinate columns.');
  if (source.kind === 'calls') {
    try { new Intl.DateTimeFormat('en', { timeZone: config.zone }).format(); }
    catch { throw Error('Enter a valid IANA input time zone, such as UTC.'); }
  } else {
    if (!config.unit) throw Error('Choose the inventory radius unit.');
    if (!Number.isSafeInteger(Number(config.wkid)) || Number(config.wkid) <= 0) throw Error('Enter a projected output WKID.');
    if (config.start && config.end && config.start > config.end) throw Error('Inventory effective start must not follow its end.');
  }
  const rows = source.rows.map(row => {
    const result = { ...row, sourceId: source.id, version: source.version, status: 'unresolved', reasons: [] };
    let ts, adjusted = '';
    if (source.kind === 'calls') {
      // A rejected record can still have a valid time; adjusted DST values cannot.
      result.timestamp = { instant: null, status: 'unavailable' };
      if (!row.malformed) {
        const rawTime = get(source, row, m.time);
        ts = parseInputDateTime(rawTime, config.zone, {
          dateOrder: config.dateOrder, onAdjustment: kind => { if (kind !== 'date-order') adjusted = kind; }
        });
        const status = !rawTime ? 'unavailable' : adjusted || (Number.isFinite(ts) ? 'valid' : 'invalid');
        result.timestamp = { instant: status === 'valid' ? ts : null, status };
      }
    }
    if (row.malformed) { result.status = 'rejected'; result.reasons.push('Wrong number of CSV columns.'); return result; }
    let cell;
    try { cell = sourceSectorId(get(source, row, m.id), get(source, row, m.network), get(source, row, m.site), get(source, row, m.sector)); }
    catch (error) { result.status = 'rejected'; result.reasons.push(error.message); return result; }
    if (!cell) { result.status = 'rejected'; result.reasons.push('Missing sector identifier.'); return result; }
    if (cell.length > 255) { result.status = 'rejected'; result.reasons.push('Sector identifier exceeds 255 characters.'); return result; }
    if (source.kind === 'calls') {
      const sub = get(source, row, m.sub), dest = get(source, row, m.dest);
      if (!sub || sub.length > 255 || dest.length > 255) result.reasons.push('Missing or oversized subscriber/destination.');
      if (!Number.isFinite(ts) || adjusted) result.reasons.push(adjusted ? `Ambiguous or nonexistent local time (${adjusted}); supply an explicit offset.` : 'Invalid or ambiguous timestamp.');
      result.normalized = { cell, sub, dest, ts };
    } else {
      const x = get(source, row, m.x), y = get(source, row, m.y);
      const numeric = key => {
        const fromColumn = get(source, row, m[key]);
        const raw = present(fromColumn) ? fromColumn : config.manual[key];
        return { value: present(raw) ? Number(raw) : NaN, provenance: present(fromColumn) ? 'source' : 'assumed' };
      };
      const az = numeric('az'), bw = numeric('bw'), rad = numeric('rad');
      if (!present(x) || !present(y) || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y)) || Math.abs(Number(x)) > 180 || Math.abs(Number(y)) > 90) result.reasons.push('Invalid longitude or latitude.');
      if (!Number.isFinite(az.value) || az.value < 0 || az.value > 360) result.reasons.push('Invalid azimuth.');
      if (!Number.isFinite(bw.value) || bw.value <= 0 || bw.value > (config.beam === 'half' ? 180 : 360)) result.reasons.push('Invalid beamwidth.');
      if (!Number.isFinite(rad.value) || rad.value <= 0) result.reasons.push('Invalid radius.');
      result.normalized = { cell, x: Number(x), y: Number(y), az, bw, rad };
    }
    if (result.reasons.length) result.status = 'rejected';
    return result;
  });
  if (source.kind === 'inventory') {
    const ids = new Map();
    for (const row of rows.filter(r => r.normalized)) {
      const list = ids.get(row.normalized.cell) ?? [];
      list.push(row); ids.set(row.normalized.cell, list);
    }
    for (const list of ids.values()) if (list.length > 1) for (const row of list) {
      if (row.status !== 'rejected') row.status = 'unresolved';
      row.reasons.push('Duplicate inventory identifier; resolve before submitting.');
    }
  }
  return rows;
}

export function inventoryParameters(rows, config) {
  if (rows.some(r => r.reasons.length)) throw Error('Resolve every inventory exception before running the tower job.');
  const fs = [
    field('OBJECTID', 'esriFieldTypeOID'), field('SyntheticID', 'esriFieldTypeString', 255),
    ...['Longitude', 'Latitude', 'Azimuth', 'Beamwidth', 'Radius'].map(n => field(n, 'esriFieldTypeDouble'))
  ];
  const byName = name => fs.find(f => f.name === name);
  return {
    in_table: { objectIdFieldName: 'OBJECTID', fields: fs, features: rows.map((r, i) => ({
      attributes: { OBJECTID: i + 1, SyntheticID: r.normalized.cell, Longitude: r.normalized.x, Latitude: r.normalized.y,
        Azimuth: r.normalized.az.value, Beamwidth: r.normalized.bw.value * (config.beam === 'half' ? 2 : 1), Radius: r.normalized.rad.value }
    })) },
    id_fields: [['UNIQUE_ID', byName('SyntheticID')]], x_field: byName('Longitude'), y_field: byName('Latitude'),
    in_coordinate_system: { wkid: 4326 }, azimuth_field: byName('Azimuth'), beamwidth_field: byName('Beamwidth'),
    beamwidth_type: 'FULL_BEAMWIDTH', radius_field: byName('Radius'), radius_unit: config.unit
  };
}

export function counts(source) {
  if (!source.validated) return { input: source.rows.length, matched: 0, unmatched: 0, rejected: 0, unresolved: source.rows.length };
  const result = { input: source.validated.length, matched: 0, unmatched: 0, rejected: 0, unresolved: 0 };
  for (const row of source.validated) result[row.status]++;
  return result;
}

export function createWorkspace() {
  const sources = new Map();
  let next = 0, generation = 0;
  const get = id => sources.get(id);
  const invalidateCall = source => {
    source.results = null; source.attempt = null;
    if (source.validated) for (const row of source.validated) {
      row.version = source.version;
      if (row.status !== 'rejected') row.status = 'unresolved';
    }
  };
  const invalidate = source => {
    source.version++;
    source.validated = null;
    source.results = null; source.attempt = null;
    if (source.kind === 'inventory') for (const call of sources.values()) {
      if (call.kind === 'calls' && call.inventoryId === source.id) { call.version++; invalidateCall(call); }
    }
  };
  return {
    list: () => [...sources.values()], get,
    add(kind, label, fileName, parsed) {
      if (!['calls', 'inventory'].includes(kind)) throw Error('Unknown source kind.');
      const source = { id: `source-${++next}`, version: 1, kind, label, fileName, ...parsed, validated: null, config: null, inventoryId: '', results: null, attempt: null };
      sources.set(source.id, source); return source;
    },
    change(id) { const source = get(id); if (source) invalidate(source); },
    validate(id, config) {
      const source = get(id);
      if (!source) throw Error('Source is no longer available.');
      const rows = validateSource(source, config);
      invalidate(source);
      source.config = structuredClone(config);
      source.validated = rows.map(row => ({ ...row, version: source.version }));
      return source;
    },
    associate(id, inventoryId) {
      const source = get(id);
      if (!source || source.kind !== 'calls' || (inventoryId && get(inventoryId)?.kind !== 'inventory')) throw Error('Invalid inventory association.');
      if (source.inventoryId !== inventoryId) { source.inventoryId = inventoryId; source.version++; invalidateCall(source); }
    },
    beginRun(id) {
      const source = get(id);
      if (!source?.validated) throw Error('Validate this source first.');
      source.version++;
      source.validated = source.validated.map(row => ({ ...row, version: source.version }));
      source.results = null;
      source.attempt = { status: 'running', submitted: null };
      if (source.kind === 'inventory') for (const call of sources.values()) {
        if (call.kind === 'calls' && call.inventoryId === source.id) { call.version++; invalidateCall(call); }
      }
      return this.snapshot(id);
    },
    applyInventory(snapshot, results) {
      if (!this.current(snapshot)) return false;
      const source = get(snapshot.id);
      if (source.kind !== 'inventory') return false;
      source.results = results;
      source.attempt = { status: 'complete', submitted: source.validated.length };
      return true;
    },
    applyCall(snapshot, results, submitted) {
      if (!this.current(snapshot)) return false;
      const source = get(snapshot.id);
      if (source.kind !== 'calls') return false;
      source.results = results;
      source.attempt = { status: 'complete', submitted, lineage: 'unknown' };
      return true;
    },
    remove(id) {
      const source = get(id); if (!source) return;
      invalidate(source); sources.delete(id);
      if (source.kind === 'inventory') for (const call of sources.values()) if (call.inventoryId === id) call.inventoryId = '';
    },
    clear() { generation++; sources.clear(); },
    snapshot(id) {
      const source = get(id), inventory = source?.inventoryId && get(source.inventoryId);
      return { generation, id, version: source?.version, inventoryId: inventory?.id, inventoryVersion: inventory?.version };
    },
    current(snapshot) {
      const source = get(snapshot.id);
      const inventory = source?.inventoryId && get(source.inventoryId);
      return generation === snapshot.generation && !!source && source.version === snapshot.version &&
        (inventory?.id || undefined) === snapshot.inventoryId && inventory?.version === snapshot.inventoryVersion;
    }
  };
}
