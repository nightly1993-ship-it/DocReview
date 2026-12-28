import { describe, expect, it } from 'vitest';

import {
  APPROVED_READ_ORIGINS,
  MAX_FRAME_INSTANCE_ID_LENGTH,
  MAX_REQUEST_ID_LENGTH,
  MAX_TEXT_LENGTH,
  createDocumentInvalidated,
  createFinalReadResultFail,
  createFinalReadResultOk,
  createFrameAck,
  createFrameAnnounce,
  createFrameDepart,
  createFrameReadRequest,
  createFrameReadResultFail,
  createFrameReadResultOk,
  createReadRequest,
  isApprovedOrigin,
  isValidFrameInstanceId,
  isValidRequestId,
  parseDocumentInvalidated,
  parseFinalReadResult,
  parseFrameAck,
  parseFrameAnnounce,
  parseFrameDepart,
  parseFrameReadRequest,
  parseFrameReadResult,
  parseReadRequest,
} from '../../src/wps/read-protocol';

describe('read-protocol: identifiers', () => {
  it('validates request ids', () => {
    expect(isValidRequestId('abc-123_XYZ')).toBe(true);
    expect(isValidRequestId('a'.repeat(MAX_REQUEST_ID_LENGTH))).toBe(true);
    expect(isValidRequestId('')).toBe(false);
    expect(isValidRequestId('a b')).toBe(false);
    expect(isValidRequestId('中文')).toBe(false);
    expect(isValidRequestId('a'.repeat(MAX_REQUEST_ID_LENGTH + 1))).toBe(false);
    expect(isValidRequestId(42)).toBe(false);
  });

  it('validates frame instance ids', () => {
    expect(isValidFrameInstanceId('frame-1')).toBe(true);
    expect(isValidFrameInstanceId('a'.repeat(MAX_FRAME_INSTANCE_ID_LENGTH))).toBe(
      true,
    );
    expect(isValidFrameInstanceId('')).toBe(false);
    expect(isValidFrameInstanceId('bad id')).toBe(false);
    expect(isValidFrameInstanceId('a'.repeat(MAX_FRAME_INSTANCE_ID_LENGTH + 1))).toBe(
      false,
    );
    expect(isValidFrameInstanceId(null)).toBe(false);
  });

  it('accepts only the OA origin and the two exact WPS origins', () => {
    expect(APPROVED_READ_ORIGINS).toEqual([
      'http://192.168.1.2:8089',
      'http://192.168.1.7:8089',
      'http://10.20.11.21:65501',
    ]);
    expect(isApprovedOrigin('http://192.168.1.2:8089')).toBe(true);
    expect(isApprovedOrigin('http://192.168.1.7:8089')).toBe(true);
    expect(isApprovedOrigin('http://10.20.11.21:65501')).toBe(true);
    expect(isApprovedOrigin('http://10.20.11.21:65502')).toBe(false);
    expect(isApprovedOrigin('https://10.20.11.21:65501')).toBe(false);
    expect(isApprovedOrigin('http://evil.example:8089')).toBe(false);
    expect(isApprovedOrigin('https://192.168.1.7:8089')).toBe(false);
  });
});

