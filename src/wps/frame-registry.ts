/**
 * M2 flat frame registry (top MAIN frame). Each approved MAIN frame announces
 * itself directly to `window.top`; the top keeps a fixed-capacity registry keyed
 * by the frame's WindowProxy. New source, new instance for an existing source,
 * or departing all bump the registry epoch so the top can invalidate active
 * reads and published snapshots (user-approved lifecycle boundary).
 *
 * The registry is pure and testable: it never touches windows, storage,
 * network, or logs. Capacity is fixed; when full, a new source is rejected
 * rather than evicting an existing record (no revival of old frames).
 */

import { APPROVED_READ_ORIGINS } from './read-protocol';

/**
 * Fixed registry capacity. The OA page exposes ~22 frames; 64 leaves ample
 * headroom while keeping the map bounded. Once full, the registry latches
 * `capacityExhausted` permanently (no eviction, no revival of old frames).
 */
export const MAX_REGISTRY_FRAMES = 64;

export interface FrameEntry {
  /** The frame's WindowProxy (or the top window for the local branch). */
  source: object;
  instanceId: string;
  origin: string;
}

export type RegistryChange =
  | 'registered'
  | 'replaced'
  | 'departed'
  | 'duplicate'
  | 'rejected-capacity'
  | 'rejected-unapproved';

export class FrameRegistry {
  private readonly entries = new Map<object, FrameEntry>();
  private epoch = 0;
  private capacityExhausted = false;

  constructor(
    private readonly max = MAX_REGISTRY_FRAMES,
    private readonly approvedOrigins: readonly string[] = APPROVED_READ_ORIGINS,
  ) {}

  get currentEpoch(): number {
    return this.epoch;
  }

  get size(): number {
    return this.entries.size;
  }

  get isFull(): boolean {
    return this.entries.size >= this.max;
  }

  /**
   * True once a new source was rejected for capacity. This latches for the
   * whole page lifetime: the registry can no longer prove it tracks every
   * frame, so no later aggregation may be trusted until a page refresh.
   */
  get isCapacityExhausted(): boolean {
    return this.capacityExhausted;
  }

  /**
   * Registers (or replaces) a frame instance. A duplicate announce for the
   * same source and instance id is ignored; a new instance id for an existing
   * source replaces it and bumps the epoch; an unapproved origin is rejected.
   * The first time a new source is rejected for capacity, the registry latches
   * `capacityExhausted` and bumps the epoch; every later new source is then
   * rejected without further mutation (old frames never revive).
   */
  announce(source: object, instanceId: string, origin: string): RegistryChange {
    if (!this.approvedOrigins.includes(origin)) return 'rejected-unapproved';
    const existing = this.entries.get(source);
    if (existing !== undefined) {
      if (existing.instanceId === instanceId) return 'duplicate';
      // A new instance of an already-registered source replaces it; this adds
      // no frame, so it stays safe even after capacity exhaustion.
      this.entries.set(source, { source, instanceId, origin });
      this.epoch += 1;
      return 'replaced';
    }
    if (this.capacityExhausted) return 'rejected-capacity';
    if (this.entries.size >= this.max) {
      // Latch permanently: a frame was omitted, so no aggregation is trusted.
      this.capacityExhausted = true;
      this.epoch += 1;
      return 'rejected-capacity';
    }
    this.entries.set(source, { source, instanceId, origin });
    this.epoch += 1;
    return 'registered';
  }

  /** Removes a frame instance on pagehide. Ignored when unknown. */
  depart(source: object, instanceId: string): RegistryChange {
    const existing = this.entries.get(source);
    if (existing === undefined || existing.instanceId !== instanceId) {
      return 'duplicate';
    }
    this.entries.delete(source);
    this.epoch += 1;
    return 'departed';
  }

  /** Ordered snapshot of the currently registered frame entries. */
  snapshot(): readonly FrameEntry[] {
    return [...this.entries.values()];
  }
}
