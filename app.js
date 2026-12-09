import { config } from './config.js';
import { jobs, readJobResults } from './modules/gp-workflow.js';

const modules = [
  'cdr-workspace','cdr-layout','cdr-quick-start','cdr-control-fixes',
  'cdr-map-labels','cdr-visual-polish','cdr-local-workspace','cdr-workflow-width',
  'cdr-popup-source-details','cdr-local-time-copy','cdr-timeline-map-sync',
  'cdr-tower-import-coverage','cdr-coverage-control-visibility','pages-tower-job','pages-derived-jobs'
];
const startup = document.querySelector('#startup-status');
const workspace = document.querySelector('#workspace');
const controllers = Object.create(null);
const cleanups = [];
const authConfigured = Boolean(config.portalUrl && config.oauthClientId && config.towerTaskUrl);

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
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Use approved HTTPS URLs without credentials or query strings.');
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
    signedIn = await identity.checkSignInStatus(sharing).then(()=>true,()=>false);
    signIn.textContent = signedIn ? 'Signed in to Portal' : 'Sign in to Portal';
    signIn.disabled = signedIn;
  }
  signIn.addEventListener('click',async()=>{
    signIn.loading=true;
    try { await identity.getCredential(sharing); await refresh(); }
    catch { signIn.textContent='Retry Portal sign-in'; }
    finally { signIn.loading=false; }
  });
  await refresh();
  document.querySelector('#deployment-label').textContent='ArcGIS Enterprise · Investigator sign-in required';
  let active=false;
  async function runJob(kind,parameters,onStatus) {
    if (!tasks[kind]) throw Error('This tool is not configured for this deployment.');
    if (active) throw Error('Another ArcGIS job is already running in this tab.');
    active=true;
    let job;
    try {
      if (!signedIn || !await identity.checkSignInStatus(sharing).then(()=>true,()=>false)) {
        await refresh();
        throw Error('Sign in to Portal before running this tool.');
      }
      job=await gp.submitJob(tasks[kind],parameters);
      onStatus(`Job ${job.jobId} submitted. Waiting for ArcGIS Server…`);
      await job.waitForJobCompletion({interval:3000,statusCallback:info=>onStatus(`Job ${job.jobId}: ${info.jobStatus}`)});
      onStatus(`Job ${job.jobId} succeeded. Retrieving results…`);
      return await readJobResults(kind,tasks[kind],job,request);
    } catch (error) {
      if (job?.jobId) {
        const detail=/^ArcGIS (returned|did not)/.test(error?.message||'')?` ${error.message}`:'';
        throw Error(`Job ${job.jobId}: processing or result retrieval did not complete.${detail} Check the server job before retrying.`);
      }
      if(/^Sign in to Portal/.test(error?.message||''))throw error;
      throw Error('No job ID was returned. Check the service URL, task permissions, and CORS before retrying.');
    } finally { active=false; }
  }
  return {
    available:kind=>Boolean(tasks[kind]),
    runJob,
    async run(input,wkid,onStatus) {
      if (!Number.isSafeInteger(wkid) || wkid<=0 || wkid===3857 || new SpatialReference({wkid}).isGeographic) throw Error('Enter an appropriate local projected output WKID (not latitude/longitude or Web Mercator).');
      return runJob('sites',{...input,out_coordinate_system:{wkid}},onStatus);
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
  if(authConfigured){ try{enterprise=await enableEnterprise();}catch{ document.querySelector('#deployment-label').textContent='Fictional demo · Enterprise configuration unavailable'; } }
  for (const id of modules) {
    const { install } = await import(`./modules/${id}.js`);
    await install(id,{enterprise});
  }
  controllers['cdr-workspace'].demo();
  startup.hidden=true;
}
const timer=setTimeout(()=>{startup.textContent='The map is taking longer than expected. Check access to the ArcGIS SDK and basemap services.';},20000);
start().catch(error=>{startup.hidden=false;startup.textContent='The workspace could not start. Reload the page and verify access to the ArcGIS SDK.';console.error('Workspace startup failed:',error);}).finally(()=>clearTimeout(timer));
addEventListener('pagehide',event=>{if(!event.persisted)for(const cleanup of cleanups.reverse())try{cleanup();}catch{/* page closing */}});