describe('read-protocol: read-request', () => {
  it('accepts a well-formed request', () => {
    expect(parseReadRequest(createReadRequest('req-1', MAX_TEXT_LENGTH))).toEqual(
      createReadRequest('req-1', MAX_TEXT_LENGTH),
    );
  });

  it('rejects wrong ns/version/type', () => {
    const good = createReadRequest('req-1', MAX_TEXT_LENGTH);
    expect(parseReadRequest({ ...good, ns: 'other' })).toBeNull();
    expect(parseReadRequest({ ...good, v: 2 })).toBeNull();
    expect(parseReadRequest({ ...good, type: 'frame-read-request' })).toBeNull();
  });

  it('rejects missing or extra keys', () => {
    const good = createReadRequest('req-1', MAX_TEXT_LENGTH);
    const missing: Record<string, unknown> = { ...good };
    delete missing.requestId;
    expect(parseReadRequest(missing)).toBeNull();
    expect(parseReadRequest({ ...good, extra: 1 })).toBeNull();
  });

  it('rejects a symbol key', () => {
    const withSymbol = createReadRequest(
      'req-1',
      MAX_TEXT_LENGTH,
    ) as unknown as Record<PropertyKey, unknown>;
    withSymbol[Symbol('x')] = 1;
    expect(parseReadRequest(withSymbol)).toBeNull();
  });

  it('rejects invalid requestId and maxTextLength', () => {
    const good = createReadRequest('req-1', MAX_TEXT_LENGTH);
    expect(parseReadRequest({ ...good, requestId: '' })).toBeNull();
    expect(parseReadRequest({ ...good, requestId: 'bad id' })).toBeNull();
    expect(parseReadRequest({ ...good, maxTextLength: 0 })).toBeNull();
    expect(parseReadRequest({ ...good, maxTextLength: -1 })).toBeNull();
    expect(parseReadRequest({ ...good, maxTextLength: 1.5 })).toBeNull();
    expect(
      parseReadRequest({ ...good, maxTextLength: MAX_TEXT_LENGTH + 1 }),
    ).toBeNull();
    expect(parseReadRequest({ ...good, maxTextLength: '100' })).toBeNull();
  });

  it('rejects non-objects', () => {
    expect(parseReadRequest(null)).toBeNull();
    expect(parseReadRequest('text')).toBeNull();
    expect(parseReadRequest([])).toBeNull();
    expect(parseReadRequest(new Date())).toBeNull();
  });

  it('rejects an accessor property without executing the getter', () => {
    let getterCalls = 0;
    const good = createReadRequest('req-1', MAX_TEXT_LENGTH);
    // Replace `ns` with an own accessor so the key-shape snapshot rejects it.
    const withAccessor: Record<string, unknown> = {};
    const keysToCopy = ['v', 'type', 'requestId', 'maxTextLength'] as const;
    for (const key of keysToCopy) {
      withAccessor[key] = good[key];
    }
    Object.defineProperty(withAccessor, 'ns', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'docreview';
      },
    });
    expect(parseReadRequest(withAccessor)).toBeNull();
    expect(getterCalls).toBe(0);
  });

  it('rejects a non-enumerable extra own key', () => {
    const good = createReadRequest('req-1', MAX_TEXT_LENGTH);
    const withHiddenExtra: Record<string, unknown> = { ...good };
    Object.defineProperty(withHiddenExtra, 'hidden', {
      enumerable: false,
      value: 1,
    });
    expect(parseReadRequest(withHiddenExtra)).toBeNull();
  });
});

describe('read-protocol: frame-announce / frame-depart', () => {
  it('accepts well-formed announce and depart', () => {
    expect(parseFrameAnnounce(createFrameAnnounce('frame-1'))).toEqual(
      createFrameAnnounce('frame-1'),
    );
    expect(parseFrameDepart(createFrameDepart('frame-1'))).toEqual(
      createFrameDepart('frame-1'),
    );
  });

  it('rejects cross-typed and malformed announce/depart', () => {
    const announce = createFrameAnnounce('frame-1');
    expect(parseFrameAnnounce({ ...announce, type: 'frame-depart' })).toBeNull();
    expect(parseFrameDepart({ ...announce })).toBeNull();
    expect(parseFrameAnnounce({ ...announce, extra: 1 })).toBeNull();
    expect(parseFrameAnnounce({ ...announce, frameInstanceId: '' })).toBeNull();
    expect(parseFrameDepart({ ...announce, frameInstanceId: '' })).toBeNull();
  });
});

