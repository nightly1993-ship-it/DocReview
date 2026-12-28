import { WPS_READ_MATCHES } from '../src/wps/origins';

/**
 * Formal extension manifest source for M0–M6. M6 keeps vendor API/login hosts
 * optional: Popup requests only each concrete origin and Background checks it
 * before fetch. The verifier enforces the exact fixed set; fixed <all_urls>
 * remains forbidden.
 */
export const extensionManifest = {
  name: 'DocReview',
  version_name: '2.1.70 试用候选',
  description: '泛微 OA 公文 AI 核稿扩展',
  // Floor of what the build actually needs: static MAIN-world content scripts
  // (Chrome 111) and Vite 8's default JS target (chrome111); also covers
  // sender.documentId / tabs.sendMessage({documentId}) (106) and container
  // queries (105). Older cores refuse to install instead of silently running
  // the reader in the wrong world. Validated up to Chrome 154.
  minimum_chrome_version: '111',
  // Real PNGs at their declared pixel sizes (public/icons/); the toolbar uses
  // these too. The build gate checks each file's actual dimensions.
  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
  permissions: ['storage', 'scripting', 'webNavigation', 'identity'],
  host_permissions: [
    'https://api.deepseek.com/*',
    ...WPS_READ_MATCHES,
  ],
  optional_host_permissions: ['https://*/*', 'http://*/*'],
};
