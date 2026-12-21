import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, parseSourceCsv, validateSource, inventoryParameters, counts, submittedRowsAfterFailure } from '../modules/multi-input-model.js';
import { makeCallParameters } from '../modules/gp-workflow.js';

const callConfig = {
  mapping: { id: 'cell', time: 'time', sub: 'subscriber', dest: 'destination' },
  zone: 'America/New_York', dateOrder: 'mdy'
};
const inventoryConfig = {
  mapping: { id: 'cell', x: 'longitude', y: 'latitude', az: 'azimuth', bw: 'beam', rad: 'radius' },
  unit: 'Meters', beam: 'full', wkid: '3857', start: '', end: '', manual: { az: '', bw: '', rad: '' }
};
const callCsv = `cell,time,subscriber,destination
001,2025-01-02 12:00:00,555-0101,555-0102
001,2025-01-02 12:00:00,555-0101,555-0102
002,2025-11-02 01:30:00,555-0101,
003,2025-03-09 02:30:00,555-0101,
`;
const inventoryCsv = `cell,longitude,latitude,azimuth,beam,radius
001,-100,40,90,120,500
002,-101,41,180,90,600
`;
const source = (kind, csv, id = 'source-1') => ({ id, version: 1, kind, ...parseSourceCsv(csv) });

test('CSV source references distinguish multiline records and malformed rows without losing originals', () => {
  const parsed = parseSourceCsv('id,note\r\n001,"one\r\ntwo"\r\n\r\n002,ok,extra\r\n');
  assert.deepEqual(parsed.rows.map(r => [r.ordinal, r.startLine, r.endLine, r.malformed]), [[1, 2, 3, false], [2, 5, 5, true]]);
  assert.deepEqual(parsed.rows[0].values, ['001', 'one\ntwo']);
  assert.throws(() => parseSourceCsv('a,b\n"x,y'), /not closed/);
});

test('different source mappings and zones preserve duplicate records and reject DST ambiguities', () => {
  const first = source('calls', callCsv);
  const rows = validateSource(first, callConfig);
  assert.equal(rows[0].normalized.cell, '001');
  assert.equal(rows[0].normalized.ts, rows[1].normalized.ts);
  assert.deepEqual(rows.map(r => r.status), ['unresolved', 'unresolved', 'rejected', 'rejected']);
  assert.match(rows[2].reasons[0], /repeated/);
  assert.match(rows[3].reasons[0], /skipped/);
  const other = source('calls', 'sector,when,sub\n001,2025-01-02 12:00:00,555-0101\n', 'source-2');
  const utc = validateSource(other, { mapping: { id: 'sector', time: 'when', sub: 'sub' }, zone: 'UTC', dateOrder: '' });
  assert.notEqual(utc[0].normalized.ts, rows[0].normalized.ts);
  assert.notEqual(utc[0].sourceId, rows[0].sourceId);
  assert.equal(utc[0].ordinal, rows[0].ordinal);
});

test('duplicate inventory identifiers and invalid rows block any tower submission', () => {
  const input = source('inventory', inventoryCsv + '001,-102,42,270,90,500\n');
  const rows = validateSource(input, inventoryConfig);
  assert.match(rows[0].reasons[0], /Duplicate/);
  assert.match(rows[2].reasons[0], /Duplicate/);
  assert.throws(() => inventoryParameters(rows, inventoryConfig), /every inventory exception/);
});

test('composite IDs reject delimiter collisions without rejecting already-combined IDs', () => {
  const csv = `combined,network,site,sector,time,subscriber
,A|B,C,D,2025-01-02T12:00:00Z,555-0101
,A,B|C,D,2025-01-02T12:00:00Z,555-0101
,A,B,C|D,2025-01-02T12:00:00Z,555-0101
,A,B,C,2025-01-02T12:00:00Z,555-0101
A|B|C,A|B,C,D,2025-01-02T12:00:00Z,555-0101
`;
  const composite = { mapping: { network: 'network', site: 'site', sector: 'sector', time: 'time', sub: 'subscriber' }, zone: 'UTC', dateOrder: '' };
  const calls = validateSource(source('calls', csv), composite);
  assert.deepEqual(calls.map(r => r.status), ['rejected', 'rejected', 'rejected', 'unresolved', 'rejected']);
  for (const row of calls.filter(r => r.status === 'rejected')) assert.match(row.reasons[0], /delimiter/);
  assert.equal(calls[3].normalized.cell, 'A|B|C');
  const combined = validateSource(source('calls', csv), { ...composite, mapping: { ...composite.mapping, id: 'combined' } });
  assert.equal(combined[0].status, 'rejected');
  assert.equal(combined[4].status, 'unresolved');
  assert.equal(combined[4].normalized.cell, 'A|B|C');
  const inventory = source('inventory', 'network,site,sector,longitude,latitude,azimuth,beam,radius\nA|B,C,D,-100,40,90,120,500\n');
  const config = { ...inventoryConfig, mapping: { ...inventoryConfig.mapping, id: '', network: 'network', site: 'site', sector: 'sector' } };
  assert.equal(validateSource(inventory, config)[0].status, 'rejected');
});