describe('read-protocol: frame-ack', () => {
  it('accepts a well-formed ack', () => {
    expect(parseFrameAck(createFrameAck('frame-1'))).toEqual(
      createFrameAck('frame-1'),
    );
  });

  it('rejects cross-typed and malformed acks', () => {
    const ack = createFrameAck('frame-1');
    expect(parseFrameAck({ ...ack, type: 'frame-announce' })).toBeNull();
    expect(parseFrameAck({ ...ack, extra: 1 })).toBeNull();
    expect(parseFrameAck({ ...ack, frameInstanceId: '' })).toBeNull();
    expect(parseFrameAck({ ...ack, v: 2 })).toBeNull();
  });
});

describe('read-protocol: frame-read-request', () => {
  it('accepts a well-formed frame-read-request', () => {
    const request = createFrameReadRequest('req-1', 'frame-1', MAX_TEXT_LENGTH);
    expect(parseFrameReadRequest(request)).toEqual(request);
  });

  it('accepts a well-formed frame-read-request for any valid instance and rejects bad format/bounds', () => {
    const request = createFrameReadRequest('req-1', 'frame-1', MAX_TEXT_LENGTH);
    // A different instance id is still a well-formed message (the frame that
    // does not own it ignores it); the parser only validates the format.
    expect(
      parseFrameReadRequest({ ...request, frameInstanceId: 'frame-other' }),
    ).toEqual({ ...request, frameInstanceId: 'frame-other' });
    expect(parseFrameReadRequest({ ...request, extra: 1 })).toBeNull();
    expect(
      parseFrameReadRequest({ ...request, maxTextLength: MAX_TEXT_LENGTH + 1 }),
    ).toBeNull();
    expect(parseFrameReadRequest({ ...request, frameInstanceId: '' })).toBeNull();
    expect(parseFrameReadRequest({ ...request, requestId: '' })).toBeNull();
  });
});

describe('read-protocol: frame-read-result', () => {
  it('accepts a valid success result with the full cap length', () => {
    const text = 'a'.repeat(MAX_TEXT_LENGTH);
    const message = createFrameReadResultOk('req-1', 'frame-1', text);
    expect(parseFrameReadResult(message)).toEqual(message);
  });

  it('accepts a valid failure result', () => {
    const message = createFrameReadResultFail('req-1', 'frame-1', 'no-wps-api');
    expect(parseFrameReadResult(message)).toEqual(message);
  });

  it.each(['capacity-exhausted', 'read-limit-exceeded'] as const)('accepts a %s failure result', (code) => {
    const message = createFrameReadResultFail(
      'req-1',
      'frame-1',
      code,
    );
    expect(parseFrameReadResult(message)).toEqual(message);
  });

  it('rejects a success without text, with oversized text, or with errorCode', () => {
    expect(
      parseFrameReadResult({
        ns: 'docreview',
        v: 1,
        type: 'frame-read-result',
        requestId: 'req-1',
        frameInstanceId: 'frame-1',
        ok: true,
      }),
    ).toBeNull();
    expect(
      parseFrameReadResult(
        createFrameReadResultOk('req-1', 'frame-1', 'a'.repeat(MAX_TEXT_LENGTH + 1)),
      ),
    ).toBeNull();
    expect(
      parseFrameReadResult({
        ...createFrameReadResultOk('req-1', 'frame-1', 'test'),
        errorCode: 'unknown',
      }),
    ).toBeNull();
  });

  it('rejects an invalid failure errorCode outright (never coerced to unknown)', () => {
    expect(
      parseFrameReadResult({
        ns: 'docreview',
        v: 1,
        type: 'frame-read-result',
        requestId: 'req-1',
        frameInstanceId: 'frame-1',
        ok: false,
        errorCode: 'not-a-real-code',
      }),
    ).toBeNull();
    // `unknown` is accepted only when a sender explicitly chose it.
    expect(
      parseFrameReadResult(
        createFrameReadResultFail('req-1', 'frame-1', 'unknown'),
      ),
    ).toEqual(createFrameReadResultFail('req-1', 'frame-1', 'unknown'));
  });

  it('rejects a non-boolean ok and invalid instance', () => {
    const good = createFrameReadResultOk('req-1', 'frame-1', 'test');
    expect(parseFrameReadResult({ ...good, ok: 'yes' })).toBeNull();
    expect(
      parseFrameReadResult({ ...good, frameInstanceId: '' }),
    ).toBeNull();
  });
});

