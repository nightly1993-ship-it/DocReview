import { describe, expect, it } from 'vitest';

import key from '../config/extension-key.json';
import raw from '../config/extension-key.json?raw';

describe('① fixed extension ID key material', () => {
  it('documents the extension ID Chrome derives from the committed public key', async () => {
    const der = Uint8Array.from(atob(key.publicKey), (c) => c.charCodeAt(0));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', der));
    const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const id = [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
    expect(id).toBe(key.extensionId);
  });

  it('commits only a public key (no private key material)', () => {
    expect(raw).not.toMatch(/PRIVATE KEY/u);
    expect(key.publicKey).toMatch(/^MIIBIjAN[A-Za-z0-9+/]+=*$/u);
  });
});
