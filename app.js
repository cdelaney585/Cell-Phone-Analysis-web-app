import { config } from './config.js';
import { captureSessionActions, recordSessionAction } from './modules/session-log.js';
recordSessionAction('Workspace','Session started');
import { DEFAULT_OUTPUT_WKID, jobs, jobOutputNames, readJobResults, optionalOutputDiagnostic, callOptionalOutputLabels } from './modules/gp-workflow.js';
import { JobDiagnostic, arcgisMessages, diagnosticRedactor } from './modules/job-diagnostics.js';

const modules = [
  'cdr-workspace','cdr-layout','cdr-control-fixes',
  'cdr-map-labels','cdr-visual-polish','cdr-local-workspace','cdr-workflow-width',
  'cdr-popup-source-details','cdr-timeline-map-sync',
  'cdr-tower-import-coverage','cdr-coverage-control-visibility','pages-tower-job','pages-derived-jobs','review-analyses','pages-analysis-rail','pages-portal-layers','pages-layer-list','pages-save-session'
];
const startup = document.querySelector('#startup-status');
const workspace = document.querySelector('#workspace');
const controllers = Object.create(null);
const cleanups = [captureSessionActions()];
const authConfigured = Boolean(config.portalUrl && config.oauthClientId);

window.__app = controllers;
window.__esriLayers = Object.create(null);
window.__prowork = {
  module(id) {
    return {
      setController(controller) { controllers[id] = controller; },
      onTeardown(cleanup) { cleanups.push(cleanup); }
    };
  },
  showRegion(region) { return document.querySelector(`#panel-${region} .panel-body`); },
  setCollapsed(region, collapse) {
    const details = document.querySelector(`#panel-${region} > details`);
    if (details) details.open = !collapse;
  }
};

function approvedHttps(raw) {
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Use approved HTTPS URLs without credentials, query strings, or fragments.');
  return url;
}

