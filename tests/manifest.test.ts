import { describe, expect, it } from 'vitest';

import { extensionManifest } from '../config/manifest';

describe('formal extension manifest source config', () => {
  it('declares exactly the approved M4 permissions and host', () => {
    expect(extensionManifest.permissions).toEqual([
      'storage',
      'scripting',
      'webNavigation',
      'identity',
    ]);
    expect(extensionManifest.optional_host_permissions).toEqual([
      'https://*/*',
      'http://*/*',
    ]);
    expect(extensionManifest.host_permissions).toEqual([
      'https://api.deepseek.com/*',
      'http://192.168.1.2:8089/*',
      'http://192.168.1.7:8089/*',
      'http://10.20.11.21:65501/*',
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

  it('keeps every new provider/login origin optional and never declares sync storage', () => {
    const fixed = JSON.stringify(extensionManifest.host_permissions);
    expect(fixed).not.toContain('auth.openai.com');
    expect(fixed).not.toContain('auth.x.ai');
    expect(fixed).not.toContain('chatgpt.com');
    expect(fixed).not.toContain('ark.cn-beijing.volces.com');
    expect(JSON.stringify(extensionManifest)).not.toContain('<all_urls>');
    expect(JSON.stringify(extensionManifest)).not.toContain('storage.sync');
  });
});
