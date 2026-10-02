import { describe, expect, it } from 'vitest';

import type { RuleId } from '../../../src/domain/review';
import { RuleCatalog } from '../../../src/review/core/rule-catalog';

const rule = {
  ruleId: 'grammar.comma' as RuleId,
  title: '逗号',
  basis: 'GB/T 15834',
};

describe('RuleCatalog', () => {
  it('looks up a controlled rule and returns title and basis unchanged', () => {
    const result = RuleCatalog.create([rule]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const found = result.value.get('grammar.comma');
      expect(found).toEqual({
        ruleId: 'grammar.comma',
        title: '逗号',
        basis: 'GB/T 15834',
      });
    }
  });

  it('rejects duplicate rule ids while creating the catalog', () => {
    const result = RuleCatalog.create([rule, { ...rule, title: '其他' }]);
    expect(result).toEqual({
      ok: false,
      error: 'duplicate-rule-id',
      ruleId: 'grammar.comma',
    });
  });

  it('returns undefined for unknown rule ids', () => {
    const result = RuleCatalog.create([rule]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.get('not-in-catalog')).toBeUndefined();
    }
  });
});
