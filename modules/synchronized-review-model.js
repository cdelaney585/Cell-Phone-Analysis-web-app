import { createSourceReviewState } from './source-review-state.js';

// Adapts the current multi-input controller; it never associates output features to rows.
export function createSynchronizedReview(workspace) {
  let state = createSourceReviewState();
  let metadata = new Map();
  const revision = source => String(source.version);
  const eventKey = row => String(row.ordinal);
  const rowReference = row => `Record ${row.ordinal} (${row.startLine === row.endLine ?
    `line ${row.startLine}` : `lines ${row.startLine}–${row.endLine}`})`;

  function sync() {
    const sources = workspace.snapshot().filter(source => source.kind === 'calls');
    const next = new Map(), existing = new Map(state.snapshot().sources.map(source => [source.key, source]));
    for (const source of sources) {
      const description = workspace.describe(source.id, source.version);
      const rows = description && workspace.readRows(source.id, source.version);
      const available = !!description && Array.isArray(rows);
      const data = {
        key:source.id, revision:revision(source), label:source.label,
        sourceRef:description?.fileName || null,
        status:available ? 'validated' : source.validated ? 'unavailable' : 'not validated',
        events:available ? rows.map(row => ({
          key:eventKey(row), rowRef:rowReference(row), status:row.status || null,
          time:row.timestamp?.status === 'valid' && Number.isFinite(row.timestamp.instant) ? row.timestamp.instant : null
        })) : []
      };
      next.set(source.id, {source, description, available});
      const old = existing.get(source.id);
      if (!old) state.addSource(data);
      else if (old.revision !== data.revision) state.replaceSource(old.revision, data);
      else state.updateSource(data);
      state.setMapVisible(data.key, data.revision, source.visible !== false);
      existing.delete(source.id);
    }
    for (const old of existing.values()) state.removeSource(old.key, old.revision);
    metadata = next;
    return state.snapshot();
  }
  function resolve(identity) {
    const meta = metadata.get(identity?.sourceKey);
    if (!meta || revision(meta.source) !== identity.revision) return null;
    const description = workspace.describe(meta.source.id, meta.source.version);
    const rows = description && workspace.readRows(meta.source.id, meta.source.version);
    const row = rows?.find(item => eventKey(item) === identity.eventKey);
    return row ? {description, row} : null;
  }
  return {
    sync,
    snapshot:() => state.snapshot(),
    metadata:key => metadata.get(key) ?? null,
    resolve,
    setIncluded:(key, version, included) => state.setIncluded(key, version, included),
    setMapVisible(key, version, visible) {
      const meta = metadata.get(key);
      if (!meta || revision(meta.source) !== version) return false;
      return workspace.setSourceVisibility(key, meta.source.version, visible);
    },
    setWindow:(start, end) => state.setWindow(start, end),
    fullRange:() => state.fullRange(),
    timelineTimes:() => state.timelineTimes(),
    selectEvent:identity => state.selectEvent(identity),
    reset() { state = createSourceReviewState(); metadata = new Map(); }
  };
}
