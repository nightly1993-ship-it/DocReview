/**
 * Strict validation of an unknown Gateway response. Accepts input only as
 * `unknown`, requires plain objects with exact own data properties, rejects
 * any extra/inherited/accessor/symbol property, and rejects `\r` in text
 * fields. Validation errors contain only a path and an error code, never raw
 * model text.
 */

export interface ValidatedGatewayResponse {
  schemaVersion: 1;
  requestId: string;
  issues: readonly ValidatedGatewayIssue[];
}

export interface ValidatedGatewayIssue {
  ruleId: string;
  originalText: string;
  suggestedText: string;
  explanation: string;
}

export type GatewayValidationResult =
  | { ok: true; value: ValidatedGatewayResponse }
  | { ok: false; errors: readonly ValidationError[] };

export interface ValidationError {
  /** Path and error code only; never includes model-provided text. */
  path: string;
  code: ValidationErrorCode;
}

export type ValidationErrorCode =
  | 'not-object'
  | 'accessor-property'
  | 'symbol-key'
  | 'unknown-key'
  | 'missing-key'
  | 'wrong-type'
  | 'wrong-version'
  | 'sparse-array'
  | 'too-many-issues'
  | 'too-long'
  | 'too-short'
  | 'invalid-format'
  | 'contains-cr';

const MAX_VALIDATION_ERRORS = 32;
export const MAX_ISSUES = 100;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const RULE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

interface StringFieldSpec {
  min: number;
  max: number;
  pattern?: RegExp;
  forbidCr: boolean;
}

const TOP_LEVEL_KEYS: readonly string[] = ['schemaVersion', 'requestId', 'issues'];
const ISSUE_KEYS: readonly string[] = [
  'ruleId',
  'originalText',
  'suggestedText',
  'explanation',
];

function isStrictPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Validates that value is a plain object whose own keys are exactly the
 * contract keys, are data properties, and include every required key.
 * Returns false when value is not a plain object or when any own key is an
 * accessor, symbol, or unknown key. Callers must read field values only after
 * this returns true, so untrusted getters are never executed. A missing
 * required key alone does not fail the guard (reading it yields undefined),
 * but the missing-key error is still recorded.
 */
function checkStrictObject(
  value: unknown,
  path: string,
  allowedKeys: readonly string[],
  requiredKeys: readonly string[],
  errors: ValidationError[],
): value is Record<string, unknown> {
  if (!isStrictPlainObject(value)) {
    errors.push({ path, code: 'not-object' });
    return false;
  }

  let clean = true;
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) {
      continue;
    }
    const keyLabel = typeof key === 'symbol' ? '<symbol>' : key;
    if (!Object.hasOwn(descriptor, 'value')) {
      errors.push({ path: `${path}.${keyLabel}`, code: 'accessor-property' });
      clean = false;
      continue;
    }
    if (typeof key === 'symbol') {
      errors.push({ path: `${path}.${keyLabel}`, code: 'symbol-key' });
      clean = false;
    } else if (!allowedKeys.includes(key)) {
      errors.push({ path: `${path}.${key}`, code: 'unknown-key' });
      clean = false;
    }
  }

  for (const key of requiredKeys) {
    if (!Object.hasOwn(value, key)) {
      errors.push({ path: `${path}.${key}`, code: 'missing-key' });
    }
  }

  return clean;
}

/**
 * True when key is a canonical array index (the decimal string form of an
 * integer in [0, 2^32-2]), e.g. "0", "42". Rejects "01", "1.5", "-1".
 */
function isCanonicalArrayIndex(key: string): boolean {
  const index = Number(key);
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index <= 0xffffffff - 1 &&
    String(index) === key
  );
}

function validateStringField(
  value: unknown,
  path: string,
  spec: StringFieldSpec,
  errors: ValidationError[],
): string | undefined {
  if (typeof value !== 'string') {
    errors.push({ path, code: 'wrong-type' });
    return undefined;
  }
  if (value.length < spec.min) {
    errors.push({ path, code: 'too-short' });
    return undefined;
  }
  if (value.length > spec.max) {
    errors.push({ path, code: 'too-long' });
    return undefined;
  }
  if (spec.forbidCr && value.includes('\r')) {
    errors.push({ path, code: 'contains-cr' });
    return undefined;
  }
  if (spec.pattern !== undefined && !spec.pattern.test(value)) {
    errors.push({ path, code: 'invalid-format' });
    return undefined;
  }
  return value;
}

