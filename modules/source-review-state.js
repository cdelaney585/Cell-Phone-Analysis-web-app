/**
 * In-memory review state; this is an adapter boundary, not an ingestion API.
 *
 * Source: {key: string, revision: string, label: string, sourceRef?: string|null,
 *          status?: string|null, events: Event[]}
 * Event:  {key: string, rowRef?: string|null, time?: number|null,
 *          status?: string|null}
 * Identity: {sourceKey: string, revision: string, eventKey: string}
 *
 * Keys, revisions and references are opaque, source-scoped strings. Revisions
 * must not be reused for a source key during this state instance's lifetime,
 * even after removal. `time` is a finite normalized epoch-millisecond number;
 * null/omitted means unknown. Status is an upstream-provided string or null
 * (unknown); it is never inferred. Input records and result features stay in
 * the caller's custody and must be resolved using the returned references.
 * An event key must keep the same meaning for its source revision.
 *
 * All source-scoped mutations take the expected revision. A stale mutation
 * returns {applied:false, clearedSelection:null} without changing anything.
 * Applied mutations return {applied:true, clearedSelection:reason|null}.
 * `addSource(source)` adds an included, map-visible source. `replaceSource(
 * expectedRevision, source)` requires a never-used revision and preserves the
 * source's controls. `updateSource(source)` replaces the complete snapshot for
 * its current revision; callers must order same-revision updates themselves.
 * `removeSource`, `setIncluded` and `setMapVisible` take key and revision;
 * the latter two also take a boolean. `setWindow(start,end)` sets inclusive
 * epoch-millisecond bounds; `fullRange()` uses included known times, or
 * returns not-applied without changing the window. `selectEvent(identity)`
 * selects an included, in-window or unknown-time event; `clearSelection()`
 * clears it. `timelineTimes()` returns sorted distinct known instants from
 * included sources, independent of the window. Invalid inputs throw without
 * mutating state.
 *
 * `snapshot()` returns frozen copies: sources, window (null means all known
 * times), events in that window, unknownTimeEvents, mapCandidates and selection.
 * Each event entry contains sourceKey, revision, sourceRef and event.
 * mapCandidates are merely in-window events with map visibility enabled, not
 * claims that geometry or an event-to-feature association exists.
 */
