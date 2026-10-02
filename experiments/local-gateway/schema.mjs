/**
 * Strict validation of an unknown upstream/model response. This is a faithful
 * port of src/review/gateway/gateway-schema.ts for the standalone Gateway process
 * (which cannot import TypeScript). Keep both files and the M1 contract in
 * sync. Validation errors contain only a path and a code, never model text.
 */

const MAX_VALIDATION_ERRORS = 32;
const MAX_ISSUES = 100;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const RULE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const TOP_LEVEL_KEYS = ['schemaVersion', 'requestId', 'issues'];
const ISSUE_KEYS = ['ruleId', 'originalText', 'suggestedText', 'explanation'];

function isStrictPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isCanonicalArrayIndex(key) {
  const index = Number(key);
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index <= 0xffffffff - 1 &&
    String(index) === key
  );
}

function validateStringField(value, spec) {
  if (typeof value !== 'string') {
    return { error: 'wrong-type' };
  }
  if (value.length < spec.min) {
    return { error: 'too-short' };
  }
  if (value.length > spec.max) {
    return { error: 'too-long' };
  }
  if (spec.forbidCr && value.includes('\r')) {
    return { error: 'contains-cr' };
  }
  if (spec.pattern !== undefined && !spec.pattern.test(value)) {
    return { error: 'invalid-format' };
  }
  return { value };
}

/**
 * True when value is a plain object whose own keys are exactly allowedKeys and
 * are data properties. Never reads any property while checking, so untrusted
 * getters never execute.
 */
function checkStrictObject(value, allowedKeys, requiredKeys, errors, path) {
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
 * Validates an unknown Gateway response. Returns `{ ok: true, value }` with a
 * structural copy, or `{ ok: false, errors }`. The response is treated as
 * untrusted model output and is never logged.
 */
export function validateGatewayResponse(input) {
  const errors = [];

  if (!checkStrictObject(input, TOP_LEVEL_KEYS, TOP_LEVEL_KEYS, errors, '$.response')) {
    return { ok: false, errors: errors.slice(0, MAX_VALIDATION_ERRORS) };
  }

  const response = input;

  if (response.schemaVersion !== 1) {
    errors.push({ path: '$.response.schemaVersion', code: 'wrong-version' });
  }

  const requestIdResult = validateStringField(response.requestId, {
    min: 1,
    max: 64,
    pattern: REQUEST_ID_PATTERN,
    forbidCr: true,
  });
  if (requestIdResult.error !== undefined) {
    errors.push({ path: '$.response.requestId', code: requestIdResult.error });
  }

  if (!Array.isArray(response.issues)) {
    errors.push({ path: '$.response.issues', code: 'wrong-type' });
  } else {
    const issues = response.issues;
    const issuesPath = '$.response.issues';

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
        errors.push({ path: `${issuesPath}.${String(key)}`, code: 'accessor-property' });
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

    const validatedIssues = [];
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
        if (!checkStrictObject(item, ISSUE_KEYS, ISSUE_KEYS, errors, path)) {
          continue;
        }
        const ruleId = validateStringField(item.ruleId, {
          min: 1,
          max: 64,
          pattern: RULE_ID_PATTERN,
          forbidCr: true,
        });
        const originalText = validateStringField(item.originalText, {
          min: 1,
          max: 2048,
          forbidCr: true,
        });
        const suggestedText = validateStringField(item.suggestedText, {
          min: 0,
          max: 2048,
          forbidCr: true,
        });
        const explanation = validateStringField(item.explanation, {
          min: 1,
          max: 4096,
          forbidCr: true,
        });
        if (
          ruleId.error === undefined &&
          originalText.error === undefined &&
          suggestedText.error === undefined &&
          explanation.error === undefined
        ) {
          validatedIssues.push({
            ruleId: ruleId.value,
            originalText: originalText.value,
            suggestedText: suggestedText.value,
            explanation: explanation.value,
          });
        } else {
          if (ruleId.error !== undefined) {
            errors.push({ path: `${path}.ruleId`, code: ruleId.error });
          }
          if (originalText.error !== undefined) {
            errors.push({ path: `${path}.originalText`, code: originalText.error });
          }
          if (suggestedText.error !== undefined) {
            errors.push({ path: `${path}.suggestedText`, code: suggestedText.error });
          }
          if (explanation.error !== undefined) {
            errors.push({ path: `${path}.explanation`, code: explanation.error });
          }
        }
      }
    }

    if (errors.length === 0 && requestIdResult.value !== undefined) {
      return {
        ok: true,
        value: {
          schemaVersion: 1,
          requestId: requestIdResult.value,
          issues: validatedIssues,
        },
      };
    }
  }

  return { ok: false, errors: errors.slice(0, MAX_VALIDATION_ERRORS) };
}
