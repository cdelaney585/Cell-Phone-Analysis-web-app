# Multi-input case workspace: engineering design proposal

**Status: Archived design.** The experimental multi-input workflow was removed
from the app. This document preserves the design for historical reference; it
is not a current feature, roadmap commitment, or verified service contract.

## Context and outcome

The approved P1-4 roadmap direction is to support multiple independently
identified call-record inputs and tower inventories within one case. Each input
needs its own mapping, time interpretation, units, validation and source
reference; each call set needs an explicit, reviewable inventory association.
Analysts must be able to trace records to their inputs, reconcile counts, and
replace or remove an input without silently changing another. The work depends
on the roadmap's analytical-limit, normalization/lineage, reconciliation and
privacy gates (P0-1, P0-2, P0-3 and P0-5). These are context, not links to a
roadmap file that must already exist on the target branch.

Preserve the current single-call-file and single-inventory workflow, including
explicit GP submission and its existing interpretation warnings. A source
label or subscriber identifier identifies neither a verified device nor a
person. A serving sector or modeled footprint is not a measured device
location, and a sequence is not a verified route.

**Not in scope:** synchronized multi-source review, cross-source comparison or
relationship inference, durable restoration, collaboration, new propagation
models, or changes to GP services. A companion synchronized-review design can
consume the source-scoped contracts proposed here; it is neither a prerequisite
for this document nor a required file or merged PR.

## Current implementation and constraints

These are observations of the current application, not promises about deployed
ArcGIS services:

* [`modules/cdr-workspace.js`](../modules/cdr-workspace.js) holds one
  `state.files` entry per kind, one call input/options pair, one `state.sets`
  collection and a global `caseRevision`. Call validation clears prior
  call-derived results; applying tower results clears dependent outputs.
* Both CSV input paths currently limit files to 8,000,000 bytes. Parsing skips
  blank records, trims values and rejects some malformed files as a whole.
  The current `row: i + 2` convention is a parsed-record ordinal, not
  necessarily a physical line number when there are embedded newlines or
  skipped blank lines. Exact raw-record and row-reference preservation requires
  a deliberate parser change and tests.
* [`modules/cdr-tower-import-coverage.js`](../modules/cdr-tower-import-coverage.js)
  validates a single inventory and rejects duplicate normalized cell IDs.
  Current coordinates are read as longitude/latitude and tower geometry uses a
  chosen projected output WKID.
* [`modules/field-mappings.js`](../modules/field-mappings.js) supplies
  profile-based header detection; custom profiles and preferences can be
  stored in browser local storage. Profiles and their current settings alone
  do not preserve a complete input-specific normalization decision.
  [`modules/display-time.js`](../modules/display-time.js) supplies parsing
  behavior; call validation captures the then-current display zone as the input
  zone and reports adjustments. Display zone and input interpretation need
  separate ownership.
* [`modules/gp-workflow.js`](../modules/gp-workflow.js) builds a fresh call
  table with sequential `OBJECTID`s and selected normalized fields, not source
  row IDs. It requires inline, complete FeatureSets and rejects an
  `exceededTransferLimit` result. The existing reconciliation in
  `cdr-workspace.js` pairs call outputs with input rows by cell, subscriber and
  timestamp using buckets; duplicates make this unsuitable as proof of exact
  lineage. Some results, such as sector geometries and lines, may be shared or
  aggregated and must not be presented as one output per input.
* [`modules/pages-tower-job.js`](../modules/pages-tower-job.js) and
  [`modules/pages-derived-jobs.js`](../modules/pages-derived-jobs.js) use the
  global revision to guard result application. The latter runs call matching
  followed by configured line, track and time jobs. [`app.js`](../app.js)
  serializes GP operations with an exclusive lock and supports result
  retrieval retry. Deployed service schemas, identity preservation, cardinality,
  limits, retention and behavior on retries remain unverified.
* [`modules/session-publishing.js`](../modules/session-publishing.js) publishes
  generated FeatureSets, not a restorable case. The current print and popup
  paths also consume singleton state; they must not be assumed source-safe.

The current 8 MB check and globally serialized jobs are implementation
constraints, not endorsed future limits or throughput requirements.

## Proposed source and lineage contract

These are proposed engineering decisions to validate during implementation,
not claims about existing service behavior.

* A workspace contains separate collections of call sources and inventory
  sources. Assign an opaque, workspace-unique source ID when a source is added;
  labels and filenames are editable metadata and never identity. Replacement
  creates a new immutable source version (or new source ID); the exact
  representation is an implementation decision, but prior job snapshots
  must not resolve to the replacement.