export function createSourceReviewState() {
  const sources = new Map(), usedRevisions = new Map();
  let window = null, selection = null;
  const result = (applied, clearedSelection = null) => ({applied, clearedSelection});
  const required = (value, name) => {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
    return value;
  };
  const optional = (value, name) => {
    if (value == null) return null;
    return required(value, name);
  };
  const boolean = (value, name) => {
    if (typeof value !== 'boolean') throw new TypeError(`${name} must be a boolean`);
    return value;
  };
  const sourceData = input => {
    if (!input || typeof input !== 'object') throw new TypeError('source is required');
    const key = required(input.key, 'source key'), revision = required(input.revision, 'revision');
    const label = required(input.label, 'label'), sourceRef = optional(input.sourceRef, 'source reference');
    const status = optional(input.status, 'source status');
    if (!Array.isArray(input.events)) throw new TypeError('events must be an array');
    const eventKeys = new Set();
    const events = input.events.map(event => {
      if (!event || typeof event !== 'object') throw new TypeError('event is required');
      const eventKey = required(event.key, 'event key');
      if (eventKeys.has(eventKey)) throw new Error('duplicate event key within source revision');
      eventKeys.add(eventKey);
      const time = event.time == null ? null : event.time;
      if (time !== null && (typeof time !== 'number' || !Number.isFinite(time))) {
        throw new TypeError('time must be a finite epoch-millisecond number or null');
      }
      return Object.freeze({key:eventKey, rowRef:optional(event.rowRef, 'row reference'),
        time, status:optional(event.status, 'event status')});
    });
    return {key, revision, label, sourceRef, status, events};
  };
  const rememberRevision = (key, revision) => {
    const used = usedRevisions.get(key) ?? new Set();
    if (used.has(revision)) throw new Error('source revision was already used');
    used.add(revision);
    usedRevisions.set(key, used);
  };
  const current = (key, revision) => {
    const source = sources.get(key);
    return source?.revision === revision ? source : null;
  };
  const inWindow = time => time !== null && (!window || (time >= window.start && time <= window.end));
  const clearSelection = reason => {
    if (!selection) return null;
    selection = null;
    return reason;
  };
  const reconcileSelection = () => {
    if (!selection) return null;
    const source = current(selection.sourceKey, selection.revision);
    if (!source || !source.included) return clearSelection('source-excluded');
    const event = source.events.find(item => item.key === selection.eventKey);
    if (!event) return clearSelection('event-unavailable');
    if (event.time !== null && !inWindow(event.time)) return clearSelection('outside-window');
    return null;
  };
  const checkedRange = (start, end) => {
    if (typeof start !== 'number' || !Number.isFinite(start) ||
        typeof end !== 'number' || !Number.isFinite(end) || start > end) {
      throw new RangeError('window bounds must be finite epoch-millisecond numbers in order');
    }
    return {start, end};
  };
  const replaceEvents = input => {
    const source = current(input?.key, input?.revision);
    if (!source) return result(false);
    const data = sourceData(input);
    sources.set(data.key, {...data, included:source.included, mapVisible:source.mapVisible});
    return result(true, reconcileSelection());
  };

  return {
    addSource(input) {
      const data = sourceData(input);
      if (sources.has(data.key)) throw new Error('source already exists; replace it explicitly');
      rememberRevision(data.key, data.revision);
      sources.set(data.key, {...data, included:true, mapVisible:true});
      return result(true);
    },
    replaceSource(expectedRevision, input) {
      const source = current(input?.key, expectedRevision);
      if (!source) return result(false);
      const data = sourceData(input);
      rememberRevision(data.key, data.revision);
      sources.set(data.key, {...data, included:source.included, mapVisible:source.mapVisible});
      const cleared = selection?.sourceKey === data.key ? clearSelection('source-replaced') : null;
      return result(true, cleared);
    },
    updateSource: replaceEvents,
    removeSource(key, revision) {
      if (!current(key, revision)) return result(false);
      sources.delete(key);
      const cleared = selection?.sourceKey === key ? clearSelection('source-removed') : null;
      return result(true, cleared);
    },
    setIncluded(key, revision, included) {
      const source = current(key, revision);
      if (!source) return result(false);
      source.included = boolean(included, 'included');
      return result(true, reconcileSelection());
    },
    setMapVisible(key, revision, visible) {
      const source = current(key, revision);
      if (!source) return result(false);
      source.mapVisible = boolean(visible, 'map visibility');
      return result(true);
    },
    setWindow(start, end) {
      window = checkedRange(start, end);
      return result(true, reconcileSelection());
    },
    fullRange() {
      let start = Infinity, end = -Infinity;
      for (const source of sources.values()) if (source.included) {
        for (const event of source.events) if (event.time !== null) {
          start = Math.min(start, event.time);
          end = Math.max(end, event.time);
        }
      }
      if (start === Infinity) return result(false);
      window = {start, end};
      return result(true, reconcileSelection());
    },
    timelineTimes() {
      return [...new Set([...sources.values()].filter(source => source.included)
        .flatMap(source => source.events.filter(event => event.time !== null).map(event => event.time)))].sort((a, b) => a - b);
    },
    selectEvent(identity) {
      const source = current(identity?.sourceKey, identity?.revision);
      const event = source?.events.find(item => item.key === identity?.eventKey);
      if (!source?.included || !event || (event.time !== null && !inWindow(event.time))) return result(false);
      selection = {sourceKey:source.key, revision:source.revision, eventKey:event.key};
      return result(true);
    },
    clearSelection() {
      return result(true, clearSelection('cleared'));
    },
    snapshot() {
      const roster = [], events = [], unknownTimeEvents = [], mapCandidates = [];
      for (const source of sources.values()) {
        roster.push(Object.freeze({key:source.key, revision:source.revision, label:source.label,
          sourceRef:source.sourceRef, status:source.status, included:source.included, mapVisible:source.mapVisible}));
        if (!source.included) continue;
        for (const event of source.events) {
          const item = Object.freeze({sourceKey:source.key, revision:source.revision, sourceRef:source.sourceRef, event});
          if (event.time === null) unknownTimeEvents.push(item);
          else if (inWindow(event.time)) {
            events.push(item);
            if (source.mapVisible) mapCandidates.push(item);
          }
        }
      }
      return Object.freeze({sources:Object.freeze(roster), window:window ? Object.freeze({...window}) : null,
        events:Object.freeze(events), unknownTimeEvents:Object.freeze(unknownTimeEvents),
        mapCandidates:Object.freeze(mapCandidates), selection:selection ? Object.freeze({...selection}) : null});
    }
  };
}
