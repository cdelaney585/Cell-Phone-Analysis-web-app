// Leave these blank on the public fictional-demo site. Values in this file are public.
// For an approved Enterprise deployment, use only an OAuth client ID (never a secret).
export const config = Object.freeze({
  portalUrl: 'https://mcstest538.esri.com/portal/',
  oauthClientId: '75pvXZDiXi4Ob3hw',
  towerTaskUrl: 'https://mcstest538.esri.com/server/rest/services/CellSiteRecordsToFeatureClass/GPServer/Cell%20Site%20Records%20To%20Feature%20Class',
  callTaskUrl: 'https://mcstest538.esri.com/server/rest/services/CellPhoneRecordsToFeatureClass/GPServer/Cell%20Phone%20Records%20To%20Feature%20Class',
  sectorLinesTaskUrl: 'https://mcstest538.esri.com/server/rest/services/GenerateSectorLines/GPServer/Generate%20Sector%20Lines',
  trackSegmentsTaskUrl: 'https://mcstest538.esri.com/server/rest/services/PointsToTrackSegments/GPServer/Points%20To%20Track%20Segments',
  time3dTaskUrl: 'https://mcstest538.esri.com/server/rest/services/FeatureTo3DByTime/GPServer/Feature%20To%203D%20By%20Time' // Full HTTPS GP task URL, including the encoded task name.
});
