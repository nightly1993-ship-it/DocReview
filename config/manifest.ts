/**
 * Formal extension manifest source config. M3b adds the two approved
 * permissions only: `storage` (local key) and the single DeepSeek host.
 * Content scripts and background are declared via WXT entrypoints; the built
 * manifest is re-validated by scripts/verify-build.mjs.
 */
export const extensionManifest = {
  name: 'DocReview',
  description: '泛微 OA 公文 AI 核稿扩展',
  permissions: ['storage', 'scripting', 'webNavigation'],
  host_permissions: [
    'https://api.deepseek.com/*',
    'http://192.168.1.2:8089/*',
    'http://192.168.1.7:8089/*',
  ],
};