/**
 * Validates a raw unknown Gateway response. A structurally valid empty issue
 * list is accepted (a review with zero issues may become ready).
 */
export function validateGatewayResponse(
  input: unknown,
): GatewayValidationResult {
  const errors: ValidationError[] = [];

  if (
    !checkStrictObject(input, '$.response', TOP_LEVEL_KEYS, TOP_LEVEL_KEYS, errors)
  ) {
    return { ok: false, errors: errors.slice(0, MAX_VALIDATION_ERRORS) };
  }

  const response = input;

  if (response.schemaVersion !== 1) {
    errors.push({ path: '$.response.schemaVersion', code: 'wrong-version' });
  }

  const requestId = validateStringField(
    response.requestId,
    '$.response.requestId',
    { min: 1, max: 64, pattern: REQUEST_ID_PATTERN, forbidCr: true },
    errors,
  );

  if (!Array.isArray(response.issues)) {
    errors.push({ path: '$.response.issues', code: 'wrong-type' });
  } else {
    const issues = response.issues;
    const issuesPath = '$.response.issues';

    // Strict array validation: require the standard array prototype and only
    // own data properties, permitting exactly `length` plus dense canonical
    // indices. Accessor, symbol, and extra keys are rejected before any
    // element is read, so untrusted element getters never execute.
    let issuesClean = true;
    if (Object.getPrototypeOf(issues) !== Array.prototype) {
      errors.push({ path: issuesPath, code: 'not-object' });
      issuesClean = false;
    }

    for (const key of Reflect.ownKeys(issues)) {
      const descriptor = Object.getOwnPropertyDescriptor(issues, key);
      if (descriptor === undefined) {
        continue;
      }
      if (!Object.hasOwn(descriptor, 'value')) {
        errors.push({
          path: `${issuesPath}.${String(key)}`,
          code: 'accessor-property',
        });
        issuesClean = false;
        continue;
      }
      if (typeof key === 'symbol') {
        errors.push({ path: `${issuesPath}.<symbol>`, code: 'symbol-key' });
        issuesClean = false;
        continue;
      }
      if (key === 'length') {
        continue;
      }
      const index = Number(key);
      if (!isCanonicalArrayIndex(key) || index >= issues.length) {
        errors.push({ path: `${issuesPath}.${key}`, code: 'unknown-key' });
        issuesClean = false;
      }
    }

    if (issues.length > MAX_ISSUES) {
      errors.push({ path: issuesPath, code: 'too-many-issues' });
    }

    const validatedIssues: ValidatedGatewayIssue[] = [];
    if (issuesClean) {
      const iterateCount = Math.min(issues.length, MAX_ISSUES);
      for (let i = 0; i < iterateCount; i++) {
        if (errors.length >= MAX_VALIDATION_ERRORS) {
          break;
        }
        const path = `${issuesPath}[${i}]`;
        if (!Object.hasOwn(issues, i)) {
          errors.push({ path, code: 'sparse-array' });
          continue;
        }
        const item = issues[i];
        if (!checkStrictObject(item, path, ISSUE_KEYS, ISSUE_KEYS, errors)) {
          continue;
        }
        const ruleId = validateStringField(
          item.ruleId,
          `${path}.ruleId`,
          { min: 1, max: 64, pattern: RULE_ID_PATTERN, forbidCr: true },
          errors,
        );
        const originalText = validateStringField(
          item.originalText,
          `${path}.originalText`,
          { min: 1, max: 2048, forbidCr: true },
          errors,
        );
        const suggestedText = validateStringField(
          item.suggestedText,
          `${path}.suggestedText`,
          { min: 0, max: 2048, forbidCr: true },
          errors,
        );
        const explanation = validateStringField(
          item.explanation,
          `${path}.explanation`,
          { min: 1, max: 4096, forbidCr: true },
          errors,
        );
        if (
          ruleId !== undefined &&
          originalText !== undefined &&
          suggestedText !== undefined &&
          explanation !== undefined
        ) {
          validatedIssues.push({
            ruleId,
            originalText,
            suggestedText,
            explanation,
          });
        }
      }
    }

    if (errors.length === 0 && requestId !== undefined) {
      return {
        ok: true,
        value: { schemaVersion: 1, requestId, issues: validatedIssues },
      };
    }
  }

  return { ok: false, errors: errors.slice(0, MAX_VALIDATION_ERRORS) };
}
