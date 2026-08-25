import { describe, expect, it } from 'vitest';

import { createOfficialRuleCatalog } from '../../src/review/official-rule-catalog';

describe('official rule catalog', () => {
  const catalog = createOfficialRuleCatalog();

  it('exposes the controlled rules with local title and basis', () => {
    const rule = catalog.get('typo-correction');
    expect(rule).toBeDefined();
    expect(rule?.title).toBe('错别字 / 笔误');
    expect(rule?.basis.length).toBeGreaterThan(0);
  });

  it('includes the synthetic-mock test rule and the prompt-steered ids', () => {
    for (const id of [
      'synthetic-mock',
      'redundant-word',
      'punctuation-standard',
      'official-format',
      'number-format',
      'naming-consistency',
    ]) {
      expect(catalog.get(id)).toBeDefined();
    }
  });

  it('returns undefined for an unknown rule id', () => {
    expect(catalog.get('not-a-rule')).toBeUndefined();
  });
});

describe('deepseek allowed rule ids', () => {
  it('aligns the prompt allowlist with the catalog (import check)', async () => {
    const { DEEPSEEK_ALLOWED_RULE_IDS } = await import('../../src/review/deepseek-adapter');
    const catalog = createOfficialRuleCatalog();
    for (const id of DEEPSEEK_ALLOWED_RULE_IDS) {
      expect(catalog.get(id as never)).toBeDefined();
    }
  });
});