* A source row reference is `(source ID, source version, record ordinal)`.
  Specify whether the ordinal counts nonblank CSV records and also retain a
  physical line range where available. Original cell values and a source file
  reference must be accessible under approved custody policy for both matched
  and exception rows. IDs preserve leading zeros and are opaque strings.
  A content digest is optional, subject to privacy, custody and implementation
  review; neither identity nor this design requires one.
* Each source version snapshots its label, authorized source reference,
  input schema, actual selected columns and profile identifier/version or
  complete profile snapshot, validation decisions and warnings. Label
  metadata as supplied, inferred, assumed or unknown. Unknown metadata stays
  unknown; a profile suggestion is not verification of carrier semantics.
* Each call source independently records timestamp columns, explicit offsets,
  input zone, date order and DST ambiguity/nonexistent-time resolution,
  including row-level adjustments and warnings. Store normalized instants
  separately from original values. A later display-zone change must not
  reinterpret normalized input. Ambiguous or invalid timestamps are not
  silently discarded; do not silently select a DST resolution.
* Each inventory independently records its source reference, mappings,
  coordinate system, units, effective dates when known, and source versus
  assumed radius, azimuth and beamwidth. Preserve conversion and manual-value
  provenance per affected row.
* A call source records its selected inventory version(s), association
  rationale and status. Missing, conflicting, overlapping or out-of-range
  dates and duplicate identifiers are visible. The exact cardinality of
  associations and whether an analyst can approve an exception, or must block
  submission, require domain and service-contract decisions. No inventory is
  silently selected merely because identifiers or subscribers coincide.

Use memory-only case state by default. Keep normalized data, source-specific
settings, inventory association, validation, results, jobs, reconciliation
and lineage logically separate even if represented together in code. State
must identify its version and dependencies, not rely on the current active
selection. A durable manifest or workspace restoration is a separate approved
design; no compatibility adapter or hash strategy is assumed in advance.

## Jobs, dependencies and invalidation

Propose serial execution initially, consistent with the existing exclusive GP
lock. An explicit user action submits an immutable snapshot identifying the
call source version, mapping/time settings, chosen inventory version and tower
result version, GP parameters and relevant tool endpoint. Store attempt ID,
state, job ID when available, selected outputs, diagnostics and the snapshot
dependency versions. Do not store credentials in the snapshot.

1. Validate source and inventory independently; surface association
   uncertainty. Run the tower job for the selected inventory version if its
   required current output is unavailable.
2. With explicit approval, submit **one call source and its selected inventory
   result** to call matching. Do not merge sources to exploit shared subscriber
   or sector IDs. Keep all result sets and job status source-scoped.
3. After successful, current call results, run configured sector-line, track
   and time follow-ons from the correct source's results. Track grouping on
   `SUBSCRIBER` is scoped to the source job, not evidence that a subscriber is a
   device or person. A missing or failed follow-on must not erase a successful
   call result or a different source's results.
4. Before applying every result or retrieval retry, compare the immutable
   snapshot with current dependency versions. Discard or quarantine stale
   results, indicate they were not applied, and never attach them to a newer
   source. Source changes need not cancel a server job: cancellation and server
   cleanup depend on the deployment contract.

| Action | Required effect |
| --- | --- |
| Add a call source or inventory | Preserve existing inputs and outputs; no job runs automatically on file selection. |
| Change a call file, mapping, time policy, units or association | Explicitly confirm replacement/removal when appropriate; invalidate that source's call and downstream outputs, not unrelated sources. |
| Change an inventory file, mapping, assumptions, units or output WKID | Invalidate that inventory's tower output and call/derived outputs of its dependents; do not invalidate unrelated inventories or their sources. |
| Remove an inventory | Explicitly show dependents; retain their input rows, mark associations unresolved and invalidate dependent outputs. |
| Remove a call source | Explicitly confirm and remove only its in-memory state and outputs; retain independent sources. |
| GP status unknown or retrieval incomplete | Preserve attempt and diagnostics; retry retrieval where supported without silently resubmitting. A confirmed terminal failure or explicit new run creates a distinguishable attempt. |

If dependency versions change while jobs wait in a queue, revalidate before
submission as well as before result application. On multi-output partial
retrieval, mark each output's status separately; only make claims supported by
complete outputs and the verified identity contract. A failed source never
changes the status of an unrelated source.

## Reconciliation and service identity gate

