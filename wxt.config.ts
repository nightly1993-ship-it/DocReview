import { defineConfig } from 'wxt';

import { extensionManifest } from './config/manifest';
import extensionKey from './config/extension-key.json';

/**
 * ① Fixed extension ID: the manifest `key` (public key, committed) makes the
 * ID `eggpallcomdofimbkpkcfghieabkeold` regardless of the folder path. The
 * private key stays in the git-ignored .keys/ folder. See
 * docs/pilot/fixed-id-migration.md.
 */
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: { ...extensionManifest, key: extensionKey.publicKey },
  vite: () => ({
    // WXT 0.21 runs `wxt build` without NODE_ENV=production, so Vite 8 leaves
    // oxc.jsx.development on (emitting dev JSX `jsxDEV` + absolute fileName
    // metadata). The sidebar content script must ship production JSX
    // (`jsx`/`jsxs`) — see scripts/production-jsx-gate.mjs.
    oxc: {
      jsx: {
        development: false,
      },
    },
  }),
});
