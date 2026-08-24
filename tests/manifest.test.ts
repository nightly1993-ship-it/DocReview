import { describe, expect, it } from 'vitest';

import { extensionManifest } from '../config/manifest';

describe('formal extension manifest', () => {
  it('omits privileged integration declarations before M2', () => {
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
