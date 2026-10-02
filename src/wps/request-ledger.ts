/**
 * M2 per-frame request-id ledger. Every frame keeps a fixed-capacity set of the
 * request ids it has seen for its page lifetime. Capacity is never evicted: a
 * replayed old id is always rejected, and once full, new reads are rejected
 * with `capacity-exhausted` instead of forgetting old ids.
 */

/**
 * Fixed page lifetime budget, including reveal and write verification reads.
 * 32 was a read-only prototype budget: a reveal + accept uses at least three.
 * 4096 supports repeated full reviews without evicting replay protection.
 */
export const MAX_TRACKED_REQUEST_IDS = 4096;

export type LedgerRecordResult = 'recorded' | 'duplicate' | 'capacity-exhausted';

export class RequestIdLedger {
  private readonly seen = new Set<string>();

  constructor(private readonly max = MAX_TRACKED_REQUEST_IDS) {}

  get size(): number {
    return this.seen.size;
  }

  get isFull(): boolean {
    return this.seen.size >= this.max;
  }

  /**
   * Records a request id once. Replays of an already-seen id are rejected and
   * never refresh the record; a full ledger rejects new ids.
   */
  record(requestId: string): LedgerRecordResult {
    if (this.seen.has(requestId)) return 'duplicate';
    if (this.seen.size >= this.max) return 'capacity-exhausted';
    this.seen.add(requestId);
    return 'recorded';
  }

  has(requestId: string): boolean {
    return this.seen.has(requestId);
  }
}