describe('read-protocol: final read-result', () => {
  it('accepts an aggregated success', () => {
    const message = createFinalReadResultOk('req-1', 'test\r');
    expect(parseFinalReadResult(message)).toEqual(message);
  });

  it('accepts outcome error codes (timeout, ambiguous, document-changed)', () => {
    for (const code of [
      'timeout',
      'ambiguous-source',
      'document-changed',
      'capacity-exhausted',
      'read-limit-exceeded',
    ] as const) {
      const message = createFinalReadResultFail('req-1', code);
      expect(parseFinalReadResult(message)).toEqual(message);
    }
  });

  it('rejects an invalid final failure code outright (never coerced to unknown)', () => {
    expect(
      parseFinalReadResult({
        ns: 'docreview',
        v: 1,
        type: 'read-result',
        requestId: 'req-1',
        ok: false,
        errorCode: 'not-real',
      }),
    ).toBeNull();
    // `unknown` is accepted only when a sender explicitly chose it.
    expect(
      parseFinalReadResult(createFinalReadResultFail('req-1', 'unknown')),
    ).toEqual(createFinalReadResultFail('req-1', 'unknown'));
  });

  it('rejects success without text and extra keys', () => {
    expect(
      parseFinalReadResult({
        ns: 'docreview',
        v: 1,
        type: 'read-result',
        requestId: 'req-1',
        ok: true,
      }),
    ).toBeNull();
    const good = createFinalReadResultOk('req-1', 'test');
    expect(parseFinalReadResult({ ...good, extra: 1 })).toBeNull();
  });
});

describe('read-protocol: document-invalidated', () => {
  it('accepts the exact signal', () => {
    expect(parseDocumentInvalidated(createDocumentInvalidated())).toEqual(
      createDocumentInvalidated(),
    );
  });

  it('rejects extra keys and other types', () => {
    const message: Record<string, unknown> = { ...createDocumentInvalidated() };
    expect(parseDocumentInvalidated({ ...message, extra: 1 })).toBeNull();
    expect(
      parseDocumentInvalidated({ ...message, type: 'read-result' }),
    ).toBeNull();
  });
});

/**
 * Returns a plain object equal to `message` except that `key` is replaced by
 * an own enumerable getter. The getter increments `getterCalls` when invoked,
 * so parsers that reject accessors without executing them are provable.
 */
function withAccessorKey(
  message: object,
  key: string,
): { value: Record<string, unknown>; getterCalls: () => number } {
  let calls = 0;
  const source = message as Record<string, unknown>;
  const value: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(message)) {
    if (k !== key) value[k] = v;
  }
  Object.defineProperty(value, key, {
    enumerable: true,
    get() {
      calls += 1;
      return source[key];
    },
  });
  return { value, getterCalls: () => calls };
}