async function enableEnterprise() {
  const portal = approvedHttps(config.portalUrl);
  const tasks = Object.fromEntries(Object.entries(jobs).flatMap(([kind, spec])=>{
    if (!config[spec.url]) return [];
    const url=approvedHttps(config[spec.url]);
    if (!decodeURIComponent(url.pathname).endsWith(`/GPServer/${spec.name}`)) throw Error(`Invalid task URL for ${spec.name}.`);
    return [[kind,url.href]];
  }));
  const [OAuthInfo, identity, gp, SpatialReference, request] = await $arcgis.import([
    '@arcgis/core/identity/OAuthInfo.js','@arcgis/core/identity/IdentityManager.js',
    '@arcgis/core/rest/geoprocessor.js','@arcgis/core/geometry/SpatialReference.js','@arcgis/core/request.js'
  ]);
  const portalUrl = portal.href.replace(/\/$/, '');
  const sharing = `${portalUrl}/sharing`;
  identity.registerOAuthInfos([new OAuthInfo({ appId:config.oauthClientId, portalUrl, popup:false, flowType:'authorization-code' })]);
  const signIn = document.querySelector('#portal-sign-in');
  signIn.hidden = false;
  let signedIn = false;
  async function refresh() {
    const wasSignedIn=signedIn;
    signedIn = await identity.checkSignInStatus(sharing).then(()=>true,()=>false);
    if(signedIn!==wasSignedIn)recordSessionAction('Portal',signedIn?'Signed in':'Sign-in ended');
    signIn.textContent = signedIn ? 'Signed in to ArcGIS Enterprise' : 'Sign in to ArcGIS Enterprise';
    signIn.disabled = signedIn;
    window.dispatchEvent(new Event('cdr-portal-session-change'));
  }
  signIn.addEventListener('click',async()=>{
    signIn.loading=true;
    try { await identity.getCredential(sharing); await refresh(); }
    catch { signIn.textContent='Retry sign-in';recordSessionAction('Portal','Sign-in not completed'); }
    finally { signIn.loading=false; }
  });
  await refresh();
  document.querySelector('#deployment-label').textContent='ArcGIS Enterprise · Sign in to run server tools';
  let active=false;
  const jobStatus=value=>{
    if(/^esriJob[A-Za-z]+$/.test(value||''))return value;
    const key=String(value??'').replace(/^job-/,'').toLowerCase();
    return {submitted:'esriJobSubmitted',waiting:'esriJobWaiting',executing:'esriJobExecuting',succeeded:'esriJobSucceeded',failed:'esriJobFailed',cancelled:'esriJobCancelled',canceled:'esriJobCanceled','timed-out':'esriJobTimedOut',deleted:'esriJobDeleted'}[key]??null;
  };
  async function exclusive(fn) {
    if (active) throw Error('Wait for the current ArcGIS job to finish.');
    active=true;
    try {return await fn();} finally {active=false;}
  }
  async function requireSignIn() {
    if(!signedIn||!await identity.checkSignInStatus(sharing).then(()=>true,()=>false)) {
      await refresh();throw Error('Sign in to ArcGIS Enterprise before running this tool.');
    }
  }
  async function retrieve(kind,job,redact,results,onStatus,outputs) {
    onStatus(`Job ${job.jobId} complete. Retrieving results…`);
    const {failed}=await readJobResults(kind,tasks[kind],job,request,results,outputs);
    // Return snapshots so a later retry cannot mutate outputs already applied.
    if(!failed.length)return {...results};
    const outputNames=failed.map(([key])=>key);
    const optionalOnly=kind==='calls'&&jobs.calls.outputs.every(key=>Object.hasOwn(results,key))&&
      outputNames.every(key=>Object.hasOwn(callOptionalOutputLabels,key));
    const err=new JobDiagnostic(optionalOnly?`Optional output unavailable: ${outputNames.map(key=>callOptionalOutputLabels[key]).join(', ')}. Retry retrieval without rerunning call matching.`:`Job ${job.jobId} succeeded, but ${outputNames.join(', ')} could not be retrieved.`,{
      tool:jobs[kind].name,stage:'Result retrieval',jobId:job.jobId,status:'esriJobSucceeded',failed:outputNames,
      messages:failed.flatMap(([key,cause])=>{const lines=arcgisMessages(cause,redact);return [`${key}:`,...(lines.length?lines:['No readable response from ArcGIS. Check connectivity, CORS, or whether the result has expired.'])];})
    });
    err.retry=(status,isCurrent)=>exclusive(async()=>{
      await requireSignIn();
      if(isCurrent&&!isCurrent())throw Error('Case inputs changed before result retrieval.');
      return retrieve(kind,job,redact,results,status,outputs);
    });
    if(optionalOnly)return {...results,[optionalOutputDiagnostic]:err};
    throw err;
  }
  async function runJob(kind,parameters,onStatus,isCurrent) {
    if (!tasks[kind]) throw Error('This tool is unavailable on this deployment.');
    return exclusive(async()=>{
      await requireSignIn();
      if(isCurrent&&!isCurrent())throw Error('Case inputs changed before submission. No job was submitted.');
      const redact=diagnosticRedactor(parameters),tool=jobs[kind].name;
      const outputs=jobOutputNames(kind,parameters);
      let job,lastStatus,latestMessages=[];
      // The SDK encodes arrays of objects as GP multivalues, which turns each
      // GPValueTable row into a string. Send the complete table as JSON instead.
      const submission={...parameters};
      for(const key of ['id_fields','additional_id_fields']) {
        if(Array.isArray(submission[key]))submission[key]=JSON.stringify(submission[key]);
      }
      onStatus('Submitting to ArcGIS Server…');
      try {job=await gp.submitJob(tasks[kind],submission);}
      catch(error) {
        throw new JobDiagnostic('No job ID was returned. Check ArcGIS Server before submitting again.',{
          tool,stage:'Submission',messages:arcgisMessages(error,redact)
        });
      }
      if(!job?.jobId)throw new JobDiagnostic('No job ID was returned. Check ArcGIS Server before submitting again.',{tool,stage:'Submission'});
      lastStatus=jobStatus(job.jobStatus);
      onStatus(`Job ${job.jobId} submitted. Waiting for ArcGIS Server…`);
      try {
        await job.waitForJobCompletion({interval:3000,statusCallback:info=>{
          lastStatus=jobStatus(info.jobStatus)||lastStatus;
          latestMessages=[...new Set([...latestMessages,...arcgisMessages({messages:info.messages},redact)])].slice(-60);
          const stage={esriJobSubmitted:'Queued',esriJobWaiting:'Waiting to run',esriJobExecuting:'Processing',esriJobSucceeded:'Processing complete'}[lastStatus]??'Checking job status';
          onStatus(`${stage} · Job ${job.jobId}`);
        }});
      } catch(error) {
        let status=jobStatus(error?.jobInfo?.jobStatus??error?.details?.jobInfo?.jobStatus??error?.details?.raw?.jobStatus??error?.details?.jobStatus??error?.jobStatus) || lastStatus;
        const terminalStatus=/^esriJob(Failed|Cancelled|Canceled|TimedOut|Deleted)$/;
        let finalInfo;
        // The SDK may reject without reporting the terminal status to its callback.
        if(!terminalStatus.test(status||'')) {
          try {
            const {data}=await request(`${tasks[kind]}/jobs/${encodeURIComponent(job.jobId)}`,{query:{f:'json'},responseType:'json',authMode:'auto',timeout:10000});
            finalInfo=data;status=jobStatus(data?.jobStatus)||status;
          } catch { /* Retain what the SDK reported if the server can't be reached. */ }
        }
        if(status==='esriJobSucceeded')return retrieve(kind,job,redact,{},onStatus,outputs);
        const terminal=terminalStatus.test(status||'');
        throw new JobDiagnostic(`Job ${job.jobId}: ${terminal?'ArcGIS reported a processing failure.':'Could not confirm completion. Check the job before submitting again.'}`,{
          tool,stage:terminal?'Processing':'Job status check',jobId:job.jobId,status,
          messages:[...new Set([...latestMessages,...arcgisMessages(job,redact),...arcgisMessages(error,redact),...arcgisMessages(finalInfo,redact)])].slice(-60)
        });
      }
      return retrieve(kind,job,redact,{},onStatus,outputs);
    });
  }
  return {
    portalUrl,isSignedIn:()=>signedIn,
    available:kind=>Boolean(tasks[kind]),
    runJob,
    async run(input,wkid=DEFAULT_OUTPUT_WKID,onStatus,isCurrent) {
      if (!Number.isSafeInteger(wkid) || wkid<=0 || new SpatialReference({wkid}).isGeographic) throw Error('Enter a WKID for a projected coordinate system, such as 3857 for Web Mercator.');
      return runJob('sites',{...input,out_coordinate_system:{wkid}},onStatus,isCurrent);
    }
  };
}

