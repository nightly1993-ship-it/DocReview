import { describe, expect, it } from 'vitest';

import { ReadAggregator } from '../../src/wps/read-aggregator';

const OA_ORIGIN = 'http://192.168.1.2:8089';
const WPS_ORIGIN = 'http://192.168.1.7:8089';

function localSource(): object {
  return {};
}

describe('ReadAggregator', () => {
  it.each(['read-limit-exceeded', 'capacity-exhausted'] as const)('preserves %s even when another branch returns text', (errorCode) => {
    const aggregator = new ReadAggregator();
    const a = localSource();
    const b = localSource();
    aggregator.start('req-1', 0, [
      { source: a, instanceId: 'a', origin: OA_ORIGIN },
      { source: b, instanceId: 'b', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({ source: a, instanceId: 'a', origin: OA_ORIGIN, requestId: 'req-1', ok: true, text: '合成正文' });
    aggregator.receive({ source: b, instanceId: 'b', origin: WPS_ORIGIN, requestId: 'req-1', ok: false, errorCode });
    expect(aggregator.settleWhenComplete()).toEqual({ status: 'failed', errorCode });
  });

  it('becomes ready when the only branch completes with a success', () => {
    const aggregator = new ReadAggregator();
    const self = localSource();
    aggregator.start('req-1', 3, [
      { source: self, instanceId: 'frame-top', origin: OA_ORIGIN },
    ]);
    expect(
      aggregator.receive({
        source: self,
        origin: OA_ORIGIN,
        instanceId: 'frame-top',
        requestId: 'req-1',
        ok: true,
        text: 'test\r',
      }),
    ).toBe(true);
    expect(aggregator.isComplete).toBe(true);
    expect(aggregator.settleWhenComplete()).toEqual({
      status: 'ready',
      text: 'test\r',
    });
  });

  it('stays incomplete until every snapshot branch completes', () => {
    const aggregator = new ReadAggregator();
    const self = localSource();
    const wps = localSource();
    aggregator.start('req-1', 3, [
      { source: self, instanceId: 'frame-top', origin: OA_ORIGIN },
      { source: wps, instanceId: 'frame-wps', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({
      source: self,
      origin: OA_ORIGIN,
      instanceId: 'frame-top',
      requestId: 'req-1',
      ok: false,
      errorCode: 'no-wps-api',
    });
    expect(aggregator.isComplete).toBe(false);
    expect(aggregator.pendingBranchCount).toBe(1);
    expect(aggregator.settleWhenComplete()).toBeNull();
  });

  it('fails with ambiguous-source when two snapshot branches both succeed', () => {
    const aggregator = new ReadAggregator();
    const a = localSource();
    const b = localSource();
    aggregator.start('req-1', 3, [
      { source: a, instanceId: 'f-a', origin: WPS_ORIGIN },
      { source: b, instanceId: 'f-b', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({
      source: a,
      origin: WPS_ORIGIN,
      instanceId: 'f-a',
      requestId: 'req-1',
      ok: true,
      text: 'first\r',
    });
    aggregator.receive({
      source: b,
      origin: WPS_ORIGIN,
      instanceId: 'f-b',
      requestId: 'req-1',
      ok: true,
      text: 'second\r',
    });
    expect(aggregator.isComplete).toBe(true);
    expect(aggregator.settleWhenComplete()).toEqual({
      status: 'failed',
      errorCode: 'ambiguous-source',
    });
  });

  it('reports the first failure when zero branches succeed', () => {
    const aggregator = new ReadAggregator();
    const a = localSource();
    const b = localSource();
    aggregator.start('req-1', 3, [
      { source: a, instanceId: 'f-a', origin: WPS_ORIGIN },
      { source: b, instanceId: 'f-b', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({
      source: a,
      origin: WPS_ORIGIN,
      instanceId: 'f-a',
      requestId: 'req-1',
      ok: false,
      errorCode: 'no-wps-api',
    });
    aggregator.receive({
      source: b,
      origin: WPS_ORIGIN,
      instanceId: 'f-b',
      requestId: 'req-1',
      ok: false,
      errorCode: 'api-unsupported',
    });
    expect(aggregator.settleWhenComplete()).toEqual({
      status: 'failed',
      errorCode: 'no-wps-api',
    });
  });

  it('accepts only the first result for each branch', () => {
    const aggregator = new ReadAggregator();
    const wps = localSource();
    aggregator.start('req-1', 3, [
      { source: wps, instanceId: 'frame-wps', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({
      source: wps,
      origin: WPS_ORIGIN,
      instanceId: 'frame-wps',
      requestId: 'req-1',
      ok: true,
      text: 'first\r',
    });
    expect(
      aggregator.receive({
        source: wps,
        origin: WPS_ORIGIN,
        instanceId: 'frame-wps',
        requestId: 'req-1',
        ok: true,
        text: 'second\r',
      }),
    ).toBe(false);
    expect(aggregator.settleWhenComplete()).toEqual({
      status: 'ready',
      text: 'first\r',
    });
  });

  it('ignores results with the wrong source, origin, instance, or requestId', () => {
    const aggregator = new ReadAggregator();
    const wps = localSource();
    const foreign = localSource();
    aggregator.start('req-1', 3, [
      { source: wps, instanceId: 'frame-wps', origin: WPS_ORIGIN },
    ]);
    expect(
      aggregator.receive({
        source: foreign,
        origin: WPS_ORIGIN,
        instanceId: 'frame-wps',
        requestId: 'req-1',
        ok: true,
        text: 'foreign-source\r',
      }),
    ).toBe(false);
    expect(
      aggregator.receive({
        source: wps,
        origin: OA_ORIGIN,
        instanceId: 'frame-wps',
        requestId: 'req-1',
        ok: true,
        text: 'wrong-origin\r',
      }),
    ).toBe(false);
    expect(
      aggregator.receive({
        source: wps,
        origin: WPS_ORIGIN,
        instanceId: 'frame-other',
        requestId: 'req-1',
        ok: true,
        text: 'wrong-instance\r',
      }),
    ).toBe(false);
    expect(
      aggregator.receive({
        source: wps,
        origin: WPS_ORIGIN,
        instanceId: 'frame-wps',
        requestId: 'req-2',
        ok: true,
        text: 'wrong-request\r',
      }),
    ).toBe(false);
    expect(aggregator.isComplete).toBe(false);
  });

  it('settling at the deadline with a pending branch forces timeout even with a success', () => {
    const aggregator = new ReadAggregator();
    const self = localSource();
    const wps = localSource();
    aggregator.start('req-1', 3, [
      { source: self, instanceId: 'frame-top', origin: OA_ORIGIN },
      { source: wps, instanceId: 'frame-wps', origin: WPS_ORIGIN },
    ]);
    // One branch succeeds, the other never completes.
    aggregator.receive({
      source: wps,
      origin: WPS_ORIGIN,
      instanceId: 'frame-wps',
      requestId: 'req-1',
      ok: true,
      text: 'test\r',
    });
    expect(aggregator.settleAtDeadline()).toEqual({
      status: 'failed',
      errorCode: 'timeout',
    });
  });

  it('settling at the deadline aggregates when every branch completed', () => {
    const aggregator = new ReadAggregator();
    const self = localSource();
    const wps = localSource();
    aggregator.start('req-1', 3, [
      { source: self, instanceId: 'frame-top', origin: OA_ORIGIN },
      { source: wps, instanceId: 'frame-wps', origin: WPS_ORIGIN },
    ]);
    aggregator.receive({
      source: self,
      origin: OA_ORIGIN,
      instanceId: 'frame-top',
      requestId: 'req-1',
      ok: false,
      errorCode: 'no-wps-api',
    });
    aggregator.receive({
      source: wps,
      origin: WPS_ORIGIN,
      instanceId: 'frame-wps',
      requestId: 'req-1',
      ok: true,
      text: 'test\r',
    });
    expect(aggregator.settleAtDeadline()).toEqual({
      status: 'ready',
      text: 'test\r',
    });
  });

  it('is inactive after settling and clears state', () => {
    const aggregator = new ReadAggregator();
    const wps = localSource();
    expect(aggregator.isActive).toBe(false);
    aggregator.start('req-1', 3, [
      { source: wps, instanceId: 'f-wps', origin: WPS_ORIGIN },
    ]);
    expect(aggregator.isActive).toBe(true);
    aggregator.receive({
      source: wps,
      origin: WPS_ORIGIN,
      instanceId: 'f-wps',
      requestId: 'req-1',
      ok: true,
      text: 'test\r',
    });
    aggregator.settleWhenComplete();
    expect(aggregator.isActive).toBe(false);
    expect(aggregator.frozenEpoch).toBeNull();
    // A late result after settling is ignored.
    expect(
      aggregator.receive({
        source: wps,
        origin: WPS_ORIGIN,
        instanceId: 'f-wps',
        requestId: 'req-1',
        ok: true,
        text: 'late\r',
      }),
    ).toBe(false);
  });
});
