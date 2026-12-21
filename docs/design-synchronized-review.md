# Design proposal: synchronized multi-source review

**Status:** Design proposal with partial implementation. This proposal
incorporates the P1-4 multi-input and P1-5 review outcomes without requiring a
companion roadmap change. P1-3's event-centric window and P0-1's interpretation
safeguards remain applicable.

**Implementation update:** Multi-input support now exists. Source-row review,
inclusion and a shared inclusive window are implemented; synchronized 2D/3D,
record-to-feature selection, multi-source charts and reporting are not.
The current service does not establish output-to-row lineage or a common 3D
time basis. The implementation hides multi-input map layers while review is
open and identifies the remaining map, timeline and charts as separate legacy
or reference views. The remainder of this document describes the broader design
and acceptance goals, not features already delivered.

## Outcome and boundaries

An analyst can select separately identified, authorized record sets and inspect
their events in a common time window using records, a 2D map and, where results
exist, a 3D time view. This is side-by-side review, not an association or
matching algorithm. A source label or subscriber identifier is not a verified
device or person. A sector match does not establish a device location; sharing a
sector does not establish co-location, identity, communication or a route.
Missing records do not establish absence of activity.

The prerequisite multi-input workspace must preserve each source independently,
including its source/row lineage, source-specific time interpretation, inventory
association and processing status. Its ingestion architecture, service changes,
storage and lifecycle design are outside this proposal. No automatic upload,
persistence, collaboration or new location inference is introduced. Existing
context layers remain context, not independent corroboration. User annotations
remain distinguishable from record facts; durable annotations are separate work.

## Current starting point

`modules/cdr-workspace.js` holds one current call input and result set. It builds
time-indexed rows, redraws the 2D layers and paginated records, and constructs
the 3D scene. Validating another call input replaces current call results.
`modules/scene-timeline.js` uses event-time indices; playback skips empty
intervals. `modules/cdr-timeline-map-sync.js` forwards slider changes and
filters tower outlines based on current call graphics. The Records table shows
time, sector, subscriber, destination and match state but is not a source-row
navigation surface. Current map symbols and legends primarily encode
destination, while 3D height represents elapsed analytical time.

Existing single-source matching and popup helpers use combinations such as
sector, subscriber, time and object ID. Those are not source-qualified lineage
keys, and different result layers can assign different object IDs. They cannot
be promoted to cross-source identity or used to guess an ambiguous source row.

## Proposed review contract

The multi-input prerequisite exposes the following **conceptual** read-only
capabilities to a review adapter; names and implementation are not prescribed:

| Input | Required meaning |
| --- | --- |
| Source | Opaque workspace-scoped key, user-facing label, source reference, current revision and processing/availability state. A label is not an identity claim. |
| Event | Stable key within its source and source revision; source-row reference and original values when accessible; subscriber value as supplied; normalized instant when known; source time representation and known interpretation/adjustments. |
| Status | Authoritative match, unmatched, rejected, pending or unresolved state where available, with reason only when known; source-level result availability and reconciliation counts. Do not infer a cause of failure. |
| Results | Optional 2D/3D features with an authoritative association to a source-scoped event, their geometry type and available model/inventory assumptions and provenance. |

Use `(sourceKey, sourceRevision, eventKey)` for event selection and
`(sourceKey, sourceRevision, sourceRowRef)` for row navigation. A row reference
may be unavailable; in that case say so and do not fabricate one. Keys must
remain stable while their source revision is unchanged. Object IDs are only
usable inside the result set that defines them. If a feature cannot be linked
unambiguously to an event, show it only as appropriately labeled aggregate
context, not as a selectable event claiming a source row. Never join or dedupe
sources on subscriber, timestamp, sector, color or row number.

The review state consists of source inclusion, per-source map visibility, an
absolute time range, display time zone, selected event key, and active view.
Views derive their contents from the same immutable snapshot; changing a
presentation control never mutates source records or another source. On an
explicit source replacement or removal, invalidate selections for that source
revision, announce the change and retain other sources and the time window.
Ignore stale asynchronous results from an earlier revision. Persistence and
restoration of this state are not part of this proposal.

## Analyst experience and synchronization

1. The source roster lists each supplied label, a disambiguating source
   reference, processing state and counts. A checkbox independently includes
   each source in review; a separate **Show on map** control affects only that
   source's map/scene graphics. Layer-type visibility remains an additional
   map-only control. Sources not selected for review cannot appear as selected
   results even if their map visibility preference is on.
