import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceSectorId } from '../modules/source-identifiers.js';
import { parseInputDateTime } from '../modules/display-time.js';
import { makeCallParameters } from '../modules/gp-workflow.js';

test('shared sector ID builder rejects separator collisions but preserves combined IDs and leading zeroes', () => {
  for (const parts of [['A|B', 'C', 'D'], ['A', 'B|C', 'D'], ['A', 'B', 'C|D']]) {
    assert.throws(() => sourceSectorId('', ...parts), /delimiter/);
  }
  assert.equal(sourceSectorId('', 'A', '001', '02'), 'A|001|02');
  assert.equal(sourceSectorId('001|02', 'unused|network', 'x', 'y'), '001|02');
  assert.equal(sourceSectorId('', 'A', '001', ''), '');
});

test('shared timestamp parser needs a zone for wall times and does not guess ambiguous DST times', () => {
  const zone = 'America/New_York';
  assert.equal(parseInputDateTime('2025-01-02 12:00:00', zone), Date.parse('2025-01-02T17:00:00Z'));
  assert.equal(parseInputDateTime('2025-01-02 12:00:00', 'UTC'), Date.parse('2025-01-02T12:00:00Z'));
  assert.ok(Number.isNaN(parseInputDateTime('2025-11-02 01:30:00', zone)));
  assert.ok(Number.isNaN(parseInputDateTime('2025-03-09 02:30:00', zone)));
  assert.equal(parseInputDateTime('2025-11-02T01:30:00-05:00', zone), Date.parse('2025-11-02T06:30:00Z'));
});

test('call job input preserves duplicate records but uses distinct object IDs and only mapped attributes', () => {
  const row = { cell: '001', sub: '555-0101', dest: '555-0102', ts: Date.UTC(2025, 0, 2, 12), sourceId: 'fictional-local-only' };
  const outputs = { sites: { features: [] }, sector: { features: [] } };
  const params = makeCallParameters([row, { ...row }], outputs);
  assert.deepEqual(params.in_table.features.map(({ attributes }) => attributes), [1, 2].map(OBJECTID => ({
    OBJECTID, SyntheticID: '001', Subscriber: row.sub, EventTime: row.ts, Destination: row.dest
  })));
  assert.equal(params.in_site_features, outputs.sites);
  assert.equal(params.in_sector_features, outputs.sector);
});
