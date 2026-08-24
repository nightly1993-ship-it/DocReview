import { defineConfig } from 'wxt';

import { extensionManifest } from './config/manifest';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: extensionManifest,
});
