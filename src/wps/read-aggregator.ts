/**
 * M2 read aggregation state machine (top MAIN frame). After the registration
 * quiet period, the top freezes a registry snapshot and records one branch per
 * registered frame plus the local top-frame branch. Only the first matching
 * result for each branch is accepted; aggregation happens only when every
 * branch has completed.
 *
 * Decision rules (fail closed):
 * - exactly one success -> ready;
 * - more than one success -> `ambiguous-source` (never picks one);
 * - zero successes -> first recorded failure code (a controlled failure);
 * - settling at the deadline with any branch still pending -> `timeout`, even
 *   if a success was already recorded (never `ready` with an incomplete
 *   branch set).
 *
 * The aggregator is pure and testable: it never touches windows, timers,
 * storage, network, or logs. The coordinator is responsible for detecting a
 * registry-epoch change during a frozen read (fails with `document-changed`).
 */

import type { ReadOutcomeErrorCode } from './read-protocol';

export type ReadOutcome =
  | { status: 'ready'; text: string }
  | { status: 'failed'; errorCode: ReadOutcomeErrorCode };

export interface ReadBranchSeed {
  source: object;
  instanceId: string;
  origin: string;
}

export interface ReadBranch extends ReadBranchSeed {
  completed: boolean;
  ok: boolean;
  text: string | null;
  errorCode: ReadOutcomeErrorCode | null;
}

export interface ReceiveParams {
  source: object;
  origin: string;
  instanceId: string;
  requestId: string;
  ok: boolean;
  text?: string;
  errorCode?: ReadOutcomeErrorCode;
}

export class ReadAggregator {
  private requestId: string | null = null;
  private epoch: number | null = null;
  private branches: ReadBranch[] = [];
  private active = false;

  get isActive(): boolean {
    return this.active;
  }

  /** The registry epoch frozen when this read's snapshot was captured. */
  get frozenEpoch(): number | null {
    return this.epoch;
  }

  get isComplete(): boolean {
    return (
      this.active &&
      this.branches.length > 0 &&
      this.branches.every((branch) => branch.completed)
    );
  }

  get pendingBranchCount(): number {
    if (!this.active) return 0;
    return this.branches.filter((branch) => !branch.completed).length;
  }

  /** Starts a fresh collection over the frozen snapshot branches. */
  start(requestId: string, epoch: number, seeds: readonly ReadBranchSeed[]): void {
    this.requestId = requestId;
    this.epoch = epoch;
    this.branches = seeds.map((seed) => ({
      source: seed.source,
      instanceId: seed.instanceId,
      origin: seed.origin,
      completed: false,
      ok: false,
      text: null,
      errorCode: null,
    }));
    this.active = true;
  }

  clear(): void {
    this.active = false;
    this.requestId = null;
    this.epoch = null;
    this.branches = [];
  }

  /**
   * Accepts the first matching result for a snapshot branch. A result is
   * accepted only when it matches the active request id, a snapshot source,
   * that source's recorded origin and instance id, and the branch is not
   * already completed (duplicates and foreign results are ignored).
   */
  receive(params: ReceiveParams): boolean {
    if (!this.active || this.requestId === null) return false;
    if (params.requestId !== this.requestId) return false;
    const branch = this.branches.find((candidate) => candidate.source === params.source);
    if (branch === undefined) return false;
    if (branch.origin !== params.origin) return false;
    if (branch.instanceId !== params.instanceId) return false;
    if (branch.completed) return false;
    branch.completed = true;
    branch.ok = params.ok;
    branch.text = params.ok && typeof params.text === 'string' ? params.text : null;
    branch.errorCode = params.ok ? null : (params.errorCode ?? 'unknown');
    return true;
  }

  private aggregate(): ReadOutcome {
    // A capacity rejection is an unread branch, not evidence of no editor.
    // Never choose another branch while this one's source is unverified.
    const capacity = this.branches.find((branch) =>
      !branch.ok && (branch.errorCode === 'read-limit-exceeded' || branch.errorCode === 'capacity-exhausted'),
    );
    if (capacity?.errorCode !== null && capacity?.errorCode !== undefined) {
      return { status: 'failed', errorCode: capacity.errorCode };
    }
    const successes = this.branches.filter((branch) => branch.ok);
    if (successes.length === 1) {
      const text = successes[0]!.text;
      if (text === null) return { status: 'failed', errorCode: 'unknown' };
      return { status: 'ready', text };
    }
    if (successes.length > 1) {
      return { status: 'failed', errorCode: 'ambiguous-source' };
    }
    const failure = this.branches.find(
      (branch) => !branch.ok && branch.errorCode !== null,
    );
    return { status: 'failed', errorCode: failure?.errorCode ?? 'unknown' };
  }

  /** Settles when every branch completed; otherwise keeps collecting. */
  settleWhenComplete(): ReadOutcome | null {
    if (!this.active || !this.isComplete) return null;
    const outcome = this.aggregate();
    this.clear();
    return outcome;
  }

  /**
   * Settles at the deadline. Any branch still pending forces `timeout` (even
   * with an already-recorded success); otherwise aggregates the results.
   */
  settleAtDeadline(): ReadOutcome | null {
    if (!this.active) return null;
    if (!this.isComplete) {
      const outcome: ReadOutcome = { status: 'failed', errorCode: 'timeout' };
      this.clear();
      return outcome;
    }
    const outcome = this.aggregate();
    this.clear();
    return outcome;
  }
}
