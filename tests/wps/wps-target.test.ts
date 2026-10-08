import { describe, expect, it } from 'vitest';
import { compareWpsTargets, isWpsTarget, wpsTargetOf } from '../../src/wps/wps-target';

describe('WPS editor document identity', () => {
  const URL_A = 'http://192.168.1.7:8089/weboffice/synthetic-a';

  it('combines the documentId with a digest of the address, never the address itself', () => {
    const target = wpsTargetOf('SYNTHETICDOC0001', URL_A);
    expect(target).toMatch(/^SYNTHETICDOC0001:[0-9a-f]{8}$/u);
    expect(target).not.toContain('weboffice');
    expect(isWpsTarget(target)).toBe(true);
    expect(wpsTargetOf('SYNTHETICDOC0001', URL_A)).toBe(target);
  });

  it('changes with a new document or a different file, but not with an in-page anchor', () => {
    const target = wpsTargetOf('SYNTHETICDOC0001', URL_A);
    expect(wpsTargetOf('SYNTHETICDOC0002', URL_A)).not.toBe(target);
    expect(wpsTargetOf('SYNTHETICDOC0001', `${URL_A}?file=2`)).not.toBe(target);
    expect(wpsTargetOf('SYNTHETICDOC0001', `${URL_A}#section-2`)).toBe(target);
  });

  it.each([undefined, null, 4, '', 'short', 'has space here', `${'A'.repeat(129)}`])(
    'has no identity without a usable documentId (%s)', (documentId) => {
      expect(wpsTargetOf(documentId, URL_A)).toBeUndefined();
    });

  it('lets only an identical, well-formed identity proceed', () => {
    const target = wpsTargetOf('SYNTHETICDOC0001', URL_A)!;
    expect(compareWpsTargets(target, target)).toBe('same');
    expect(compareWpsTargets(target, wpsTargetOf('SYNTHETICDOC0002', URL_A))).toBe('changed');
    expect(compareWpsTargets(null, target)).toBe('unknown');
    expect(compareWpsTargets(target, undefined)).toBe('unknown');
    expect(compareWpsTargets('http://192.168.1.7:8089/doc', 'http://192.168.1.7:8089/doc')).toBe('unknown');
  });
});
