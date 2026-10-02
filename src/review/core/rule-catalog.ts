/**
 * Injected local controlled rule lookup. The model supplies only a ruleId;
 * title and basis come exclusively from this local catalog. Duplicate local
 * rule ids are rejected while creating the catalog.
 */

import type { RuleId } from '../../domain/review';

export interface ControlledRule {
  ruleId: RuleId;
  title: string;
  basis: string;
}

export type CreateRuleCatalogResult =
  | { ok: true; value: RuleCatalog }
  | { ok: false; error: 'duplicate-rule-id'; ruleId: RuleId };

export class RuleCatalog {
  private constructor(
    private readonly rules: ReadonlyMap<string, Readonly<ControlledRule>>,
  ) {}

  static create(rules: readonly ControlledRule[]): CreateRuleCatalogResult {
    const map = new Map<string, ControlledRule>();
    for (const rule of rules) {
      if (map.has(rule.ruleId)) {
        return { ok: false, error: 'duplicate-rule-id', ruleId: rule.ruleId };
      }
      map.set(rule.ruleId, rule);
    }
    return { ok: true, value: new RuleCatalog(map) };
  }

  /** Lookup key is a plain string supplied by the validated response. */
  get(ruleId: string): Readonly<ControlledRule> | undefined {
    return this.rules.get(ruleId);
  }
}
