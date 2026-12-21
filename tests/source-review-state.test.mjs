import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceReviewState } from '../modules/source-review-state.js';

const source = (key, revision, events, extra = {}) => ({
  key, revision, label:`Source ${key}`, sourceRef:`file:${key}`, events, ...extra
});
const identity = (sourceKey, revision, eventKey) => ({sourceKey, revision, eventKey});
const event = (key, time, extra = {}) => ({key, time, rowRef:'row:2', ...extra});

test('equal instants and event keys remain source-scoped with preserved references and status', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('e', 100, {status:'matched'})]));
  state.addSource(source('B', '1', [event('e', 100, {status:'unmatched'})]));
  state.setWindow(100, 100);
  const view = state.snapshot();
  assert.deepEqual(view.events.map(item => [item.sourceKey, item.sourceRef, item.event.key, item.event.rowRef, item.event.status]), [
    ['A', 'file:A', 'e', 'row:2', 'matched'], ['B', 'file:B', 'e', 'row:2', 'unmatched']
  ]);
  assert.equal(state.selectEvent(identity('B', '1', 'e')).applied, true);
  assert.deepEqual(state.snapshot().selection, identity('B', '1', 'e'));
});

test('inclusive window preserves tied endpoints and never clamps on source changes', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', 'r', [event('before', 9), event('start', 10), event('end', 20), event('after', 21)]));
  state.addSource(source('B', 'r', [event('tie', 10)]));
  state.setWindow(10, 20);
  assert.deepEqual(state.snapshot().events.map(item => item.event.key), ['start', 'end', 'tie']);
  state.setIncluded('A', 'r', false);
  assert.deepEqual(state.snapshot().window, {start:10, end:20});
  assert.deepEqual(state.snapshot().events.map(item => item.event.key), ['tie']);
  state.setIncluded('B', 'r', false);
  assert.deepEqual(state.snapshot().events, []);
  assert.deepEqual(state.snapshot().window, {start:10, end:20});
});

test('map visibility is independent of review inclusion, selection and time-unknown events', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('matched', 10, {status:'matched'}), event('unknown', null)]));
  state.setWindow(0, 20);
  state.selectEvent(identity('A', '1', 'matched'));
  state.setMapVisible('A', '1', false);
  let view = state.snapshot();
  assert.equal(view.events.length, 1);
  assert.equal(view.unknownTimeEvents.length, 1);
  assert.equal(view.mapCandidates.length, 0);
  assert.deepEqual(view.selection, identity('A', '1', 'matched'));
  assert.deepEqual(state.setIncluded('A', '1', false), {applied:true, clearedSelection:'source-excluded'});
  state.setIncluded('A', '1', true);
  view = state.snapshot();
  assert.equal(view.sources[0].mapVisible, false);
  assert.equal(view.events.length, 1);
});

test('unknown times and statuses remain unknown and selectable without inventing map eligibility', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [{key:'unknown'}, event('unmatched', 50, {status:'unmatched'})]));
  state.setWindow(0, 100);
  const view = state.snapshot();
  assert.deepEqual(view.unknownTimeEvents[0].event, {key:'unknown', rowRef:null, time:null, status:null});
  assert.equal(view.sources[0].status, null);
  assert.equal(view.events[0].event.status, 'unmatched');
  assert.equal(view.mapCandidates.some(item => item.event.key === 'unknown'), false);
  assert.equal(state.selectEvent(identity('A', '1', 'unknown')).applied, true);
  state.setWindow(200, 300);
  assert.deepEqual(state.snapshot().selection, identity('A', '1', 'unknown'));
});

test('selection clears when its event leaves the range or disappears, not when another source changes', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('a', 5)]));
  state.addSource(source('B', '1', [event('b', 5)]));
  state.selectEvent(identity('A', '1', 'a'));
  assert.deepEqual(state.removeSource('B', '1'), {applied:true, clearedSelection:null});
  assert.deepEqual(state.setWindow(6, 9), {applied:true, clearedSelection:'outside-window'});
  assert.equal(state.selectEvent(identity('A', '1', 'a')).applied, false);
  state.setWindow(0, 10);
  state.selectEvent(identity('A', '1', 'a'));
  assert.deepEqual(state.updateSource(source('A', '1', [])), {applied:true, clearedSelection:'event-unavailable'});
});

