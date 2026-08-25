import { describe, expect, it } from 'vitest';

import { extensionManifest } from '../config/manifest';

describe('formal extension manifest source config', () => {
  it('omits privileged integration declarations from the source config', () => {
    // M2 content scripts are declared via WXT entrypoints, not in the source
    // manifest config. The privileged / broad fields must stay absent here;
    // the built manifest's content_scripts are validated by
    // scripts/verify-build.mjs.
    for (const field of [
      'permissions',
      'host_permissions',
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
