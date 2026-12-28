/** Only the OA top page hosts the sidebar. Editor targets are counted across both deployments. */
export const OA_TOP_ORIGIN = 'http://192.168.1.2:8089';
export const APPROVED_WPS_ORIGINS: readonly string[] = [
  'http://192.168.1.7:8089',
  'http://10.20.11.21:65501',
];

export const APPROVED_READ_ORIGINS: readonly string[] = [OA_TOP_ORIGIN, ...APPROVED_WPS_ORIGINS];
export const WPS_READ_MATCHES = APPROVED_READ_ORIGINS.map(origin => `${origin}/*`);