2. The analyst sets a single incident window, sees the selected sources' events
   together in Records, and can navigate the timeline or playback. Selection
   filters Records and charts as well as both maps; map-only visibility does
   not change records, charts or their counts. Counts label their scope:
   selected sources and window versus each source's full input totals. Use
   upstream non-overlapping status definitions; show unavailable totals as
   unknown rather than inventing reconciliation.
3. Each record row includes the source label, row reference, supplied subscriber,
   time, sector and textual status. Activate **View source row** to show original
   row values, available lineage, match status and known uncertainty separately
   from normalized values and analyst annotations. The action works for matched,
   unmatched, rejected and pending rows whenever the prerequisite exposes them.
   Never display a guessed failure reason.
4. Selecting a record highlights the same event in the active map or scene if
   an authoritative linked feature is both available and visible. Selecting a
   linked map/scene feature opens the same record details; overlapping features
   offer a labeled list rather than selecting one arbitrarily. If a feature is
   missing or hidden, keep the record selected and explain why; offer an
   explicit show-on-map action when visibility is the reason. Do not change
   filters or invent geometry to fulfill selection.
5. Switching 2D/3D pauses playback, retains the shared window, inclusion,
   visibility and selected event, and preserves the 2D map position. Explain
   when a selected event or source has no usable 3D output. If no 3D output is
   available, retain 2D review and explain why 3D is unavailable. A failed
   scene load returns to 2D without losing review state.

If a filter excludes the selected event, clear the active selection and
announce why; do not silently widen the range or switch sources. An event with
no normalized instant stays accessible in a separately labeled **Time unknown**
exception list for included sources, outside the time-window counts. Rejected
rows and unprocessed sources remain accessible even when they have no map
feature. A status filter, if added, must be explicit, source-scoped and applied
consistently to every event view; it must not alter global source totals.

### Time semantics

Store inclusive `[start, end]` instants at the precision supplied by the
normalization contract; include all events at either boundary and all events
with the same timestamp. A shared display zone formats the window and events;
changing it does not reinterpret normalized inputs. Show source-local original
time and known zone, offset, ambiguity or adjustment in row details. Unknown
interpretation is unknown, not the current browser zone.

Allow explicit start/end entry as well as slider and playback so a valid window
can contain no events, including when there is only one event or no usable
event times. Invalid or reversed bounds are rejected with an accessible message
and leave the last committed range unchanged. Selection changes do not reset or
clamp the window; **Full range** explicitly sets the min/max known instants
across included sources and reports when none are available. Playback uses the
same shared range state and selected sources' distinct known instants, groups
ties, and clearly says it skips empty intervals. Pause on manual changes, source
changes and view switches. Range counts exclude time-unknown events and identify
that exclusion.

3D time heights must share an explicitly known common origin and scale before
sources are displayed together on one time axis. Independently generated Z
values with unknown or incompatible origin/scale must not be overlaid as though
comparable: mark those outputs unavailable in the shared scene while retaining
their records and 2D results. Display the origin/scale where known and retain
the persistent warning that height is analytical time, not elevation. Do not
reconstruct cross-source lines; only show existing, explicitly source-scoped
sequence segments whose endpoints are known and in range, with the warning that
event order is not a measured travel route.

## Accessibility, styling and interpretation

Use persistent source labels and source-row references in the roster, record
table and event details. Add a redundant source marker shape or outline pattern
and a short, collision-resistant source label in both map views; color is
supplementary. Do not reuse the existing destination-color legend as though it
identified sources. Provide separate labeled source and destination keys,
stable across filtering, and a textual list of overlapping events when labels
cannot fit. The Records view provides a complete non-map path.

Use semantic controls, table headers, keyboard-operable selection and range
entry, visible focus, meaningful accessible names and restrained live status
announcements. Preserve focus when views update; do not require hover, drag,
color perception or 3D navigation. Check contrast and focus visibility in both
themes, narrow layouts and at zoom. Source labels and subscriber values can be
duplicated; display enough source reference to disambiguate them.

Keep warnings visible through selection, filtering and view switches: serving
sector is not a location; footprint is modeled, not verified coverage; a
provider-estimated point, if present, is distinct from a cell-site point; and
sequence is time order, not a route. Show known versus assumed radius, beamwidth,
time zone and inventory/provenance where supplied; explicitly label unknowns.
An empty result reads, for example, “No records from selected sources in this
time range; this does not establish no activity.” Distinguish it from “source
pending,” “results unavailable” and “unmatched.” No copy should infer a meeting
or relationship from coincident records.

## Integration plan