describe('read-protocol: strict parse never executes getters', () => {
  const parserCases: Array<{
    name: string;
    parser: (raw: unknown) => unknown;
    messages: Array<() => object>;
  }> = [
    {
      name: 'read-request',
      parser: parseReadRequest,
      messages: [() => createReadRequest('req-1', MAX_TEXT_LENGTH)],
    },
    {
      name: 'frame-announce',
      parser: parseFrameAnnounce,
      messages: [() => createFrameAnnounce('frame-1')],
    },
    {
      name: 'frame-depart',
      parser: parseFrameDepart,
      messages: [() => createFrameDepart('frame-1')],
    },
    {
      name: 'frame-ack',
      parser: parseFrameAck,
      messages: [() => createFrameAck('frame-1')],
    },
    {
      name: 'frame-read-request',
      parser: parseFrameReadRequest,
      messages: [
        () => createFrameReadRequest('req-1', 'frame-1', MAX_TEXT_LENGTH),
      ],
    },
    {
      name: 'frame-read-result (ok)',
      parser: parseFrameReadResult,
      messages: [() => createFrameReadResultOk('req-1', 'frame-1', 'test')],
    },
    {
      name: 'frame-read-result (fail)',
      parser: parseFrameReadResult,
      messages: [
        () => createFrameReadResultFail('req-1', 'frame-1', 'no-wps-api'),
      ],
    },
    {
      name: 'read-result (ok)',
      parser: parseFinalReadResult,
      messages: [() => createFinalReadResultOk('req-1', 'test')],
    },
    {
      name: 'read-result (fail)',
      parser: parseFinalReadResult,
      messages: [() => createFinalReadResultFail('req-1', 'timeout')],
    },
    {
      name: 'document-invalidated',
      parser: parseDocumentInvalidated,
      messages: [() => createDocumentInvalidated()],
    },
  ];

  for (const { name, parser, messages } of parserCases) {
    it(`rejects every accessor key without executing the getter (${name})`, () => {
      for (const make of messages) {
        const message = make();
        for (const key of Object.keys(message)) {
          const { value, getterCalls } = withAccessorKey(message, key);
          expect(parser(value), `${name} with accessor on ${key}`).toBeNull();
          expect(
            getterCalls(),
            `${name} must not execute the ${key} getter`,
          ).toBe(0);
        }
      }
    });
  }

  it('does not read the `ok` discriminator of a union before its shape is verified', () => {
    // A getter on `ok` must be rejected as an accessor before any read, so
    // neither the success nor the failure branch can be reached by reading it.
    const ok = createFrameReadResultOk('req-1', 'frame-1', 'test');
    const { value, getterCalls } = withAccessorKey(ok, 'ok');
    expect(parseFrameReadResult(value)).toBeNull();
    expect(getterCalls()).toBe(0);

    const finalOk = createFinalReadResultOk('req-1', 'test');
    const finalAccessor = withAccessorKey(finalOk, 'ok');
    expect(parseFinalReadResult(finalAccessor.value)).toBeNull();
    expect(finalAccessor.getterCalls()).toBe(0);
  });
});