test('same-revision updates retain selection only while the event remains eligible', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('a', 5, {status:'pending'})]));
  state.setWindow(0, 10);
  state.selectEvent(identity('A', '1', 'a'));
  assert.deepEqual(state.updateSource(source('A', '1', [event('a', 5, {status:'unmatched'})])),
    {applied:true, clearedSelection:null});
  assert.equal(state.snapshot().events[0].event.status, 'unmatched');
  assert.deepEqual(state.updateSource(source('A', '1', [event('a', 11)])),
    {applied:true, clearedSelection:'outside-window'});
  state.setWindow(0, 20);
  state.selectEvent(identity('A', '1', 'a'));
  assert.deepEqual(state.removeSource('A', '1'), {applied:true, clearedSelection:'source-removed'});
});

test('replacement and removal reject stale revisions, including after re-addition', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', 'one', [event('e', 10)]));
  state.selectEvent(identity('A', 'one', 'e'));
  assert.deepEqual(state.replaceSource('one', source('A', 'two', [event('e', 11)])),
    {applied:true, clearedSelection:'source-replaced'});
  assert.equal(state.updateSource(source('A', 'one', [event('stale', 10)])).applied, false);
  assert.equal(state.setIncluded('A', 'one', false).applied, false);
  assert.equal(state.setMapVisible('A', 'one', false).applied, false);
  assert.equal(state.removeSource('A', 'one').applied, false);
  assert.equal(state.replaceSource('one', source('A', 'three', [])).applied, false);
  assert.equal(state.selectEvent(identity('A', 'one', 'e')).applied, false);
  assert.deepEqual(state.snapshot().events.map(item => item.event.time), [11]);
  state.removeSource('A', 'two');
  assert.throws(() => state.addSource(source('A', 'one', [])), /already used/);
  state.addSource(source('A', 'three', [event('fresh', 12)]));
  assert.equal(state.updateSource(source('A', 'two', [])).applied, false);
  assert.equal(state.snapshot().events[0].event.key, 'fresh');
});

test('full range uses only included known times, including a single instant', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('unknown', null), event('single', 50)]));
  state.addSource(source('B', '1', [event('other', 100)]));
  state.setIncluded('B', '1', false);
  assert.deepEqual(state.timelineTimes(), [50]);
  assert.equal(state.fullRange().applied, true);
  assert.deepEqual(state.snapshot().window, {start:50, end:50});
  state.setIncluded('A', '1', false);
  assert.equal(state.fullRange().applied, false);
  assert.deepEqual(state.snapshot().window, {start:50, end:50});
});

test('invalid input cannot partially change state and only normalized finite numbers are accepted', () => {
  const state = createSourceReviewState();
  state.addSource(source('A', '1', [event('a', 0)]));
  state.setWindow(0, 1);
  for (const [start, end] of [[2, 1], [NaN, 1], [0, Infinity], ['0', 1]]) {
    assert.throws(() => state.setWindow(start, end), RangeError);
  }
  assert.deepEqual(state.snapshot().window, {start:0, end:1});
  assert.throws(() => state.updateSource(source('A', '1', [event('x', '2026-01-01')])), TypeError);
  assert.throws(() => state.updateSource(source('A', '1', [event('x', 1), event('x', 2)])), /duplicate/);
  assert.throws(() => state.replaceSource('1', source('A', '2', [event('bad', NaN)])), TypeError);
  assert.equal(state.snapshot().events[0].event.key, 'a');
  assert.equal(state.replaceSource('1', source('A', '2', [event('good', 1)])).applied, true);
});

test('snapshots and input copies cannot mutate the review state', () => {
  const state = createSourceReviewState();
  const input = source('A', '1', [event('e', 10)]);
  state.addSource(input);
  input.events[0].time = 999;
  const view = state.snapshot();
  assert.equal(view.events[0].event.time, 10);
  assert.throws(() => { view.events[0].event.time = 999; }, TypeError);
  assert.throws(() => { view.sources[0].included = false; }, TypeError);
  assert.throws(() => view.events.push('unexpected'), TypeError);
  assert.equal(state.snapshot().events.length, 1);
});
