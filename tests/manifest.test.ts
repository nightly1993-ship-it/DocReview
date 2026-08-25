import { describe, expect, it } from 'vitest';

import { extensionManifest } from '../config/manifest';

describe('formal extension manifest source config', () => {
  it('declares exactly the approved M4 permissions and host', () => {
    expect(extensionManifest.permissions).toEqual([
      'storage',
      'scripting',
      'webNavigation',
    ]);
    expect(extensionManifest.host_permissions).toEqual([
      'https://api.deepseek.com/*',
      'http://192.168.1.2:8089/*',
      'http://192.168.1.7:8089/*',
    ]);
  });

  it('omits content scripts, background, and web-accessible resources from the source config', () => {
    // Content scripts and background are declared via WXT entrypoints; the
    // built manifest's content_scripts and background are validated by
    // scripts/verify-build.mjs.
    for (const field of [
      'content_scripts',
      'background',
      'web_accessible_resources',
    ]) {
      expect(extensionManifest).not.toHaveProperty(field);
    }
  });

  it('does not contain the isolated probe wildcard', () => {
    expect(JSON.stringify(extensionManifest)).not.toContain('<all_urls>');
  });
});