describe('read-protocol: frame/final result strict shape rejection', () => {
  it('rejects a non-enumerable extra own key on union results', () => {
    const ok = createFrameReadResultOk('req-1', 'frame-1', 'test');
    const withHidden: Record<string, unknown> = { ...ok };
    Object.defineProperty(withHidden, 'hidden', {
      enumerable: false,
      value: 1,
    });
    expect(parseFrameReadResult(withHidden)).toBeNull();

    const finalOk = createFinalReadResultOk('req-1', 'test');
    const finalWithHidden: Record<string, unknown> = { ...finalOk };
    Object.defineProperty(finalWithHidden, 'hidden', {
      enumerable: false,
      value: 1,
    });
    expect(parseFinalReadResult(finalWithHidden)).toBeNull();
  });

  it('rejects a symbol key on union results', () => {
    const ok = createFrameReadResultOk(
      'req-1',
      'frame-1',
      'test',
    ) as unknown as Record<PropertyKey, unknown>;
    ok[Symbol('x')] = 1;
    expect(parseFrameReadResult(ok)).toBeNull();

    const finalOk = createFinalReadResultOk(
      'req-1',
      'test',
    ) as unknown as Record<PropertyKey, unknown>;
    finalOk[Symbol('x')] = 1;
    expect(parseFinalReadResult(finalOk)).toBeNull();
  });

  it('rejects missing keys on union results', () => {
    const ok = createFrameReadResultOk(
      'req-1',
      'frame-1',
      'test',
    ) as unknown as Record<string, unknown>;
    const missingText = { ...ok };
    delete missingText.text;
    expect(parseFrameReadResult(missingText)).toBeNull();

    const fail = createFrameReadResultFail(
      'req-1',
      'frame-1',
      'no-wps-api',
    ) as unknown as Record<string, unknown>;
    const missingCode = { ...fail };
    delete missingCode.errorCode;
    expect(parseFrameReadResult(missingCode)).toBeNull();

    const finalOk = createFinalReadResultOk(
      'req-1',
      'test',
    ) as unknown as Record<string, unknown>;
    const finalMissing = { ...finalOk };
    delete finalMissing.text;
    expect(parseFinalReadResult(finalMissing)).toBeNull();
  });

  it('rejects a same-count message whose key name is unknown (Reflect.ownKeys exact set)', () => {
    // Replacing a key with a different name keeps the key COUNT the same, so
    // this exercises the unknown-key branch of the single Reflect.ownKeys
    // snapshot (count matches but the set of names does not).
    const ok = createFrameReadResultOk(
      'req-1',
      'frame-1',
      'test',
    ) as unknown as Record<string, unknown>;
    const renamed = { ...ok, text: ok.text } as Record<string, unknown>;
    delete renamed.text;
    renamed.tezt = 'test';
    expect(parseFrameReadResult(renamed)).toBeNull();

    const request = createReadRequest(
      'req-1',
      MAX_TEXT_LENGTH,
    ) as unknown as Record<string, unknown>;
    const renamedRequest = { ...request } as Record<string, unknown>;
    delete renamedRequest.maxTextLength;
    renamedRequest.maxTextLenght = MAX_TEXT_LENGTH;
    expect(parseReadRequest(renamedRequest)).toBeNull();
  });
});

