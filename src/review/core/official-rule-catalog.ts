/**
 * M3b local controlled rule catalog. The model only supplies a ruleId;
 * title/basis come exclusively from this local catalog (M1 trust boundary).
 * The ids here match the allowed set the DeepSeek prompt steers the model to,
 * so `unknown-rule-id` rejections stay rare while remaining fail-closed.
 */

import type { RuleId } from '../../domain/review';
import { RuleCatalog } from './rule-catalog';

const OFFICIAL_RULES: readonly { ruleId: RuleId; title: string; basis: string }[] = [
  {
    ruleId: 'synthetic-mock' as RuleId,
    title: '合成测试建议',
    basis: '仅用于本地测试验证，不是正式规范依据。',
  },
  {
    ruleId: 'typo-correction' as RuleId,
    title: '错漏字 / 语病',
    basis: '结合上下文检查错漏字及搭配、成分、语序等语病，保持原意并提出修改建议。',
  },
  {
    ruleId: 'redundant-word' as RuleId,
    title: '冗余用词',
    basis: '删减不影响语义的重复或赘余表达。',
  },
  {
    ruleId: 'punctuation-standard' as RuleId,
    title: '标点符号规范',
    basis: '依据 GB/T 15834 标点符号用法检查标点。',
  },
  {
    ruleId: 'official-format' as RuleId,
    title: '公文格式用语',
    basis: '依据 GB/T 9704 公文格式要求核对用语。',
  },
  {
    ruleId: 'number-format' as RuleId,
    title: '数字与日期格式',
    basis: '按公文规范统一数字、日期写法。',
  },
  {
    ruleId: 'naming-consistency' as RuleId,
    title: '表述一致性',
    basis: '同一概念在全文中应保持统一表述。',
  },
];

/** Rule ids the review prompt steers every model to emit (shared, not DeepSeek-only). */
export const OFFICIAL_RULE_IDS: readonly string[] = OFFICIAL_RULES.map(
  (rule) => rule.ruleId,
);

/** Builds the official catalog. Fixed list so duplicate ids are impossible. */
export function createOfficialRuleCatalog(): RuleCatalog {
  const result = RuleCatalog.create(OFFICIAL_RULES);
  if (!result.ok) {
    throw new Error(`duplicate official rule id: ${result.ruleId}`);
  }
  return result.value;
}
