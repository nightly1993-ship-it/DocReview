import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestId } from '../../../src/domain/review';
import { createRedirectLockedPostJson } from '../../../src/review/auth/redirect-locked-fetch';
import { createDeepSeekReviewer } from '../../../src/review/provider/deepseek-adapter';
import { getProviderPreset } from '../../../src/review/provider/model-catalog';
import type { ThinkingLevel } from '../../../src/review/provider/thinking';

function setup(level: ThinkingLevel = 'max') {
  vi.useFakeTimers();
  const encoder = new TextEncoder();
  let control!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(c) { control = c; } });
  const fetch = vi.fn((_url, init) => {
    init.signal.addEventListener('abort', () => {
      control.error(new DOMException('aborted', 'AbortError'));
    });
    return Promise.resolve({
      status: 200, headers: { get: () => null }, body: stream,
      text: async () => '',
    });
  });
  const glm = getProviderPreset('preset-glm-coding-plan')!;
  const reviewer = createDeepSeekReviewer({
    transport: { postJson: createRedirectLockedPostJson(fetch) },
    getCredentialContext: async () => ({ profile: glm.profile, secret: 'synthetic-secret' }),
    getThinkingLevel: async () => level,
  });
  const progress = vi.fn();
  const result = reviewer.review({
    requestId: 'synthetic-long' as RequestId, text: '合成核稿文本。',
    profile: 'official-v1', locale: 'zh-CN',
  }, { onThinking: progress });
  const push = (s: string) => control.enqueue(encoder.encode(s));
  const think = () => push('data: {"choices":[{"delta":{"reasoning_content":"继续核对。"}}]}\n\n');
  const finish = () => {
    push('data: {"choices":[{"delta":{"content":"{\\"schemaVersion\\":1,\\"issues\\":[]}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    control.close();
  };
  return { result, progress, fetch, push, think, finish };
}

afterEach(() => vi.useRealTimers());

describe('GLM long reasoning through real transport and reviewer', () => {
  it('allows high reasoning to complete just before the twenty-minute total boundary', async () => {
    const s = setup('high');
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 39; i++) {
      s.think();
      await vi.advanceTimersByTimeAsync(30_000);
    }
    s.think();
    await vi.advanceTimersByTimeAsync(29_999);
    s.finish();
    expect((await s.result).ok).toBe(true);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('completes max after eleven minutes of active reasoning without retry', async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 22; i++) {
      s.think();
      await vi.advanceTimersByTimeAsync(30_000);
    }
    s.finish();
    expect((await s.result).ok).toBe(true);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([['max', 20], ['xhigh', 20], ['high', 20]] as const)('still bounds an active %s stream to %i minutes', async (level, minutes) => {
    const s = setup(level);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < minutes * 2; i++) {
      s.think();
      await vi.advanceTimersByTimeAsync(30_000);
    }
    expect(await s.result).toMatchObject({
      ok: false, error: 'timeout',
      detail: expect.stringContaining(`总时限（${String(minutes * 60)} 秒）`),
    });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('allows max first data after one minute then completes', async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(90_000);
    s.think();
    s.finish();
    expect((await s.result).ok).toBe(true);
  });

  it('identifies first-data timeout and elapsed time without leaking payload', async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(240_000);
    expect(await s.result).toMatchObject({
      error: 'timeout', detail: expect.stringContaining('首次数据'),
    });
    expect(JSON.stringify(await s.result)).toContain('已等待 240 秒');
    expect(JSON.stringify(await s.result)).not.toContain('synthetic-secret');
  });

  it('reports a stalled stream separately from the total cap', async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(0);
    s.think();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await s.result).toMatchObject({
      error: 'timeout', detail: expect.stringContaining('连续 60 秒未收到数据'),
    });
  });

  it('keeps sidebar progress alive on comment-only heartbeats without inventing reasoning', async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(0);
    s.think();
    await vi.advanceTimersByTimeAsync(30_000);
    const before = s.progress.mock.calls.length;
    for (let i = 0; i < 4; i++) {
      s.push(': keepalive\n\n');
      await vi.advanceTimersByTimeAsync(30_000);
    }
    expect(s.progress.mock.calls.length).toBeGreaterThan(before);
    expect(s.progress.mock.lastCall?.[0]).toBe('继续核对。');
    s.finish();
    expect((await s.result).ok).toBe(true);
  });
});
