import { expect, it } from 'vitest';
import { LayoutRefreshSchedule } from '../../src/layout/refresh-schedule';
import type { LayoutFinding } from '../../src/layout/report';
const field = (observed: string): LayoutFinding => ({ id: 'live-before', label: '段前', expected: '0磅', observed, status: observed === '0磅' ? 'match' : 'mismatch' });
it('backs off stable readings while excluding cache timings, resets on actual changes and activation', () => {
  const s = new LayoutRefreshSchedule();
  for (const delay of [3000,6000,12000,20000,20000]) {
    s.observe([field('0磅'), { ...field(String(delay)), id: 'live-state' }]); expect(s.delayMs).toBe(delay);
  }
  s.observe([field('8磅')]); expect(s.delayMs).toBe(3000);
  s.observe([field('8磅')]); expect(s.delayMs).toBe(6000);
  s.reset(); expect(s.delayMs).toBe(3000);
});
it('bounds synthetic stationary read frequency to 5 reads/minute versus a fixed 20', () => {
  const s = new LayoutRefreshSchedule(); let elapsed = 0, reads = 0;
  while (elapsed + s.delayMs <= 60000) { elapsed += s.delayMs; reads++; s.observe([field('0磅')]); }
  expect(reads).toBe(5); // at 3, 6, 12, 24, 44 seconds; next at 64.
});