test('duplicate inventory IDs preserve rejected status and reconcile with unresolved rows', () => {
  const input = source('inventory', `cell,longitude,latitude,azimuth,beam,radius
001,invalid,40,90,120,500
001,-100,40,90,120,500
`);
  const rows = validateSource(input, inventoryConfig);
  assert.deepEqual(rows.map(row => row.status), ['rejected', 'unresolved']);
  assert.match(rows[0].reasons.join(' '), /Invalid longitude or latitude/);
  assert.match(rows[0].reasons.join(' '), /Duplicate/);
  assert.match(rows[1].reasons.join(' '), /Duplicate/);
  assert.deepEqual(counts({ ...input, validated: rows }), { input: 2, matched: 0, unmatched: 0, rejected: 1, unresolved: 1 });
  assert.throws(() => inventoryParameters(rows, inventoryConfig), /every inventory exception/);
});

test('submission accounting uses acknowledged job stages and preserves known retry counts', () => {
  assert.equal(submittedRowsAfterFailure({ stage: 'Result retrieval', status: 'esriJobSucceeded' }, 3, null), 3);
  assert.equal(submittedRowsAfterFailure({ stage: 'Processing', jobId: 'job-1' }, 3, null), 3);
  assert.equal(submittedRowsAfterFailure({ stage: 'Job status check', jobId: 'job-1' }, 3, null), 3);
  assert.equal(submittedRowsAfterFailure({ stage: 'Processing' }, 3, null), null);
  assert.equal(submittedRowsAfterFailure({ stage: 'Submission' }, 3, null), null);
  assert.equal(submittedRowsAfterFailure(undefined, 3, null), null);
  assert.equal(submittedRowsAfterFailure(undefined, 3, 3), 3);
});

test('per-source dependencies, stale snapshots and reconciliation remain independent', () => {
  const workspace = createWorkspace();
  const a = workspace.add('calls', 'A', 'a.csv', parseSourceCsv(callCsv));
  const b = workspace.add('calls', 'B', 'b.csv', parseSourceCsv(callCsv));
  const i = workspace.add('inventory', 'I', 'i.csv', parseSourceCsv(inventoryCsv));
  const j = workspace.add('inventory', 'J', 'j.csv', parseSourceCsv(inventoryCsv));
  workspace.validate(a.id, callConfig); workspace.validate(b.id, callConfig);
  workspace.validate(i.id, inventoryConfig); workspace.validate(j.id, inventoryConfig);
  workspace.associate(a.id, i.id); workspace.associate(b.id, j.id);
  const towerI = workspace.beginRun(i.id), towerJ = workspace.beginRun(j.id);
  assert.equal(workspace.applyInventory(towerI, { sites: { features: [] } }), true);
  assert.equal(workspace.applyInventory(towerJ, { sites: { features: [] } }), true);
  const jobA = workspace.beginRun(a.id), jobB = workspace.beginRun(b.id);
  assert.equal(workspace.applyCall(jobA, { calls: { features: [{}] } }, 2), true);
  assert.equal(workspace.applyCall(jobB, { calls: { features: [{}] } }, 2), true);
  assert.deepEqual(counts(a), { input: 4, matched: 0, unmatched: 0, rejected: 2, unresolved: 2 });
  assert.equal(a.attempt.submitted, 2);
  workspace.change(i.id);
  assert.equal(a.results, null);
  assert.ok(b.results);
  assert.equal(workspace.current(jobA), false);
  assert.equal(workspace.current(jobB), true);
  assert.equal(workspace.applyCall(jobA, {}, 2), false);
  workspace.remove(j.id);
  assert.equal(b.inventoryId, '');
  assert.equal(b.results, null);
  assert.ok(workspace.get(a.id));
  const old = workspace.snapshot(a.id);
  workspace.clear();
  assert.equal(workspace.current(old), false);
});

test('request contains only selected valid normalized rows and no fabricated source ID', () => {
  const rows = validateSource(source('calls', callCsv), callConfig).filter(r => r.status !== 'rejected');
  const params = makeCallParameters(rows.map(r => r.normalized), { sites: {}, sector: {} }, {});
  assert.equal(params.in_table.features.length, 2);
  assert.equal(params.in_table.features[0].attributes.SyntheticID, '001');
  assert.equal(params.in_table.features[1].attributes.OBJECTID, 2);
  assert.equal('sourceId' in params.in_table.features[0].attributes, false);
});
