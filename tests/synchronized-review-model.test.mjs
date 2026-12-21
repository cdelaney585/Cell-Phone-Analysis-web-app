import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspace, parseSourceCsv, counts } from '../modules/multi-input-model.js';
import { createSynchronizedReview } from '../modules/synchronized-review-model.js';

function fixture() {
  const model = createWorkspace();
  const workspace = {
    snapshot:() => model.list().map(s => ({id:s.id, version:s.version, kind:s.kind, label:s.label,
      validated:!!s.validated, counts:counts(s), visible:s.visible !== false, hasResults:!!s.results})),
    describe:(id, version) => {
      const s = model.get(id);
      return s?.validated && s.version === version ? structuredClone({
        id:s.id, version:s.version, label:s.label, fileName:s.fileName, headers:s.headers, config:s.config
      }) : null;
    },
    readRows:(id, version) => {
      const s = model.get(id);
      return s?.validated && s.version === version ? structuredClone(s.validated) : null;
    },
    setSourceVisibility:(id, version, visible) => {
      const s = model.get(id);
      if (!s || s.version !== version) return false;
      s.visible = visible; return true;
    }
  };
  const add = (name, csv, zone) => {
    const s = model.add('calls', name, name + '.csv', parseSourceCsv(csv));
    model.validate(s.id, {mapping:{id:'cell', time:'time', sub:'sub'}, zone, dateOrder:''});
    return s;
  };
  return {model, workspace, review:createSynchronizedReview(workspace), add};
}

test('real normalized source rows stay independent across zones and rejected ambiguous times', () => {
  const {review, add} = fixture();
  const a = add('A', 'cell,time,sub\n001,2025-01-02T12:00:00Z,555\n', 'UTC');
  const b = add('B', 'cell,time,sub\n001,2025-01-02 07:00:00,555\n001,2025-11-02 01:30:00,555\n', 'America/New_York');
  review.sync();
  const instant = Date.parse('2025-01-02T12:00:00Z');
  review.setWindow(instant, instant);
  let view = review.snapshot();
  assert.deepEqual(view.events.map(item => [item.sourceKey, item.event.key, item.event.rowRef, item.event.time]), [
    [a.id, '1', 'Record 1 (line 2)', instant], [b.id, '1', 'Record 1 (line 2)', instant]
  ]);
  assert.equal(view.unknownTimeEvents.length, 1);
  assert.equal(view.unknownTimeEvents[0].event.status, 'rejected');
  assert.equal(view.unknownTimeEvents[0].event.time, null);
  const chosen = {sourceKey:b.id, revision:String(b.version), eventKey:'1'};
  review.selectEvent(chosen);
  assert.equal(review.resolve(chosen).description.fileName, 'B.csv');
  assert.equal(review.resolve(chosen).row.values[2], '555');
  review.setMapVisible(b.id, String(b.version), false);
  review.sync(); view = review.snapshot();
  assert.equal(view.events.length, 2);
  assert.deepEqual(view.mapCandidates.map(item => item.sourceKey), [a.id]);
  assert.deepEqual(view.selection, chosen);
  assert.deepEqual(review.timelineTimes(), [instant]);
  review.setIncluded(a.id, String(a.version), false);
  assert.equal(review.snapshot().events[0].sourceKey, b.id);
});

test('timestamp validity is independent of rejection and excludes adjusted, malformed and unavailable times', () => {
  const {review, add} = fixture();
  const csv = [
    'cell,time,sub',
    '001,2025-01-02T12:00:00Z,',
    ',2025-01-02T12:00:00Z,555',
    '001,2025-11-02 01:30:00,555',
    '001,2025-03-09 02:30:00,555',
    '001,not-a-timestamp,555',
    '001,,555',
    '001,2025-01-02T12:00:00Z'
  ].join('\n');
  const source = add('A', csv, 'America/New_York');
  assert.ok(source.validated.every(row => row.status === 'rejected'));
  assert.deepEqual(source.validated.map(row => row.timestamp.status),
    ['valid', 'valid', 'repeated', 'skipped', 'invalid', 'unavailable', 'unavailable']);
  assert.ok(Number.isFinite(source.validated[2].normalized.ts));
  assert.ok(Number.isFinite(source.validated[3].normalized.ts));
  review.sync();
  const instant = Date.parse('2025-01-02T12:00:00Z');
  review.setWindow(instant, instant);
  const view = review.snapshot();
  assert.deepEqual(view.events.map(item => [item.event.key, item.event.status, item.event.time]),
    [['1', 'rejected', instant], ['2', 'rejected', instant]]);
  assert.deepEqual(view.unknownTimeEvents.map(item => item.event.key), ['3', '4', '5', '6', '7']);
  assert.equal(review.selectEvent({sourceKey:source.id, revision:String(source.version), eventKey:'1'}).applied, true);
  assert.equal(review.resolve(review.snapshot().selection).row.status, 'rejected');
});

test('source changes, stale references, unavailable rows and clear do not affect other sources', () => {
  const {model, review, add} = fixture();
  const csv = 'cell,time,sub\n001,2025-01-02T12:00:00Z,555\n';
  const a = add('A', csv, 'UTC'), b = add('B', csv, 'UTC');
  review.sync();
  const old = {sourceKey:a.id, revision:String(a.version), eventKey:'1'};
  review.selectEvent(old);
  review.setMapVisible(a.id, old.revision, false);
  model.change(a.id);
  review.sync();
  assert.equal(review.resolve(old), null);
  assert.equal(review.snapshot().selection, null);
  assert.equal(review.snapshot().sources.find(source => source.key === a.id).mapVisible, false);
  assert.equal(review.snapshot().sources.find(source => source.key === a.id).status, 'not validated');
  assert.equal(review.snapshot().events[0].sourceKey, b.id);
  assert.equal(review.setMapVisible(a.id, old.revision, true), false);
  model.clear(); review.reset(); review.sync();
  assert.deepEqual(review.snapshot().sources, []);
  assert.equal(review.snapshot().window, null);
});

test('missing timestamp-validity metadata does not make a finite normalized value authoritative', () => {
  const {workspace, review, add} = fixture();
  add('A', 'cell,time,sub\n001,2025-01-02T12:00:00Z,555\n', 'UTC');
  const readRows = workspace.readRows;
  workspace.readRows = (...args) => readRows(...args)?.map(({timestamp, ...row}) => row);
  review.sync();
  assert.equal(review.snapshot().events.length, 0);
  assert.equal(review.snapshot().unknownTimeEvents.length, 1);
});

test('temporarily unavailable validated rows are not presented as an empty result or fabricated lineage', () => {
  const {model, add} = fixture();
  const a = add('A', 'cell,time,sub\n001,2025-01-02T12:00:00Z,555\n', 'UTC');
  let rowsAvailable = true;
  const workspace = {
    snapshot:() => [{id:a.id, version:a.version, kind:'calls', label:a.label, validated:true,
      visible:true, counts:counts(a), hasResults:true}],
    describe:(id, version) => id === a.id && version === a.version ? {fileName:a.fileName} : null,
    readRows:() => rowsAvailable ? structuredClone(model.get(a.id).validated) : null,
    setSourceVisibility:() => true
  };
  const review = createSynchronizedReview(workspace);
  review.sync();
  review.selectEvent({sourceKey:a.id, revision:String(a.version), eventKey:'1'});
  rowsAvailable = false; review.sync();
  assert.equal(review.snapshot().sources[0].status, 'unavailable');
  assert.equal(review.snapshot().selection, null);
  assert.deepEqual(review.snapshot().events, []);
});
