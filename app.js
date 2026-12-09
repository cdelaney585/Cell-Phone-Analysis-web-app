import { config } from './config.js';

const modules = [
  'cdr-workspace','cdr-layout','cdr-quick-start','cdr-control-fixes',
  'cdr-map-labels','cdr-visual-polish','cdr-local-workspace','cdr-workflow-width',
  'cdr-popup-source-details','cdr-local-time-copy','cdr-timeline-map-sync',
  'cdr-tower-import-coverage','cdr-coverage-control-visibility','pages-tower-job'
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

async function enableEnterprise() {
  const portal = new URL(config.portalUrl);
  const task = new URL(config.towerTaskUrl);
  if ([portal,task].some(u=>u.protocol!=='https:' || u.username || u.password || u.search || u.hash) || !/\/GPServer\/Cell Site Records To Feature Class$/i.test(decodeURIComponent(task.pathname))) throw Error('Configure approved HTTPS Portal and tower task URLs.');
  const [OAuthInfo, identity, gp, SpatialReference] = await $arcgis.import([
    '@arcgis/core/identity/OAuthInfo.js','@arcgis/core/identity/IdentityManager.js',
    '@arcgis/core/rest/geoprocessor.js','@arcgis/core/geometry/SpatialReference.js'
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
  return {
    async run(input, wkid, onStatus) {
      if (!signedIn || !await identity.checkSignInStatus(sharing).then(()=>true,()=>false)) { await refresh(); throw Error('Sign in to Portal, then reselect and validate the tower CSV if the page reloads.'); }
      if (!Number.isSafeInteger(wkid) || wkid<=0 || wkid===3857 || new SpatialReference({wkid}).isGeographic) throw Error('Enter an appropriate local projected output WKID (not latitude/longitude or Web Mercator).');
      // The SDK serializes the GPRecordSet, value table, fields and coordinate system objects.
      const job = await gp.submitJob(task.href,{ ...input, out_coordinate_system:{ wkid } });
      onStatus(`Job ${job.jobId} submitted. Waiting for ArcGIS Server…`);
      await job.waitForJobCompletion({interval:3000,statusCallback:info=>onStatus(`Job ${job.jobId}: ${info.jobStatus}`)});
      onStatus('Job succeeded. Retrieving tower points and sectors…');
      const keys=['out_site_feature_class','out_sector_feature_class'];
      const results=await Promise.all(keys.map(key=>job.fetchResultData(key)));
      return Object.fromEntries(results.map((r,i)=>{
        const f = r.value;
        if (!f || f.exceededTransferLimit) throw Error('ArcGIS returned incomplete tower results.');
        return [keys[i], f.toJSON ? f.toJSON() : f];
      }));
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
