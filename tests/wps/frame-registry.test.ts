import { describe, expect, it } from 'vitest';

import {
  MAX_REGISTRY_FRAMES,
  FrameRegistry,
} from '../../src/wps/frame-registry';

const WPS_ORIGIN = 'http://192.168.1.7:8089';

describe('FrameRegistry', () => {
  it('registers a new source and bumps the epoch', () => {
    const registry = new FrameRegistry();
    const source = {};
    expect(registry.currentEpoch).toBe(0);
    expect(registry.announce(source, 'frame-1', WPS_ORIGIN)).toBe('registered');
    expect(registry.currentEpoch).toBe(1);
    expect(registry.size).toBe(1);
    expect(registry.snapshot()).toEqual([
      { source, instanceId: 'frame-1', origin: WPS_ORIGIN },
    ]);
  });

  it('ignores a duplicate announce for the same source and instance', () => {
    const registry = new FrameRegistry();
    const source = {};
    registry.announce(source, 'frame-1', WPS_ORIGIN);
    expect(registry.announce(source, 'frame-1', WPS_ORIGIN)).toBe('duplicate');
    expect(registry.currentEpoch).toBe(1);
    expect(registry.size).toBe(1);
  });

  it('replaces an existing source when a new instance announces (epoch bump)', () => {
    const registry = new FrameRegistry();
    const source = {};
    registry.announce(source, 'frame-1', WPS_ORIGIN);
    expect(registry.announce(source, 'frame-2', WPS_ORIGIN)).toBe('replaced');
    expect(registry.currentEpoch).toBe(2);
    expect(registry.snapshot()[0]).toEqual({
      source,
      instanceId: 'frame-2',
      origin: WPS_ORIGIN,
    });
  });

  it('departs a registered instance and bumps the epoch', () => {
    const registry = new FrameRegistry();
    const source = {};
    registry.announce(source, 'frame-1', WPS_ORIGIN);
    expect(registry.depart(source, 'frame-1')).toBe('departed');
    expect(registry.currentEpoch).toBe(2);
    expect(registry.size).toBe(0);
    expect(registry.snapshot()).toEqual([]);
  });

  it('ignores depart for an unknown instance (no epoch bump)', () => {
    const registry = new FrameRegistry();
    const source = {};
    registry.announce(source, 'frame-1', WPS_ORIGIN);
    expect(registry.depart(source, 'frame-other')).toBe('duplicate');
    expect(registry.depart({}, 'frame-1')).toBe('duplicate');
    expect(registry.currentEpoch).toBe(1);
  });

  it('rejects an unapproved origin without registering', () => {
    const registry = new FrameRegistry();
    expect(
      registry.announce({}, 'frame-1', 'http://evil.example:8089'),
    ).toBe('rejected-unapproved');
    expect(registry.size).toBe(0);
    expect(registry.currentEpoch).toBe(0);
  });

  it('latches capacity exhaustion on the first rejected new source (no eviction, no revival)', () => {
    const registry = new FrameRegistry(2);
    const first = {};
    const second = {};
    const third = {};
    expect(registry.isCapacityExhausted).toBe(false);
    registry.announce(first, 'frame-1', WPS_ORIGIN); // epoch 1
    registry.announce(second, 'frame-2', WPS_ORIGIN); // epoch 2
    expect(registry.announce(third, 'frame-3', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
    // The first rejection latches permanently and bumps the epoch so a frozen
    // read or a published snapshot observes a registry change.
    expect(registry.isCapacityExhausted).toBe(true);
    expect(registry.currentEpoch).toBe(3);
    expect(registry.size).toBe(2);
    // Existing records survive and remain addressable.
    expect(registry.snapshot().map((e) => e.source)).toEqual([first, second]);
    // A replayed old instance on an existing source is still a duplicate.
    expect(registry.announce(first, 'frame-1', WPS_ORIGIN)).toBe('duplicate');
  });

  it('keeps rejecting every later new source once capacity is latched (no further mutation)', () => {
    const registry = new FrameRegistry(2);
    registry.announce({}, 'frame-1', WPS_ORIGIN);
    registry.announce({}, 'frame-2', WPS_ORIGIN);
    expect(registry.announce({}, 'frame-3', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
    const epochAfterLatch = registry.currentEpoch;
    // Later new sources are rejected without changing state or the epoch, so
    // a rejected frame is never registered or revived.
    expect(registry.announce({}, 'frame-4', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
    expect(registry.announce({}, 'frame-5', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
    expect(registry.isCapacityExhausted).toBe(true);
    expect(registry.currentEpoch).toBe(epochAfterLatch);
    expect(registry.size).toBe(2);
  });

  it('still allows an existing source to replace its instance after the latch (no frame added)', () => {
    const registry = new FrameRegistry(2);
    const first = {};
    registry.announce(first, 'frame-1', WPS_ORIGIN);
    registry.announce({}, 'frame-2', WPS_ORIGIN);
    expect(registry.announce({}, 'frame-3', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
    expect(registry.announce(first, 'frame-1b', WPS_ORIGIN)).toBe('replaced');
    expect(registry.size).toBe(2);
    expect(registry.isCapacityExhausted).toBe(true);
  });

  it('defaults to the configured fixed capacity', () => {
    const registry = new FrameRegistry();
    expect(registry.isFull).toBe(false);
    for (let index = 0; index < MAX_REGISTRY_FRAMES; index += 1) {
      expect(registry.announce({}, `frame-${index}`, WPS_ORIGIN)).toBe(
        'registered',
      );
    }
    expect(registry.isFull).toBe(true);
    expect(registry.announce({}, 'frame-extra', WPS_ORIGIN)).toBe(
      'rejected-capacity',
    );
  });
});