describe('read-protocol: single Reflect.ownKeys snapshot per parse', () => {
  /** Wraps `target` in a Proxy that counts `ownKeys` trap invocations. */
  function withCountingOwnKeys<T extends object>(target: T): {
    proxy: T;
    ownKeysCalls: () => number;
  } {
    let calls = 0;
    const proxy = new Proxy(target, {
      ownKeys() {
        calls += 1;
        return Reflect.ownKeys(target);
      },
    });
    return { proxy, ownKeysCalls: () => calls };
  }

  const singleSnapshotCases: Array<{
    name: string;
    parser: (raw: unknown) => unknown;
    make: () => object;
  }> = [
    {
      name: 'read-request',
      parser: parseReadRequest,
      make: () => createReadRequest('req-1', MAX_TEXT_LENGTH),
    },
    {
      name: 'frame-announce',
      parser: parseFrameAnnounce,
      make: () => createFrameAnnounce('frame-1'),
    },
    {
      name: 'frame-read-request',
      parser: parseFrameReadRequest,
      make: () => createFrameReadRequest('req-1', 'frame-1', MAX_TEXT_LENGTH),
    },
    {
      name: 'document-invalidated',
      parser: parseDocumentInvalidated,
      make: () => createDocumentInvalidated(),
    },
  ];

  for (const { name, parser, make } of singleSnapshotCases) {
    it(`snapshots own keys exactly once (${name})`, () => {
      const { proxy, ownKeysCalls } = withCountingOwnKeys(make());
      expect(parser(proxy)).not.toBeNull();
      expect(ownKeysCalls()).toBe(1);
    });
  }

  it('frame-read-result success uses exactly one ownKeys snapshot', () => {
    const message = createFrameReadResultOk('req-1', 'frame-1', 'test');
    const { proxy, ownKeysCalls } = withCountingOwnKeys(message);
    expect(parseFrameReadResult(proxy)).toEqual(message);
    expect(ownKeysCalls()).toBe(1);
  });

  it('frame-read-result failure uses exactly one ownKeys snapshot', () => {
    const message = createFrameReadResultFail('req-1', 'frame-1', 'no-wps-api');
    const { proxy, ownKeysCalls } = withCountingOwnKeys(message);
    expect(parseFrameReadResult(proxy)).toEqual(message);
    expect(ownKeysCalls()).toBe(1);
  });

  it('final read-result success uses exactly one ownKeys snapshot', () => {
    const message = createFinalReadResultOk('req-1', 'test');
    const { proxy, ownKeysCalls } = withCountingOwnKeys(message);
    expect(parseFinalReadResult(proxy)).toEqual(message);
    expect(ownKeysCalls()).toBe(1);
  });

  it('final read-result failure uses exactly one ownKeys snapshot', () => {
    const message = createFinalReadResultFail('req-1', 'timeout');
    const { proxy, ownKeysCalls } = withCountingOwnKeys(message);
    expect(parseFinalReadResult(proxy)).toEqual(message);
    expect(ownKeysCalls()).toBe(1);
  });

  it('a partially invalid union (OK shape, invalid text) uses exactly one ownKeys snapshot', () => {
    const oversized = createFrameReadResultOk(
      'req-1',
      'frame-1',
      'a'.repeat(MAX_TEXT_LENGTH + 1),
    );
    const { proxy, ownKeysCalls } = withCountingOwnKeys(oversized);
    expect(parseFrameReadResult(proxy)).toBeNull();
    expect(ownKeysCalls()).toBe(1);
  });

  it('a partially invalid union (FAIL shape, invalid errorCode) uses exactly one ownKeys snapshot', () => {
    const invalid: Record<string, unknown> = {
      ns: 'docreview',
      v: 1,
      type: 'frame-read-result',
      requestId: 'req-1',
      frameInstanceId: 'frame-1',
      ok: false,
      errorCode: 'not-a-real-code',
    };
    const { proxy, ownKeysCalls } = withCountingOwnKeys(invalid);
    expect(parseFrameReadResult(proxy)).toBeNull();
    expect(ownKeysCalls()).toBe(1);
  });

  it('a final union with an invalid outcome code uses exactly one ownKeys snapshot', () => {
    const invalid: Record<string, unknown> = {
      ns: 'docreview',
      v: 1,
      type: 'read-result',
      requestId: 'req-1',
      ok: false,
      errorCode: 'not-real',
    };
    const { proxy, ownKeysCalls } = withCountingOwnKeys(invalid);
    expect(parseFinalReadResult(proxy)).toBeNull();
    expect(ownKeysCalls()).toBe(1);
  });

  it('a union matching neither shape uses exactly one ownKeys snapshot', () => {
    const neither: Record<string, unknown> = {
      ns: 'docreview',
      v: 1,
      type: 'frame-read-result',
      requestId: 'req-1',
      frameInstanceId: 'frame-1',
      ok: true,
      // missing text -> neither OK nor FAIL shape
    };
    const { proxy, ownKeysCalls } = withCountingOwnKeys(neither);
    expect(parseFrameReadResult(proxy)).toBeNull();
    expect(ownKeysCalls()).toBe(1);
  });

  it('an accessor on a union key is rejected with one ownKeys snapshot and zero getter calls', () => {
    const finalOk = createFinalReadResultOk('req-1', 'test');
    const finalWithAccessor = withAccessorKey(finalOk, 'ok');
    const finalProxy = withCountingOwnKeys(finalWithAccessor.value);
    expect(parseFinalReadResult(finalProxy.proxy)).toBeNull();
    expect(finalProxy.ownKeysCalls()).toBe(1);
    expect(finalWithAccessor.getterCalls()).toBe(0);

    const frameFail = createFrameReadResultFail('req-1', 'frame-1', 'unknown');
    const frameWithAccessor = withAccessorKey(frameFail, 'errorCode');
    const frameProxy = withCountingOwnKeys(frameWithAccessor.value);
    expect(parseFrameReadResult(frameProxy.proxy)).toBeNull();
    expect(frameProxy.ownKeysCalls()).toBe(1);
    expect(frameWithAccessor.getterCalls()).toBe(0);
  });
});
