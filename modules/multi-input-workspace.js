import { config } from '../config.js';
import { detectMapping, mappingFields } from './field-mappings.js';
import { displayTimeZone } from './display-time.js';
import { makeCallParameters, makeDerivedParameters, callSectorLineInputs, jobs } from './gp-workflow.js';
import { beginGpProgress } from './gp-progress.js';
import { createWorkspace, parseSourceCsv, inventoryParameters, counts, submittedRowsAfterFailure } from './multi-input-model.js';

const units = ['Meters', 'Kilometers', 'Statute miles', 'International yards', 'International feet', 'US survey miles', 'US survey yards', 'US survey feet'];
const keys = {
  calls: ['id', 'site', 'sector', 'network', 'time', 'sub', 'dest'],
  inventory: ['id', 'site', 'sector', 'network', 'x', 'y', 'az', 'bw', 'rad']
};
const symbols = {
  sites: { type: 'simple-marker', color: '#32b5af', size: 8 },
  sector: { type: 'simple-fill', color: [48, 205, 204, 0.12], outline: { color: '#32b5af', width: 1 } },
  calls: { type: 'simple-marker', color: '#ffbc55', size: 8 },
  callSectors: { type: 'simple-fill', color: [255, 177, 75, 0.12], outline: { color: '#ffb14b', width: 1 } },
  lines: { type: 'simple-line', color: '#32b5af', width: 1 },
  tracks: { type: 'simple-line', color: '#ffb14b', width: 2 },
  time: { type: 'simple-marker', color: '#75d8ff', size: 8 }
};