async function start() {
  workspace.hidden = false;
  await customElements.whenDefined('arcgis-map');
  const map = document.querySelector('arcgis-map');
  await map.viewOnReady();
  window.__esriView = map.view;
  window.__esriMap = map.map;
  await Promise.all(['calcite-button','calcite-panel','calcite-dialog','calcite-block','calcite-slider','calcite-select','calcite-input-number'].map(tag=>customElements.whenDefined(tag)));
  let enterprise;
  if(authConfigured){ try{enterprise=await enableEnterprise();}catch{ document.querySelector('#deployment-label').textContent='Fictional demo · Enterprise configuration unavailable';recordSessionAction('Portal','Enterprise configuration unavailable'); } }
  for (const id of modules) {
    const { install } = await import(`./modules/${id}.js`);
    await install(id,{enterprise,authConfigured});
  }
  startup.hidden=true;
}
const timer=setTimeout(()=>{startup.textContent='The map is slow to load. Check access to the ArcGIS SDK and basemap services.';},20000);
start().catch(error=>{startup.hidden=false;startup.textContent='The workspace could not start. Check access to the ArcGIS SDK, then reload.';console.error('Workspace startup failed:',error);}).finally(()=>clearTimeout(timer));
addEventListener('pagehide',event=>{if(!event.persisted)for(const cleanup of cleanups.reverse())try{cleanup();}catch{/* page closing */}});
