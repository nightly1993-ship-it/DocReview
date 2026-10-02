import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModelTasks } from '../../src/review/model-tasks';
import { REVIEW_TOTAL_TIMEOUT_MS, streamTotalTimeoutMsForThinking } from '../../src/review/provider/thinking';

afterEach(() => vi.useRealTimers());
const pending = () => new Promise<never>(() => undefined);
describe('model request lifetime', () => {
  it('replaces only the same owner/kind and isolates cancellation by owner and request id', async () => {
    vi.useFakeTimers();
    const tasks = createModelTasks();
    const signals: AbortSignal[] = [];
    const job = (signal: AbortSignal) => { signals.push(signal); return pending(); };
    const old = tasks.run('docA', 'review', 'old', job).catch(() => 'ended');
    const chat = tasks.run('docA', 'chat', 'chat', job).catch(() => 'ended');
    const other = tasks.run('docB', 'review', 'other', job).catch(() => 'ended');
    const current = tasks.run('docA', 'review', 'new', job).catch(() => 'ended');
    expect(await old).toBe('ended');
    expect(signals.map(s => s.aborted)).toEqual([true, false, false, false]);
    tasks.cancel('docA', 'other'); tasks.cancel('docA', 'old');
    expect(signals.map(s => s.aborted)).toEqual([true, false, false, false]);
    tasks.cancel('docA', 'chat'); tasks.cancel('docA', 'new'); tasks.cancel('docB', 'other');
    await Promise.all([chat, current, other]);
    expect(vi.getTimerCount()).toBe(0);
    expect(tasks.touch('docA', 'new')).toBe(false);
  });
  it('expires abandoned work and caps the total lifetime despite heartbeats', async () => {
    vi.useFakeTimers();
    const tasks = createModelTasks();
    const abandoned = tasks.run('doc', 'chat', 'a', pending).catch(() => 'ended');
    await vi.advanceTimersByTimeAsync(90_001);
    expect(await abandoned).toBe('ended');
    const long = tasks.run('doc', 'review', 'b', pending).catch(() => 'ended');
    for (let elapsed = 0; elapsed < REVIEW_TOTAL_TIMEOUT_MS; elapsed += 20_000) {
      tasks.touch('doc', 'b'); await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(await long).toBe('ended');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('cleans up after success, failure and duplicate requests', async () => {
    vi.useFakeTimers();
    const tasks = createModelTasks();
    expect(await tasks.run('doc', 'review', 'one', async () => 'ok')).toBe('ok');
    await expect(tasks.run('doc', 'review', 'two', async () => { throw new Error('synthetic'); })).rejects.toThrow('synthetic');
    const running = tasks.run('doc', 'review', 'three', pending).catch(() => undefined);
    await expect(tasks.run('doc', 'review', 'three', pending)).rejects.toThrow('duplicate');
    tasks.cancel('doc', 'three'); await running;
    expect(vi.getTimerCount()).toBe(0);
  });
  it('preserves the longer max-thinking chat deadline while still bounding it', async () => {
    vi.useFakeTimers();
    const tasks = createModelTasks();
    let signal!: AbortSignal;
    const chat = tasks.run('doc', 'chat', 'long-chat', current => { signal = current; return pending(); }).catch(() => 'ended');
    const cap = streamTotalTimeoutMsForThinking('max');
    for (let elapsed = 0; elapsed < cap; elapsed += 20_000) {
      expect(signal.aborted).toBe(false);
      tasks.touch('doc', 'long-chat'); await vi.advanceTimersByTimeAsync(20_000);
    }
    expect(await chat).toBe('ended');
    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