- `modules/cdr-workspace.js`: introduce the review adapter/state and selectors;
  adapt `makeRows`, `rebuild`, `windowInfo`, `paint`, `review` and `paintScene`
  to source-qualified records, shared filters and selection. Avoid rebuilding
  state from layer graphics. Preserve the existing single-source workflow.
- `modules/scene-timeline.js` and `modules/cdr-timeline-map-sync.js`: bind
  slider, time entry and playback to the shared absolute range, including empty
  windows and source changes. The outline filter must use only eligible
  source-qualified events, without treating it as record filtering.
- `modules/cdr-local-workspace.js` and `modules/cdr-popup-source-details.js`:
  make popups navigate via the authoritative source/event/row reference.
  Replace source-agnostic heuristic enrichment for multi-source review; expose
  ambiguity instead of attaching a possibly wrong row.
- `modules/call-destination-style.js`, `modules/call-sector-labels.js`,
  `modules/layer-legend.js` and `modules/case-popup.css`: separate source
  identity cues from destination styling; preserve textual identification in
  legends, labels and popups. Avoid source-agnostic fallback joins.
- `modules/cdr-charts.js` and `modules/display-time.js`: feed charts the shared
  selected-source/window rows, label matched-only versus all-record
  denominators, and format without reinterpreting inputs.
- `index.html`, `styles.css` and existing panel/rail modules: place the roster,
  exception navigation and accessible controls in the review experience; retain
  usable 2D/3D layout. Review `modules/print-report.js` before enabling
  multi-source printing: output must not silently omit source identity, filter
  scope or limitations. Until supported, explicitly prevent or label that
  export rather than presenting it as a complete multi-source report.

These are planned integration points, not claims that the prerequisite APIs or
tests already exist. The exact module split can change when that contract lands.

## Incremental delivery and acceptance tests

Each slice requires synthetic data and must preserve single-source behavior:

1. **Contract and state:** agree the prerequisite adapter, stable keys,
   status vocabulary and partial-result behavior. Unit-test source/revision
   isolation, duplicate keys and stale updates without implementing ingestion.
2. **Roster and records:** independently include sources, show per-source
   statuses/count scopes and navigate authoritative source rows. Test duplicate
   subscriber values and overlapping row numbers; no record is reassigned.
3. **Shared timeline and charts:** add absolute bounds, empty-window support,
   playback and display-zone formatting. Test equal timestamps, inclusive
   boundaries, one/no timestamp, different input zones, DST ambiguity,
   time-unknown exceptions and independent source filtering.
4. **Map and selection:** synchronize 2D selection and map-only visibility;
   distinguish overlapping events and unavailable/ambiguous associations.
   Test unmatched and pending records, missing row references, hidden layers,
   unavailable match reasons and source replacement while a record is selected.
5. **3D and accessibility:** enable a common time scene only with compatible
   time-height semantics; retain source identity, selection and warnings on
   2D/3D switches and scene failure. Browser-test keyboard and screen-reader
   navigation, contrast, zoom, both themes, narrow layout and no-color use.

End-to-end fictional acceptance: sources A and B have row 2, the same subscriber
value, sector and instant, expressed in different input zones. Both rows remain
separately identifiable and open their own source details. Excluding A leaves B
unchanged; hiding B on the map leaves B in Records and counts. A second B row
has no match and remains inspectable without a point or invented reason.
Selecting an empty window shows the no-record warning, not an absence claim.
Switching views preserves the range and selection; incompatible 3D output is
explicitly unavailable. No shared-sector or overlapping-time display implies a
meeting, identity, communication or route.

These are **proposed tests**, not results. Actual implementation validation
must record unit and browser results, including the deployed service's ability
to preserve event-to-row identity; a missing prerequisite blocks the affected
feature rather than justifying a heuristic association.

## Decisions and open questions

This proposal chooses source inclusion distinct from map-only visibility,
inclusive absolute time bounds, source-scoped selection and non-destructive
view switching. Resolve with analysts and implementers:

- Default included sources, roster ordering and disambiguation when labels or
  source references coincide.
- The exact adapter shape, status definitions, row-reference availability and
  result identity guarantees supplied by the future multi-input work.
- Whether a shared 3D origin/scale can be obtained or safely produced from
  authoritative event times and outputs; otherwise retain the unavailable state.
- Practical marker/outline choices, overlap navigation and performance limits
  for many sources or events, validated with assistive technology and analysts.
- The future export/report contract and any separately approved restoration,
  privacy, retention and authorization requirements.