export async function install(id, { enterprise }) {
  const module = window.__prowork.module(id);
  const model = createWorkspace();
  const map = window.__esriMap;
  const [GraphicsLayer, Graphic, geometry] = await $arcgis.import([
    '@arcgis/core/layers/GraphicsLayer.js', '@arcgis/core/Graphic.js', '@arcgis/core/geometry/support/jsonUtils.js'
  ]);
  const layers = new Map(), parkedLayers = new Map();
  let destroyed = false, inputEpoch = 0, reviewActive = false;
  const host = document.getElementById('workflow-sites').parentElement;
  const root = document.createElement('details');
  root.className = 'enterprise-job multi-input-workspace';
  host.prepend(root);
  const add = (parent, tag, text) => { const el = document.createElement(tag); if (text != null) el.textContent = text; parent.append(el); return el; };
  add(root, 'summary', 'Multi-input workspace');
  add(root, 'p', 'Separate in-memory workflow: add labeled call and inventory CSVs, validate each, select an inventory and run each source independently. Existing single-source tools, records, print and Portal publishing do not include these results.');
  add(root, 'p', 'Service row identity is unverified. Returned features are source-level results only; input rows remain unresolved unless locally rejected. Subscribers are not verified devices or people. Sector geometry is modeled coverage, not a measured location; sequence lines are not routes.');
  add(root, 'p', 'Service permissions, retention and row-identity behavior are deployment-dependent and unverified. Use only an authorized deployment and approved data.');
  add(root, 'p', 'This workflow submits sector ID, subscriber, timestamp and optional destination only; other call columns remain local and are not submitted. Timestamps need a valid zone or explicit offset; ambiguous DST times need an explicit offset.');
  const status = add(root, 'p', 'No multi-input sources loaded.'); status.setAttribute('role', 'status');
  const sourceList = add(root, 'div'); sourceList.className = 'multi-input-sources';
  const fileControls = add(root, 'div');
  const field = (parent, labelText, tag = 'input') => {
    const label = add(parent, 'label', labelText + ' ');
    const el = add(label, tag); return el;
  };
  function button(parent, text, action) {
    const el = add(parent, 'button', text); el.type = 'button'; el.onclick = action; return el;
  }
  function setStatus(message) { if (!destroyed) status.textContent = message; }
  const notify = () => window.dispatchEvent(new Event('multi-input-workspace-change'));
  function clearLayers(sourceId) {
    for (const [key, layer] of layers) if (!sourceId || key.startsWith(sourceId + ':')) {
      map.remove(layer); layer.destroy?.(); layers.delete(key); parkedLayers.delete(layer);
    }
  }
  function drawLayers() {
    const current = new Set();
    for (const source of model.list()) {
      source.mapDiagnostics = {};
      if (!source.results) continue;
      for (const [kind, set] of Object.entries(source.results)) {
        if (!symbols[kind] || !Array.isArray(set?.features) || !set.features.length) continue;
        const key = `${source.id}:${kind}`, graphics = [];
        let missing = 0, invalid = 0;
        for (const item of set.features) {
          if (!item?.geometry) { missing++; continue; }
          try {
            const shape = geometry.fromJSON({ ...item.geometry, spatialReference: item.geometry.spatialReference ?? set.spatialReference });
            if (!shape) { invalid++; continue; }
            graphics.push(new Graphic({ geometry: shape, attributes: { Source: source.label, Output: kind },
              symbol: symbols[kind], popupTemplate: { title: 'Multi-input source result', content: `Source-level output: ${kind}. Row lineage is unverified.` } }));
          } catch { invalid++; }
        }
        if (missing || invalid) source.mapDiagnostics[kind] = { total: set.features.length, missing, invalid };
        if (graphics.length) {
          let layer = layers.get(key);
          if (!layer) {
            layer = new GraphicsLayer({ title: `Multi-input ${source.label}: ${kind}`, visible: source.visible !== false });
            layers.set(key, layer);
            if (reviewActive) parkedLayers.set(layer, null); else map.add(layer);
          } else {
            layer.title = `Multi-input ${source.label}: ${kind}`;
            layer.removeAll();
          }
          layer.addMany(graphics);
          current.add(key);
        }
      }
    }
    for (const [key, layer] of layers) if (!current.has(key)) {
      map.remove(layer); layer.destroy?.(); layers.delete(key); parkedLayers.delete(layer);
    }
  }
  function draftFor(source) {
    const kind = source.kind === 'calls' ? 'calls' : 'sites';
    const detected = detectMapping(kind, source.headers);
    return { mapping: Object.fromEntries(keys[source.kind].map(k => [k, detected.fields[k] || ''])),
      zone: displayTimeZone(), dateOrder: '', unit: '', beam: 'full', wkid: '', start: '', end: '',
      manual: { az: '', bw: '', rad: '' }, mappingNotice: detected.message };
  }
  function addSource(kind, file, label, stillCurrent = () => true) {
    if (file.size > 8e6) throw Error('Use a CSV smaller than 8 MB (current application limit).');
    const epoch = inputEpoch;
    return file.text().then(text => {
      if (destroyed || epoch !== inputEpoch || !stillCurrent()) throw Error('Source selection is no longer current.');
      const parsed = parseSourceCsv(text);
      const source = model.add(kind, label || file.name, file.name, parsed);
      source.draft = draftFor(source);
      source.visible = true;
      return source;
    });
  }
  for (const [kind, caption] of [['inventory', 'Add inventory CSV'], ['calls', 'Add call CSV']]) {
    const input = field(fileControls, caption);
    input.type = 'file'; input.accept = '.csv';
    input.onchange = async () => {
      const file = input.files?.[0]; input.value = '';
      if (!file) return;
      try { await addSource(kind, file); draw(); setStatus('Source added locally. Review its label and settings.'); }
      catch (error) { setStatus(`Source not added: ${error.message}`); }
    };
  }
  function updateDraft(source, key, value, group) {
    if (group) source.draft[group][key] = value; else source.draft[key] = value;
    model.change(source.id); drawLayers();
    draw();
    const settings = sourceList.querySelector(`[data-source="${source.id}"] details`);
    if (settings) settings.open = true;
    setStatus('Settings changed; validate this source again. Dependent results were cleared.');
  }
  function selection(parent, caption, selected, options, changed) {
    const select = field(parent, caption, 'select');
    for (const [value, label] of options) {
      const option = add(select, 'option', label); option.value = value; option.selected = value === selected;
    }
    select.onchange = () => changed(select.value);
    return select;
  }
  function configInput(parent, source, caption, key, type = 'text', group) {
    const input = field(parent, caption); input.type = type; input.value = group ? source.draft[group][key] : source.draft[key];
    input.onchange = () => updateDraft(source, key, input.value, group);
    return input;
  }
  function rowDetails(parent, source) {
    const details = add(parent, 'details'), summary = add(details, 'summary', 'Original rows and exceptions');
    summary.setAttribute('aria-label', `Original rows and exceptions for ${source.label}`);
    add(details, 'p', `Columns in order: ${JSON.stringify(source.headers)}`);
    const rows = source.validated ?? source.rows.map(row => ({ ...row, status: 'unresolved', reasons: [] }));
    const page = Math.min(source.rowPage || 0, Math.max(0, Math.ceil(rows.length / 25) - 1));
    for (const row of rows.slice(page * 25, (page + 1) * 25)) {
      const p = add(details, 'p');
      const location = row.startLine === row.endLine ? `line ${row.startLine}` : `lines ${row.startLine}–${row.endLine}`;
      p.textContent = `Record ${row.ordinal} (${location}) · ${row.status}${row.reasons?.length ? ' · ' + row.reasons.join(' ') : ''} · ${JSON.stringify(row.values)}`;
    }
    if (rows.length > 25) {
      add(details, 'p', `Page ${page + 1} of ${Math.ceil(rows.length / 25)}`);
      const navigate = delta => { source.rowPage = page + delta; draw(); const next = sourceList.querySelector(`[data-source="${source.id}"] details:last-child`); if (next) next.open = true; };
      const previous = button(details, 'Previous rows', () => navigate(-1)); previous.disabled = page === 0;
      const next = button(details, 'Next rows', () => navigate(1)); next.disabled = (page + 1) * 25 >= rows.length;
    }
  }
  function resultSummary(source) {
    const c = counts(source);
    const submitted = source.attempt?.submitted;
    return `Input ${c.input} · matched ${c.matched} · unmatched ${c.unmatched} · rejected ${c.rejected} · unresolved ${c.unresolved}. Submitted for latest attempt: ${submitted == null ? 'unknown or not submitted' : submitted}.`;
  }
  function draw() {
    if (destroyed) return;
    sourceList.replaceChildren();
    const all = model.list();
    for (const source of all) {
      const card = add(sourceList, 'section'); card.dataset.source = source.id; card.className = 'enterprise-job';
      add(card, 'h4', `${source.kind === 'calls' ? 'Call source' : 'Inventory'}: ${source.label}`);
      const label = field(card, 'Source label'); label.value = source.label; label.maxLength = 100;
      label.onchange = () => { source.label = label.value.trim() || source.fileName; drawLayers(); draw(); };
      add(card, 'p', `File: ${source.fileName} · ${source.id} · version ${source.version}. Raw rows stay in memory.`);
      const replace = field(card, 'Replace this source CSV'); replace.type = 'file'; replace.accept = '.csv';
      replace.onchange = async () => {
        const file = replace.files?.[0]; replace.value = ''; if (!file) return;
        if (!confirm(`Replace ${source.label}? Its results${source.kind === 'inventory' ? ' and dependent call results' : ''} will be invalidated; other sources are retained.`)) return;
        const version = source.version;
        try {
          await addSource(source.kind, file, source.label, () => model.get(source.id) === source && source.version === version);
          model.remove(source.id); drawLayers(); draw();
          setStatus('Source replaced. Review mappings and any inventory associations again.');
        } catch (error) { setStatus(`Replacement not applied: ${error.message}`); }
      };
      button(card, 'Remove source', () => {
        if (!confirm(`Remove ${source.label}? Its results${source.kind === 'inventory' ? ' and dependent call results' : ''} will be invalidated.`)) return;
        model.remove(source.id); drawLayers(); draw(); setStatus('Source removed locally.');
      });
      const settings = add(card, 'details'), settingsTitle = add(settings, 'summary', 'Mappings and input settings'); settingsTitle.setAttribute('aria-label', `Mappings and input settings for ${source.label}`);
      add(settings, 'p', source.draft.mappingNotice);
      for (const key of keys[source.kind]) selection(settings, mappingFields[source.kind === 'calls' ? 'calls' : 'sites'][key][0], source.draft.mapping[key],
        [['', 'Not used'], ...source.headers.map(h => [h, h])], value => updateDraft(source, key, value, 'mapping'));
      if (source.kind === 'calls') {
        configInput(settings, source, 'Input time zone (IANA)', 'zone');
        selection(settings, 'Numeric date order', source.draft.dateOrder, [['', 'Require unambiguous date'], ['mdy', 'Month/day/year'], ['dmy', 'Day/month/year']], value => updateDraft(source, 'dateOrder', value));
      } else {
        add(settings, 'p', 'Input coordinates are longitude/latitude (WGS 84). Coverage values come from the selected column, with the manual assumption used for blanks.');
        for (const [key, name] of [['az', 'Assumed azimuth'], ['bw', 'Assumed beamwidth'], ['rad', 'Assumed radius']]) configInput(settings, source, name, key, 'number', 'manual');
        selection(settings, 'Beamwidth format', source.draft.beam, [['full', 'Full width'], ['half', 'Half width']], value => updateDraft(source, 'beam', value));
        selection(settings, 'Radius unit', source.draft.unit, [['', 'Select unit'], ...units.map(unit => [unit, unit])], value => updateDraft(source, 'unit', value));
        configInput(settings, source, 'Projected output WKID', 'wkid', 'number');
        configInput(settings, source, 'Effective start date (if known)', 'start', 'date');
        configInput(settings, source, 'Effective end date (if known)', 'end', 'date');
      }
      button(card, 'Validate source', () => {
        try {
          model.validate(source.id, source.draft);
          drawLayers(); draw();
          setStatus('Source validated locally. Review exceptions and assumptions.');
        } catch (error) { setStatus(`Validation failed: ${error.message}`); }
      });
      const validation = add(card, 'p', source.validated ? resultSummary(source) : 'Not validated. ' + resultSummary(source)); validation.dataset.validation = '';
      if (source.kind === 'calls') {
        selection(card, 'Associated inventory', source.inventoryId,
          [['', 'Select inventory'], ...all.filter(s => s.kind === 'inventory').map(s => [s.id, s.label])],
          value => { model.associate(source.id, value); drawLayers(); draw(); });
        const inventory = model.get(source.inventoryId);
        if (!inventory) add(card, 'p', 'Inventory association unresolved; select an inventory before matching.');
        else add(card, 'p', `Associated: ${inventory.label}. Effective dates: ${inventory.config?.start || 'unknown'} to ${inventory.config?.end || 'unknown'}. Confirm applicability before submission.`);
        const run = button(card, 'Run call matching', () => runCalls(source.id));
        run.disabled = !enterprise?.available('calls');
      } else {
        const run = button(card, 'Run tower job', () => runInventory(source.id));
        run.disabled = !enterprise?.available('sites');
      }
      if (source.results) {
        add(card, 'p', `Source-level outputs: ${Object.entries(source.results).map(([k, v]) => `${k}: ${v.features?.length ?? 0}`).join(', ')}. Row lineage is unverified.`);
        for (const [kind, issue] of Object.entries(source.mapDiagnostics ?? {})) {
          const warning = add(card, 'p', `Map display incomplete for ${kind}: ${issue.missing + issue.invalid} of ${issue.total} geometries omitted (${issue.missing} missing, ${issue.invalid} could not be converted or rendered). Valid geometries remain available when their layers are visible; source results are unchanged.`);
          warning.setAttribute('role', 'status');
        }
        const visible = field(card, 'Show source results on map'); visible.type = 'checkbox'; visible.checked = source.visible !== false;
        visible.onchange = () => {
          source.visible = visible.checked;
          for (const [key, layer] of layers) if (key.startsWith(source.id + ':')) layer.visible = visible.checked;
          notify();
        };
        visible.dataset.sourceVisibility = source.id;
      }
      if (source.attempt?.status) add(card, 'p', `Latest job: ${source.attempt.status}. ${source.attempt.message || ''}`);
      if (source.attempt?.retry) button(card, 'Retry result retrieval', () => retry(source.id));
      for (const [kind, stage] of Object.entries(source.attempt?.followOns ?? {})) {
        add(card, 'p', `${jobs[kind].name}: ${stage.status}${stage.message ? ' · ' + stage.message : ''}`);
        if (stage.retry) button(card, `Retry ${kind} result retrieval`, () => retryFollowOn(source.id, kind));
      }
      if (source.attempt?.needsReview && !source.attempt.allowResubmit) button(card, 'Confirm server job checked', () => {
        if (confirm('Have you checked the existing server job and confirmed a new submission is appropriate?')) {
          source.attempt.allowResubmit = true; draw();
        }
      });
      rowDetails(card, source);
    }
    notify();
  }
  function valid(source) {
    if (!source?.validated) throw Error('Validate this source first.');
    return source.validated.filter(row => row.status !== 'rejected');
  }
  function applicable(call, inventory) {
    const { start, end } = inventory.config;
    if (!start && !end) return 'Inventory dates are unknown.';
    const format = new Intl.DateTimeFormat('en-CA', { timeZone: call.config.zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const outside = valid(call).filter(row => {
      const parts = Object.fromEntries(format.formatToParts(row.normalized.ts).map(p => [p.type, p.value]));
      const date = `${parts.year}-${parts.month}-${parts.day}`;
      return (start && date < start) || (end && date > end);
    });
    if (outside.length) throw Error(`${outside.length} event(s) have dates outside the inventory dates when displayed in the call input zone. Inventory date-zone semantics are unverified; association is unresolved.`);
    return start && end ? 'The listed dates cover the valid call dates; verify applicability.' : 'One inventory date boundary is unknown.';
  }
  async function execute(source, snapshot, operation, apply, follow, progress, submissionCount) {
    const update = message => { setStatus(`${source.label}: ${message}`); progress.update('Multi-input job', message); };
    try {
      const result = await operation(update);
      if (!model.current(snapshot)) { setStatus('Source or inventory changed during the job; results were not applied.'); return; }
      source.attempt.submitted = submissionCount;
      await apply(result);
      drawLayers(); draw();
      if (follow && model.current(snapshot)) await follow(update);
      if (model.current(snapshot)) setStatus(`${source.label}: ${source.attempt?.message || 'Operation complete.'} Row identity remains unverified.`);
    } catch (error) {
      if (model.current(snapshot)) {
        const details = error?.diagnostic;
        const terminal = /^esriJob(Failed|Cancelled|Canceled|TimedOut|Deleted)$/.test(details?.status || '');
        const previous = source.attempt;
        source.attempt = { status: details?.stage === 'Result retrieval' ? 'result retrieval incomplete' : details?.status || 'failed or status unknown',
          submitted: submittedRowsAfterFailure(details, submissionCount, previous?.submitted), submissionCount,
          message: error?.message || 'Operation failed.', retry: error?.retry ?? (previous?.snapshot === snapshot ? previous.retry : undefined),
          snapshot, apply, follow, needsReview: !terminal };
        draw();
        setStatus(`${source.label}: ${error?.message || 'Operation failed.'} Check the server job before resubmitting if status is unknown.`);
      } else setStatus('Source or inventory changed; the job result was not applied.');
    } finally { progress.finish('Multi-input job', status.textContent); }
  }
  async function retry(id) {
    const source = model.get(id), attempt = source?.attempt;
    if (!attempt?.retry || !model.current(attempt.snapshot)) { setStatus('The retry is no longer current.'); return; }
    const progress = beginGpProgress();
    if (!progress) { setStatus('Another ArcGIS operation is running.'); return; }
    await execute(source, attempt.snapshot, attempt.retry, attempt.apply, attempt.follow, progress, attempt.submissionCount);
  }
  async function retryFollowOn(id, kind) {
    const source = model.get(id), stage = source?.attempt?.followOns?.[kind], snapshot = stage?.snapshot;
    if (!stage?.retry || !model.current(snapshot)) { setStatus('The retry is no longer current.'); return; }
    const progress = beginGpProgress();
    if (!progress) { setStatus('Another ArcGIS operation is running.'); return; }
    const update = message => { setStatus(`${source.label}: ${message}`); progress.update(jobs[kind].name, message); };
    try {
      const result = await stage.retry(update);
      if (!model.current(snapshot)) { setStatus('Source changed; retrieved output was not applied.'); return; }
      source.results[kind] = result.out_feature_class;
      source.attempt.followOns[kind] = { status: 'complete' };
      drawLayers(); draw(); setStatus(`${source.label}: ${jobs[kind].name} retrieved.`);
    } catch (error) {
      if (model.current(snapshot)) {
        source.attempt.followOns[kind] = { status: 'retrieval incomplete', message: error.message, retry: error.retry, snapshot };
        draw(); setStatus(`${source.label}: ${error.message}`);
      }
    } finally { progress.finish(jobs[kind].name, status.textContent); }
  }
  async function runInventory(id) {
    const source = model.get(id);
    try {
      if (source?.attempt?.needsReview && !source.attempt.allowResubmit) throw Error('Check the existing server job and confirm before submitting again.');
      valid(source);
      const rows = source.validated, params = inventoryParameters(rows, source.config);
      if (!rows.length) throw Error('There are no valid inventory rows.');
      if (!confirm(`Send ${rows.length} validated rows from inventory "${source.label}" to ${config.towerTaskUrl}? Existing results for this inventory and its dependent call sources will be invalidated.`)) return;
      const progress = beginGpProgress();
      if (!progress) throw Error('Another ArcGIS operation is running.');
      const snapshot = model.beginRun(id); drawLayers(); draw();
      await execute(source, snapshot, update => enterprise.run(params, Number(source.config.wkid), update), result => {
        if (!model.applyInventory(snapshot, { sites: result.out_site_feature_class, sector: result.out_sector_feature_class })) throw Error('Inventory changed.');
      }, null, progress, rows.length);
    } catch (error) { setStatus(error.message); }
  }
  async function runCalls(id) {
    const source = model.get(id), inventory = model.get(source?.inventoryId);
    try {
      if (source?.attempt?.needsReview && !source.attempt.allowResubmit) throw Error('Check the existing server job and confirm before submitting again.');
      const rows = valid(source);
      if (!rows.length) throw Error('There are no valid call records to submit.');
      if (!inventory?.validated || !inventory.results?.sites?.features?.length || !inventory.results?.sector?.features?.length)
        throw Error('Select a validated inventory with current tower job results.');
      const applicability = applicable(source, inventory);
      const sets = { sites: inventory.results.sites, sector: inventory.results.sector };
      const params = makeCallParameters(rows.map(row => row.normalized), sets, { hasDestination: !!source.config.mapping.dest });
      const followOns = ['lines', 'tracks', 'time'].filter(kind => enterprise.available(kind));
      const endpoints = followOns.map(kind => config[jobs[kind].url]).join(', ') || 'none';
      if (!confirm(`Send ${rows.length} valid records from "${source.label}" and inventory "${inventory.label}" to ${config.callTaskUrl}? ${applicability} Follow-on services: ${endpoints}. Rejected rows are not sent.`)) return;
      const progress = beginGpProgress();
      if (!progress) throw Error('Another ArcGIS operation is running.');
      const snapshot = model.beginRun(id); drawLayers(); draw();
      const apply = result => {
        if (!model.applyCall(snapshot, { calls: result.out_site_feature_class, callSectors: result.out_sector_feature_class }, rows.length)) throw Error('Source changed.');
      };
      const follow = async update => {
        source.attempt.followOns = {};
        for (const kind of followOns) {
          if (!model.current(snapshot)) return;
          const current = { ...sets, ...source.results };
          if (kind === 'lines' ? !callSectorLineInputs(current).length : !current.calls?.features?.length) {
            source.attempt.followOns[kind] = { status: 'skipped: no eligible inputs' };
            continue;
          }
          try {
            const result = await enterprise.runJob(kind, makeDerivedParameters(kind, current), update);
            if (!model.current(snapshot)) return;
            source.results[kind] = result.out_feature_class;
            source.attempt.followOns[kind] = { status: 'complete' };
            drawLayers(); draw();
          } catch (error) {
            if (model.current(snapshot)) {
              const details = error?.diagnostic;
              const terminal = /^esriJob(Failed|Cancelled|Canceled|TimedOut|Deleted)$/.test(details?.status || '');
              source.attempt.followOns[kind] = { status: details?.stage === 'Result retrieval' ? 'retrieval incomplete' : details?.status || 'failed or status unknown', message: error.message, retry: error.retry, snapshot };
              if (!terminal) source.attempt.needsReview = true;
              source.attempt.message = 'Some follow-on outputs are unavailable. Other current results remain.';
              draw(); setStatus(source.attempt.message);
            }
          }
        }
        if (model.current(snapshot)) draw();
      };
      await execute(source, snapshot, update => enterprise.runJob('calls', params, update), apply, follow, progress, rows.length);
    } catch (error) { setStatus(error.message); }
  }
  const clear = event => {
    if (!event.composedPath().some(el => el?.id === 'clear-session')) return;
    inputEpoch++; model.clear(); clearLayers(); draw(); setStatus('Multi-input sources cleared from this browser session.');
  };
  document.addEventListener('click', clear, true);
  module.onTeardown(() => { destroyed = true; model.clear(); clearLayers(); document.removeEventListener('click', clear, true); root.remove(); });
  module.setController({
    hasVisibleOutputs: () => !reviewActive && [...layers.values()].some(layer => layer.visible),
    reviewActive: () => reviewActive,
    setReviewActive(active) {
      active = !!active;
      if (reviewActive === active) return;
      reviewActive = active;
      if (active) {
        for (const layer of layers.values()) parkedLayers.set(layer, map.layers.indexOf(layer));
        for (const layer of layers.values()) map.remove(layer);
      } else {
        const parked = [...parkedLayers].sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity));
        for (const [layer, index] of parked) {
          if (index === null) map.add(layer);
          else if (index >= 0) map.add(layer, index);
        }
        parkedLayers.clear();
      }
    },
    setSourceVisibility(id, version, visible) {
      const source = model.get(id);
      if (!source || source.version !== version || typeof visible !== 'boolean') return false;
      source.visible = visible;
      for (const [key, layer] of layers) if (key.startsWith(id + ':')) layer.visible = visible;
      const checkbox = [...sourceList.querySelectorAll('[data-source-visibility]')].find(el => el.dataset.sourceVisibility === id);
      if (checkbox) checkbox.checked = visible;
      notify();
      return true;
    },
    // A snapshot is deliberately source-level; no output-to-row mapping is asserted.
    snapshot: () => model.list().map(source => ({
      id: source.id, version: source.version, kind: source.kind, label: source.label,
      inventoryId: source.inventoryId || null, counts: counts(source),
      inventoryVersion: model.get(source.inventoryId)?.version ?? null,
      validated: !!source.validated, lineage: 'unverified', hasResults: !!source.results, visible: source.visible !== false,
      mapDiagnostics: structuredClone(source.mapDiagnostics ?? {})
    })),
    describe: (id, version) => {
      const source = model.get(id);
      if (!source?.validated || source.version !== version) return null;
      return structuredClone({
        id: source.id, version: source.version, kind: source.kind, label: source.label,
        fileName: source.fileName, headers: source.headers, config: source.config,
        inventoryId: source.inventoryId || null, inventoryVersion: model.get(source.inventoryId)?.version ?? null,
        lineage: 'unverified'
      });
    },
    readRows: (id, version) => {
      const source = model.get(id);
      if (!source?.validated || source.version !== version) return null;
      return structuredClone(source.validated.map(row => ({
        sourceId: source.id, sourceVersion: source.version, ordinal: row.ordinal,
        startLine: row.startLine, endLine: row.endLine, values: row.values,
        normalized: row.normalized ?? null, timestamp: row.timestamp ?? null, status: row.status, reasons: row.reasons
      })));
    }
  });
  draw();
}