For each parseable source version, classify **every input record** into exactly
one mutually exclusive current state:

* **matched:** a complete, verified service result establishes this input's
  association under the deployed identity/cardinality contract.
* **unmatched:** a complete, verified result establishes the input was
  submitted and produced no association. The reason is unknown unless
  actually supplied by a trusted validation or service response.
* **rejected:** the client or service explicitly rejected the record, with a
  known reason and original-row reference.
* **unresolved:** pending, not submitted, ambiguous, affected by duplicate
  inventory IDs, failed/incomplete output or otherwise not provably matched,
  unmatched or rejected.

Thus `input = matched + unmatched + rejected + unresolved`. `input` counts
all data records under a documented parser convention, not headers; blank
records and malformed-file accounting must be specified. If structural errors
prevent reliable enumeration, show the count as unknown rather than inventing
an equation.

**Submitted is separate, not a fifth outcome:** for a particular attempt it is
the number of distinct input rows actually included in the successfully
acknowledged submission, with an explicit unknown state if acknowledgment
cannot establish this. It may overlap outcome categories, changes by attempt,
and must not be summed across retries as if rows were unique. Show attempt
counts alongside global per-source counts; filtering must not obscure totals.

Before claiming row-level output lineage, test the actual configured tower,
call and derived services for field preservation, object-ID rewriting,
duplicate inputs, output cardinality, empty outputs, ordering and transfer
limits. A deployment may preserve a client row token, supply another
documented stable key, or provide no reliable identity. Any token, field
schema and its preservation must be verified end to end; sequential input
`OBJECTID`, output `OBJECTID`, subscriber, time and sector tuples are not
proof. Never attach a source row to an output based on a heuristic when
duplicates or unknown service behavior leave multiple candidates. If identity
or completeness cannot be proved, show the rows as unresolved and the output
lineage as unknown/partial; do not invent unmatched counts or reasons.
Shared or aggregate outputs may link to a source/job without claiming a
single originating row.

Preserve repeated call records as distinct source rows; flag suspected
duplicates without silently deduplicating. Detect duplicate normalized
inventory identifiers before GP submission and show every implicated source
row. The current validator blocks duplicates; a future resolution workflow
requires explicit domain and service review, not automatic choice of a tower.

## Privacy and authorization boundary

P0-5 is a release gate: the deployment operator, agency and appropriate legal
stakeholders must review data flows, hosting, least privilege, access and audit
responsibilities, retention and deletion before durable storage,
collaboration or expanded data handling. No UI control establishes compliance.
Use synthetic fixtures and never upload actual records to a public demo.

* Selection and validation should remain local; no automatic raw-file upload,
  browser evidence storage, Portal publication or export. Existing mapping
  preferences in local storage are not a case evidence store.
* Before each GP submission, obtain explicit user approval describing the
  call source, inventory, relevant data fields, destination service and
  configured follow-on jobs. Submission transmits the selected normalized
  records and inventory features to the configured service; server-side
  persistence, logs, retention and cleanup are deployment-specific.
* Portal publication and report/export are separate user actions. Outputs and
  provenance may contain sensitive attributes; approval must describe their
  scope and destination. Existing publication creates output items, not a
  restorable workspace. Describe partial publication and cleanup failures.
* Avoid credentials, raw rows, subscriber identifiers and sensitive filenames
  in diagnostics or logs by default. Source references may themselves be
  sensitive. Clear in-memory data on explicit case clearing and document
  browser/shared-device limitations; browser cleanup cannot promise deletion
  from external services or backups.

## Integration and incremental delivery

Each slice needs its own tests and must preserve the one-source path. These
are proposed seams, not a requirement to introduce a particular adapter:

1. **Foundation and contract discovery.** Define the source/row references,
   immutable snapshots and per-source normalization/reconciliation model.
   Adapt [`cdr-workspace.js`](../modules/cdr-workspace.js),
   [`field-mappings.js`](../modules/field-mappings.js) and
   [`display-time.js`](../modules/display-time.js). Verify parser behavior and
   configured service identity using synthetic data. Gate exact-lineage claims
   on results, not on passing client unit tests.
2. **Independent call sources.** Add/replace/remove two call inputs with
   separate mappings and zones; update
   [`pages-derived-jobs.js`](../modules/pages-derived-jobs.js),
   [`gp-workflow.js`](../modules/gp-workflow.js) and
   [`app.js`](../app.js) to submit and track a source snapshot. Surface
   unresolved identity rather than claim source-row matches prematurely.
