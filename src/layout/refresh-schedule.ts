import type { LayoutFinding } from './report';

/** Bounded polling fallback: no unverified native event hooks or persistent document data. */
export class LayoutRefreshSchedule {
  private signature = '';
  private stable = 0;
  get delayMs(): number { return [3000, 6000, 12000, 20000][Math.min(this.stable, 3)]!; }
  reset(): void { this.signature = ''; this.stable = 0; }
  observe(items: readonly LayoutFinding[]): void {
    // Timings and cache hit counts change on every read and must not defeat backoff.
    const signature = JSON.stringify(items.filter(item => item.id !== 'live-state'));
    this.stable = signature === this.signature ? Math.min(this.stable + 1, 3) : 0;
    this.signature = signature;
  }
}
