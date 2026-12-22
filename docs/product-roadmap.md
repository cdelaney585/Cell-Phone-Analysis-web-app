# Cell Phone Analysis product research and roadmap

Research snapshot: 2026-12-21. Scope: U.S. historical carrier call detail records (CDR) and cell-site location information (CSLI), with jurisdictional differences noted. This is a product planning document, not legal advice, a validated forensic method, or a commitment to ship. Research uses public documentation and vendor descriptions; vendor claims are not independent verification. Direct retrieval of several domain and vendor pages failed because of DNS restrictions; associated claims were checked against indexed source excerpts, not complete pages or hands-on product tests. Recheck sources, product versions, licensing, and legal requirements before implementation or procurement.

## Product and evidence boundaries

The app is a static ArcGIS Maps SDK web client; its analysis depends on separately configured ArcGIS Enterprise geoprocessing services and permissions. This repository does not establish what is deployed or prove that a service produces forensically valid results. [README](../README.md), [job contracts](../modules/gp-workflow.js), and [configuration](../config.js) are the implementation baseline.

Serving cell and sector records indicate network associations, not an exact device position, the device user, or the route between events. Sector shapes are models dependent on inputs and assumptions; radio coverage is not a guaranteed geometric boundary. Missing records do not establish that no activity occurred. Different record types, including provider-estimated points and timing advance, need their own documented interpretation and validation. SWGDE recommends retaining originals, working on copies, documenting collection and analysis, and using contemporaneous cell-site lists; it cautions that cell-site/sector CDRs cannot pinpoint a device ([SWGDE historical cell site analysis](https://www.swgde.org/documents/published-complete-listing/17-f-001-5-0/)).

The U.S. Supreme Court's [*Carpenter v. United States* opinion](https://www.supremecourt.gov/opinions/17pdf/16-402_h315.pdf) addresses government acquisition of historical CSLI in the circumstances before it. It does not settle every record type, jurisdiction, exception, or retention rule. Agencies must determine authority and handling requirements with counsel; the product must not represent an authorization checkbox as legal compliance.

## Investigative workflow and current app

The workflow uses one tower inventory and one call file at a time. The
experimental multi-input workspace and synchronized source-row review are not
part of the current app. Ordinary timeline, records, and the three right-rail
analyses use the active call source.

| Workflow | Current app evidence | Gap or decision to validate |
| --- | --- | --- |
| Receive authorized records and tower inventories; preserve originals and source context | The browser accepts user-selected CSV files and explicitly selected XLSX worksheets; [README](../README.md#run-the-tools) describes expected inputs. | No documented evidence inventory, immutable original, authority record, or durable chain of custody. File selection alone is not evidence preservation. |
| Normalize carrier-specific headers, identifiers, times, coordinates, and units | [Field mappings](../modules/field-mappings.js), [time handling](../modules/display-time.js), and [tower validation](../modules/cdr-tower-import-coverage.js) support reviewable mappings and selected assumptions. | Profile suggestions are not carrier validation; packed IDs, split dates, datum conversion, and dated inventory joins require preparation outside the app. Preserve and expose normalization decisions. |
| Associate events with site/sector data and review exceptions | [GP workflow](../modules/gp-workflow.js) submits normalized input and retrieves outputs; [follow-up jobs](../modules/pages-derived-jobs.js) point users to unmatched records. | A defensible review needs row-level source lineage, explicit reason categories, and reconciliation against the original input; validate service contracts first. |
| Examine events and contextual layers over time | [README: map views](../README.md#map-views-and-layers), [charts](../modules/cdr-charts.js), and [timeline](../modules/scene-timeline.js) describe 2D/3D views, playback, charts, and reference layers. | Temporal order and visual coincidence must not imply a continuous route, co-location, identity, or precision. Multi-device correlation remains a hypothesis, not a confirmed current feature. |
| Document, independently review, and disclose results | [Print report](../modules/print-report.js) includes selected records and a general modeling caveat. [Session log](../modules/session-log.js) records limited action metadata in the current tab, not evidence custody. | Reports do not currently constitute a complete reproducible analysis package or a durable audit trail. |
| Save or hand over work securely | [Save session](../modules/pages-save-session.js) publishes selected outputs to a new private Portal folder; [README](../README.md#save-session-to-portal) explicitly says this is not a restorable workspace. | Publish does not save raw CSVs, all settings, reference layers, or annotations; do not describe it as a complete case save. Partial publish requires manual review. |

These are repository observations, not live Enterprise integration tests or a claim that every supported service is installed. No real case data was used.

## Market comparison

These are representative, publicly described workflows, not an exhaustive market survey or a feature parity requirement. Product claims below are vendor/project-reported unless otherwise stated; no product was independently tested. Confirm current access, deployment, licensing, carrier coverage and accuracy directly.

| Product | Publicly described workflows | Product implication / qualification |
| --- | --- | --- |
| [CASTViz](https://gitlab.com/castviz/castviz) | Imports cell-site and call records, commonly CSV or Excel, to generate maps, charts and graphs; the project describes supporting the FBI Cellular Analysis Survey Team. | Specialized historical site-record workflow is a useful comparator; access, registration and licensing need verification. |
| [CellHawk](https://leadsonline.com/cellhawk) | Vendor describes CDR, tower dump, GPS and device-extraction inputs, mapping, timelines and visual relationship analysis. | These are reported capabilities, not proof of precision, compliance or courtroom admissibility; prioritize transparent interpretation over copying route claims. |
| [Penlink PLX](https://www.penlink.com/platform/digital-evidence/) | Vendor describes ingestion and normalization of CDRs, tower dumps, tracking data and mobile extractions, with call-pattern and geographic analysis. | Broader multi-source ingestion suggests a future discovery area; it does not establish that this app should ingest those sensitive sources now. |
| [Cellebrite Pathfinder](https://cellebrite.com/en/products/pathfinder/) | Vendor describes CDRs among multiple digital-evidence sources, timelines and link analysis. | A broader investigative platform rather than a like-for-like cellular-site tool; marketing speed and accuracy claims are unverified. |

Across offerings, normalization, geographic/time exploration and reporting recur. This is a qualitative observation from descriptions, not evidence that every product handles every carrier or meets an agency's requirements. Differences in data provenance, uncertainty handling, permissions and independent validation need hands-on assessment.

## Esri capabilities and app fit

| Documented capability | Relevance to this app |
| --- | --- |
| [ArcGIS Solutions: map and analyze cell phone records](https://doc.arcgis.com/en/arcgis-solutions/latest/reference/map-and-analyze-cell-phone-records.htm) describes ArcGIS Pro workflows for importing sites and calls, sector lines, sequence segments, sector aggregates, and space-time matches. | The app invokes five configured Enterprise GP tasks for sites, calls, sector lines, tracks and time-based 3D ([job contracts](../modules/gp-workflow.js)); that is not the same as bundling the full Pro solution. Aggregation and space-time matching need separate scope and deployment checks. |
| [Cell Site Records To Feature Class](https://pro.arcgis.com/en/pro-app/3.6/tool-reference/crime-analysis/cell-site-records-to-feature-class.htm) generates site/sector outputs and requires a projected output coordinate system; its documentation notes duplicate unique IDs result in only one output record. Its Pro 3.6 tool page lists Basic, Standard and Advanced as supported license levels. | Check input uniqueness and distinguish missing duplicates in reconciliation (P0-3); the app exposes output WKID controls. Pro tool licensing does not establish Enterprise service publishing rights, version compatibility or an existing deployment. |
| [Cell Phone Records To Feature Class](https://doc.arcgis.com/en/allsource/1.3/analysis/geoprocessing-tools/crime-analysis/cell-phone-records-to-feature-class.htm) documents matched site/sector outputs and optional estimated points and timing advance bands. | The app requests optional outputs when relevant input fields exist, and reports unavailable optional results ([gp-workflow.js](../modules/gp-workflow.js)). Their interpretation and server support require validation. |
| [Crime Analysis solution](https://doc.arcgis.com/en/arcgis-solutions/12.2/reference/use-crime-analysis.htm) includes a Pro add-in, project and task items. | A desktop solution is not a browser SDK feature or a hosted service. Confirm the intended Pro/Enterprise versions, account privileges, network access and deployment configuration separately. |
| The [Cell Phone Analysis toolset](https://pro.arcgis.com/en/pro-app/3.5/tool-reference/crime-analysis/an-overview-of-the-cell-phone-analysis-toolset.htm) includes Generate Call Links; the [Solutions workflow](https://doc.arcgis.com/en/arcgis-solutions/12.2/reference/map-and-analyze-cell-phone-records.htm) also describes call links and identifier comparisons across tower dumps. | These are additional desktop workflows, not capabilities shown by this app's five configured task contracts. Assess their investigative value, data protection requirements and service availability before considering them (P2-3). |
| The [ArcGIS JavaScript geoprocessor API](https://developers.arcgis.com/javascript/latest/references/core/rest/geoprocessor/) invokes an existing service; [Enterprise web tool publishing](https://doc.esri.com/en/arcgis-pro/3.7/help/sharing/overview/publishing-web-tools-in-arcgis-pro.html) has its own requirements. | The SDK is not the CDR analysis engine. Validate publication, permissions, versions, runtime behavior and licensing for each tool; do not assume ArcGIS Online alone provides these services. |

Esri documentation describes workflows, not independent proof that a particular analytical conclusion is sound. In particular, spatial or temporal matches between site-derived features must not be presented as proof that people or devices were together.

## Roadmap conventions

**P0** protects interpretation and evidence integrity; **P1** improves core analyst workflows once foundations exist; **P2** is contingent on discovery, authorization, and demonstrated need. Priorities are not dates. Work item IDs are stable references; acceptance criteria are intended for focused issues and synthetic-data tests. No item authorizes importing real data into a public demo.

### P0-1: Make analytical limits and model inputs visible

**Problem/evidence:** Sector and sequence visualizations can be mistaken for device locations or routes despite the caveat in [print-report.js](../modules/print-report.js) and SWGDE guidance above. **Current state:** general report warning and modeled-sector/sequence descriptions exist. **Outcome:** context-specific, persistent interpretation cues on map, 3D, records and export.

- **Scope:** distinguish serving sector, modeled footprint, provider-estimated point and time-order line; surface source/assumed radius, beamwidth, time zone and provenance when available. Do not invent missing metadata or define new radio-propagation models.
- **Acceptance:** every affected view and generated report identifies applicable model/sequence limitations; missing assumptions are labeled unknown, not silently asserted; toggling views or time range retains the warning; source-estimated locations are visibly distinct from cell-site points.
- **Dependencies:** none for warnings; normalized assumption metadata from P0-2 for detailed provenance. **Validation:** browser tests with synthetic modeled, estimated and missing-parameter outputs; review wording with a qualified analyst.

### P0-2: Source lineage and deterministic normalization

**Problem/evidence:** [README mapping guidance](../README.md#manage-csv-field-mappings) requires staged identifiers, explicit time interpretation and a dated inventory; source decisions are not captured as a complete reproducible record. **Outcome:** trace each normalized record and match to its source row and chosen mapping.

- **Scope:** maintain a manifest for source identifiers, source row references, selected mapping profile and version/snapshot, timezone/date order, coordinate system, units, modeling assumptions and normalization warnings; distinguish user-supplied values from inferred or unknown values. Keep raw originals under the agency's approved custody process, not in browser local storage by default.
- **Acceptance:** a reviewer can trace a matched and unmatched synthetic event back to its original file reference and row, inspect mapping and time/units decisions, and reproduce the normalized values; ambiguous and invalid inputs are surfaced and never silently discarded; manifest excludes authorization secrets and records unknowns explicitly.
- **Dependencies:** agree on a non-sensitive manifest schema and service field-preservation behavior before implementation. **Validation:** fixtures covering leading-zero IDs, multiple profiles, timezone offsets, DST ambiguity, units, malformed rows and repeat runs; verify whether configured services preserve row identifiers.

### P0-3: Reconciliation and exception review

**Problem/evidence:** Only successfully associated records appear in the ArcGIS output, and this app already retains original rows for unmatched review ([README](../README.md#run-the-tools); [ArcGIS tool](https://doc.arcgis.com/en/allsource/1.3/analysis/geoprocessing-tools/crime-analysis/cell-phone-records-to-feature-class.htm)). **Outcome:** accountable, explainable review of every input event.

- **Scope:** show input, matched, unmatched, rejected and unresolved counts with non-overlapping definitions; detect or flag duplicate tower identifiers before submitting them because the documented Esri tool keeps only one record. Offer per-row status and actionable reasons only where the service or client actually knows them. Avoid inferring why an external match failed.
- **Acceptance:** counts reconcile to total input rows for synthetic datasets, including duplicates and optional outputs; each exception links to source lineage and retains its original values; unknown failure reason is labeled unknown; filtering does not obscure global counts.
- **Dependencies:** P0-2 and confirmed GP output identity contract. **Validation:** synthetic unmatched IDs, duplicate IDs, malformed inputs, empty results and transfer-limit failures.

### P0-4: Reproducible report and review package

**Problem/evidence:** Existing print output includes a map, selected rows, time range and a general caveat but not a full methodology or custody history ([print-report.js](../modules/print-report.js)). **Outcome:** a reviewable package that describes what was analyzed and how.

- **Scope:** include selected range, source references, normalization manifest, assumptions, counts, exceptions, output descriptions, service/tool versions if actually available, limitations and author/review metadata; explicitly state when items are missing. Support a visible unverified-draft state and independent technical review, without treating a UI status as proof of review. Export only through an authorized user action and avoid automatic inclusion of raw files.
- **Acceptance:** synthetic report exposes all required sections and accurately labels unavailable information; reviewer can connect a displayed result to input lineage; selected-range versus full-input counts are unambiguous; unreviewed output is clearly marked and report contains no fabricated custody or accuracy certification.
- **Dependencies:** P0-1 through P0-3; deployment-specific service metadata discovery. **Validation:** inspect and compare generated packages for filtered/unfiltered cases, unknown metadata and failed outputs.

### P0-5: Privacy and retention design gate

**Problem/evidence:** CSVs, GP requests, Portal publication, exports and action logs have different data flows and retention properties. The current [session log](../modules/session-log.js) is volatile action metadata, while [publishing](../modules/session-publishing.js) creates private Portal items. **Outcome:** a reviewed deployment-specific data-flow and threat/retention design before durable case storage or collaboration.

- **Scope:** map data sent to browsers, GP servers, Portal, basemaps and exports; specify least privilege, authorized hosting, retention, access/audit responsibilities, partial publication recovery, and procedures for shared devices. Seek agency and legal review; do not promise CJIS compliance from a UI setting.
- **Acceptance:** design identifies owners, storage locations and configurable policy decisions for each data flow; publication and retention failure cases are documented; fictional-data deployment checklist explicitly blocks public-demo use of real records.
- **Dependencies:** deployment operator and agency stakeholders; required before P1-1 or cross-user features. **Validation:** tabletop review against actual deployment configuration and a fictional-data end-to-end walkthrough.

### P1-1: Honest save and controlled workspace restoration

**Problem/evidence:** “Save session” publishes private output datasets, not a restorable session ([README](../README.md#save-session-to-portal)). **Outcome:** immediately make the distinction explicit; design restoration only after security and storage decisions.

- **Scope:** rename or clarify the existing action without changing publication semantics; separately design a versioned workspace manifest for authorized storage, with explicit inclusion/exclusion of sources, layer references, settings and annotations. Do not silently upload raw evidence or overwrite Portal items.
- **Acceptance:** the publish dialog and documentation distinguish output publication from restoration and enumerate omitted content; any later restore work round-trips the agreed manifest using fictional data and reports missing, inaccessible or changed items without claiming full restoration.
- **Dependencies:** wording can ship independently; restoration requires P0-2, P0-5 and a storage/permission decision. **Validation:** UI/print review for partial publish and unavailable service; round-trip and permission-failure tests for a separately approved restoration implementation.

### P1-2: Dated inventory and carrier preparation

**Problem/evidence:** Tower configuration changes; SWGDE recommends obtaining applicable historical site lists, and the [README](../README.md#manage-csv-field-mappings) currently requires external preparation. **Outcome:** help analysts identify inventory applicability and unresolved identifiers without pretending carrier formats are stable.

- **Scope:** capture carrier, inventory effective dates and source reference; display missing/overlapping effective dates and mappings requiring review. Evaluate a versioned staging workflow against real carrier documentation before adding native parsers; preserve original identifiers and leading zeros.
- **Acceptance:** synthetic events outside the inventory date range and conflicting dated entries are flagged rather than silently assigned; reviewer sees the selected inventory and provenance; no profile is labeled verified without a cited carrier document and maintained version.
- **Dependencies:** P0-2 and P0-3. **Validation:** fixtures with boundary dates, overlaps, missing dates, duplicate identifiers and documented profile versions.

### P1-3: Event-centric timeline and context

**Problem/evidence:** Existing views and charts are time-filtered, but investigating an event also requires retaining context and explaining gaps ([README](../README.md#map-views-and-layers)). **Outcome:** review a bounded incident time window alongside source events and permitted reference context.

- **Scope:** allow an analyst to define an incident time window, navigate underlying source rows, and annotate uncertainty separately from observed record facts. Treat added Portal layers as contextual, not corroboration by themselves.
- **Acceptance:** a synthetic incident window consistently filters map, records and charts; each visible event links to lineage; user-entered annotations are distinguishable from record fields; views show when no record exists rather than inferring no device activity.
- **Dependencies:** P0-1 and P0-2; durable annotations depend on P1-1. **Validation:** UI tests for timezone boundaries, empty intervals, synchronized filtering and 2D/3D switching.

### P2-1: Multi-device comparison discovery, then bounded implementation

**Problem/evidence:** Esri documents spatial/temporal comparison between phone records ([Esri workflow](https://doc.arcgis.com/en/arcgis-solutions/latest/reference/map-and-analyze-cell-phone-records.htm)); relevance to this app's users and external service availability are unverified. **Outcome:** an analyst-reviewed specification before any proximity feature.

- **Scope:** discovery defines authorized use, data model, match semantics, temporal and spatial uncertainty, appropriate denominators, required controls, service availability, performance and alternatives. A future result is a candidate association, not proof of co-location, identity or communication.
- **Acceptance:** discovery artifact contains representative synthetic examples, failure/false-positive scenarios, stakeholder decision and a testable matching contract; no implementation is authorized until the semantics and legal/privacy review are approved.
- **Dependencies:** P0-1 through P0-5 and validated need. **Validation:** qualified analyst reviews deliberately misleading same-sector and non-overlapping-time examples; compare semantics against documented service behavior if used.

### P2-2: Durable evidence and audit integration discovery

**Problem/evidence:** The tab-scoped session action log is neither an evidence management system nor a durable chain of custody; SWGDE recommends documenting evidence collection and handling. **Outcome:** determine whether to integrate an agency's existing evidence system rather than create a competing store.

- **Scope:** map handoff, identity, authorization, event provenance, integrity verification, retention, export and independent review requirements with the agency. Avoid copying originals or deploying a new case database without an approved security architecture.
- **Acceptance:** discovery identifies system of record, trust boundaries, ownership, required audit events, failure handling and unresolved policy decisions; any proposed implementation has synthetic-data acceptance tests and an operational rollback plan.
- **Dependencies:** P0-2 and P0-5; agency participation. **Validation:** trace a fictional evidence item through intake, analysis, review, export and retention in a tabletop exercise.

### P2-3: Communication links and tower-dump scope discovery

**Problem/evidence:** Esri describes call-link and tower-dump workflows; some vendors describe relationship analysis. The current [job contracts](../modules/gp-workflow.js) do not establish these workflows in this app. **Outcome:** determine whether analysts need either workflow and whether the authorized data and deployment can support it.

- **Scope:** separately assess call-link semantics, source/destination interpretation, and tower-dump intersection; identify the source records, consent or legal authority, privacy impact on unrelated people, minimization, access, retention, analyst review and service requirements. Do not equate repeated identifiers or calls with identity or a relationship.
- **Acceptance:** discovery yields a go/no-go decision for each workflow, a documented evidence and privacy model, synthetic examples with known misleading matches, and testable proposed boundaries; it does not authorize implementation or ingestion of actual tower dumps.
- **Dependencies:** P0-2, P0-5 and agency/legal stakeholder review. **Validation:** walk through synthetic incomplete, repeated and ambiguous identifiers with an analyst and privacy reviewer; independently verify any proposed service contract.

## Import, publishing, and fictional test-data additions

Client implementation and validation status are noted below. The fictional CSV test-set specification is internal; the Save session proposal remains separate and unimplemented. Keep one active tower inventory and one active call source throughout; a shared pane or physical file does not imply multi-source analysis.

### P0-6: Diagnose and fix conditional timing advance (TA) output

**Built in the client; Enterprise validation pending.** The client handles optional start/end mappings, explicit source units, conditional retrieval, and distinct not-requested, empty, unmappable, and failed states. Unit tests and mocked browser jobs do not certify the deployed task’s accepted units, endpoint combinations, band geometry, or counts.

- **Scope and dependencies:** Trace mapped start/end TA values through normalization (including units), GP request and result handling, and layer display. Confirm the GP contract before changing it; use controlled fixtures or mocks for regression coverage (P0-7).
- **Acceptance:** Valid mapped values produce the expected modeled bands when supported. No mapped TA fields means a `null` TA result is expected, not an error; ordinary call matching still succeeds. Test start-only and end-only mappings against the contract, plus both fields, blank/invalid values, and missing output despite valid input. Never fabricate bands or conflate an unexpected missing result with unmapped TA.

### P0-7: Specify four paired fictional Naperville-area CSV test sets

**Internal only.** The fixture specification below records expected checks; sample spreadsheets are not shipped or published, and live band-count expectations remain pending P0-6 server validation.

- **Scope and dependencies:** Plan four tower/call CSV pairs (eight future files), one subscriber per pair. Use only reserved fictional NANP numbers (`630-555-0100` through `630-555-0199`) and invented sector IDs, coordinates, azimuths and footprints. Label the geometry schematic and make no claim that it represents actual towers, coverage, or device locations. Use the existing CSV schema and document direction from the focal subscriber's perspective: outbound means subscriber → other endpoint; inbound means other endpoint → subscriber. Include optional no-TA and valid-TA profiles, with separately documented invalid-value test variants as needed for P0-6.
- **Acceptance:** Give each pair two inventory sectors and six call rows: three mirrored peer calls (one with each other subscriber, with consistent timestamp and opposite direction), two calls to distinct non-subscriber numbers unique to that set, and one call involving the same shared non-subscriber number in all four sets. Document per-set and aggregate checks: 8 sector rows, 24 call rows representing 18 distinct calls, 6 subscriber-to-subscriber links, 9 distinct external numbers, and 4 rows for the shared number. Each baseline pair expects 6 matched and 0 unmatched rows. The no-TA profile expects a null TA result (zero bands); give the valid-TA profile six eligible rows per pair and document the expected band count under the confirmed GP contract.

### P1-4: Consolidate Load towers and Match calls in Case setup

- **Built and covered offline:** Case setup shows progressive steps within Load towers and Match calls, keyboard disclosures and jumps, and inventory readiness. Each section combines review and execution in its final step; local call validation does not depend on Load towers. Switching panes retains selections and mappings. One-click execution and the single-source scope are unchanged.
- **Pending:** Analyst review and deployed Enterprise workflow validation.

### P1-5: Support explicit tower and call roles from one table

- **Built and covered offline:** Explicit opt-in reuses one CSV table or one confirmed XLSX worksheet in both roles, with separate mappings. Every row must carry both kinds of data; no automatic inference, splitting, or merging.
- **Behavior:** Identical normalized tower definitions collapse; conflicts block validation; call rows are not deduplicated. A separate call source survives tower source changes. Durable lineage remains P0-2 work.

### P1-6: Add worksheet-aware XLSX import

- **Built and covered offline:** Both file controls accept XLSX, with a required explicit worksheet selection and preview. Cancellation, supersession and session clear are tested. The selected worksheet name, original values and physical worksheet row numbers remain available in memory.
- **Limits:** See [Spreadsheet selection and reuse](../README.md#spreadsheet-selection-and-reuse) for date system, identifier, formula and size policies. The client rejects formula cells even when the cache is populated; it does not evaluate or infer missing values. Production deployment and representative authorized workbook validation are pending.

### P1-1 UI proposal: Publish private output layers

- **Scope and dependencies:** Rename **Save session** to **Publish private output layers**. Recommend placing it under clearly separate **Publish/Export** actions in the UI, distinct from **Print** and any future restorable session action. The label and placement proposal can be reviewed independently of workspace restoration; retain existing private publication semantics and P0-5 safeguards.
- **Acceptance:** Users can find and distinguish the three actions, and the dialog and help make clear which layers are published privately and what is not saved or restorable. Verify the wording for partial publication and errors; no UI change is implemented by this roadmap entry.

## Features to reconsider

| Existing functionality | Recommendation | Reason and boundary |
| --- | --- | --- |
| Sequence/track lines and 3D by time | Retain only with prominent labels and report context; evaluate a default-off or alternate display with analysts (P0-1). | Lines show event ordering, not a measured travel path; 3D height is analytical time, not elevation. Do not remove useful views without research. |
| Default or user-entered sector radius/beamwidth | Keep modeling possible, but make assumed versus sourced values visible and reconsider defaults after domain review (P0-1, P1-2). | Geometry is not verified coverage and an unqualified default can overstate certainty. |
| “Save session” | Clarify output-only publishing now; decide separately whether to build restoration (P1-1). | The existing action does not save a complete app workspace. |
| Auto-suggested mapping profiles | Keep as suggestions subject to explicit validation, not authoritative carrier parsing (P0-2, P1-2). | Headers alone do not establish units, effective dates, identifiers or time interpretation. |
| Browser session log | Describe as transient UI activity, not chain of custody or complete audit (P2-2). | It intentionally excludes case data and expires on reload/close. |

## Open decisions and release gates

- Which analyst roles, agency deployments, record volumes and carrier returns should be prioritized? Validate with practitioners using fictional or authorized materials.
- What are the GP services' deployed versions, output schemas, row identity guarantees, retention, licensing, resource limits and retry behavior? This repository alone cannot answer those questions.
- What storage, organizational access, audit, retention and legal-review controls are available for the intended deployment? Resolve P0-5 before adding persistence or collaboration.
- Which improvements can remain static-client features and which require Portal, a separately managed server, or agency evidence-system integration?
- Before treating any feature as evidence-ready, secure expert review, documented limitations, representative test fixtures and independent verification; no roadmap item alone confers admissibility or compliance.