3. **Independent inventories and dependency invalidation.** Refactor
   [`cdr-tower-import-coverage.js`](../modules/cdr-tower-import-coverage.js)
   and [`pages-tower-job.js`](../modules/pages-tower-job.js) for inventory
   versions, explicit association and dependent invalidation. Integrate
   source-scoped results into the workspace without mixing IDs.
4. **Reconciliation and safe consumption.** Build per-source exception and
   count views, and update
   [`cdr-local-workspace.js`](../modules/cdr-local-workspace.js),
   [`cdr-popup-source-details.js`](../modules/cdr-popup-source-details.js),
   [`print-report.js`](../modules/print-report.js) and
   [`session-publishing.js`](../modules/session-publishing.js) wherever
   singleton assumptions would mix or mislabel results. Keep unavailable
   lineage explicit and preserve P0-1 limitations. Publication/restoration
   semantics remain unchanged.

If a slice cannot safely expose a result in an existing view, disable that
view for the affected multi-source result with an explanation rather than
misattribute evidence. Synchronized review is a later consumer, not part of
these slices.

## Acceptance and validation

Automated tests use synthetic files and stubbed GP responses; deployment
contract tests use synthetic data against the actual authorized service.

* **Baseline:** one call file and one inventory retain their current
  validation, explicit consent, GP sequence, map and report behavior; all
  applicable interpretation warnings remain visible.
* **Identity:** two files both contain record ordinal 2 and the same subscriber,
  sector and timestamp. Their row references and source counts are distinct;
  neither subscriber nor filename identifies a device or person.
* **Mapping and time:** two inputs use different headers, date orders and time
  zones. Offset-bearing times, a repeated DST time and a nonexistent DST time
  retain their decisions and warnings; changing the display zone does not
  change normalized instants.
* **Inventory:** two independently labeled inventories have overlapping or
  missing dates and one has duplicate sector identifiers. The app preserves
  source rows, displays the conflict and does not silently choose an inventory
  or duplicate. Verify the approved block/override policy once decided.
* **Counts:** include matched, unmatched, malformed/rejected and unresolved
  rows plus an identical duplicate event. Check
  `input = matched + unmatched + rejected + unresolved`; submitted is reported
  independently per attempt, and totals remain unchanged under filtering.
  A structurally uncountable file reports input count unknown.
* **Identity failure:** simulate dropped source-token fields, rewritten object
  IDs, ambiguous duplicate tuples, empty outputs and transfer-limit failures.
  Do not fabricate row matches, unmatched statuses or reasons. A verified
  preserved-token response traces both matched and unmatched records to their
  source row; verify no one-to-one claim for aggregates.
* **Invalidation and race:** while source A runs, replace A or its inventory;
  stale results and retries cannot apply. Source B with a different inventory
  remains unchanged. Removing an inventory exposes every dependent association
  as unresolved; removing A never deletes B.
* **Failures:** partial retrieval, terminal failure, unknown job status and a
  failed derived job remain distinct. Retrying retrieval does not silently
  submit another job, erase successful outputs or rerun unrelated sources.
* **Privacy:** file selection and validation generate no GP or Portal request;
  consent identifies the destination and data. Publication is separately
  authorized, diagnostics exclude credentials and raw rows, and clearing a
  case removes its local in-memory source state.

Deployment validation must additionally document supported file/row/feature
sizes, service version, inline output and transfer-limit behavior, field and
row identity preservation, cardinality, job retention and retry semantics.
Neither current limits nor synthetic mocks establish those facts.

## Decisions and release gates still open

1. Which source reference, row ordinal and optional integrity metadata are
   acceptable under agency custody and privacy requirements?
2. Which timestamp ambiguity policies and review/override workflow meet
   analyst needs without silently changing observed data?
3. How many inventories may a call source associate with, and how are
   missing/overlapping dates, duplicates and out-of-range events resolved or
   blocked? Validate with domain owners and actual service capabilities.
4. Does each deployed service preserve any reliable row identity and complete
   output, including for duplicate events and derived/aggregate outputs? If
   not, what source-level-only functionality is acceptable while row outcomes
   remain unresolved?
5. What dataset sizes, memory bounds, job timeouts, concurrency and authorized
   retry/cancellation policies are supported by each deployment?
6. What storage, audit, retention, shared-device cleanup and export controls
   are approved under P0-5? Durable restoration needs its own approval.

No evidence-ready, admissibility or compliance claim follows from adopting
this design alone; qualified analyst review and independent verification are
required.
