import { describe, expect, it } from 'vitest';

import {
  UPSTREAM_MODEL,
  UPSTREAM_URL,
} from '../../experiments/local-gateway/constants.mjs';
import {
  createLiveUpstream,
  mockReviewResponse,
  type UpstreamTransport,
} from '../../experiments/local-gateway/upstream.mjs';

describe('mockReviewResponse', () => {
  it('returns a deterministic Schema-valid response echoing requestId', () => {
    const value = mockReviewResponse('req-1', '测试文本内容');
    expect(value.schemaVersion).toBe(1);
    expect(value.requestId).toBe('req-1');
    expect(value.issues).toHaveLength(1);
    const issue = value.issues[0]!;
    expect(issue.ruleId).toBe('synthetic-mock');
    expect(issue.originalText).toBe('测试文本内容');
    expect(issue.suggestedText.length).toBeGreaterThan(issue.originalText.length);
    expect(issue.explanation.length).toBeGreaterThan(0);
  });

  it('caps the sampled originalText and never echoes the full text', () => {
    const long = 'x'.repeat(1000);
    const value = mockReviewResponse('req-1', long);
    expect(value.issues[0]!.originalText.length).toBeLessThanOrEqual(24);
    expect(value.issues[0]!.originalText).toBe(long.slice(0, 24));
  });
});

describe('createLiveUpstream', () => {
  function deepseekResponse(content: string) {
    return {
      status: 200,
      bodyText: JSON.stringify({ choices: [{ message: { content } }] }),
    };
  }

  function recordingTransport(responses: Array<{ status: number; bodyText: string }>) {
    const calls: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
      timeoutMs: number;
    }> = [];
    let index = 0;
    const fn: UpstreamTransport = async (input) => {
      calls.push({
        url: input.url,
        headers: { ...input.headers },
        body: input.body,
        timeoutMs: input.timeoutMs,
      });
      const next = responses[Math.min(index, responses.length - 1)]!;
      index += 1;
      return next;
    };
    return { fn, calls };
  }

  it('posts only to the fixed upstream with the frozen model', async () => {
    const { fn, calls } = recordingTransport([
      deepseekResponse('{"schemaVersion":1,"issues":[]}'),
    ]);
    const review = createLiveUpstream(fn);
    const result = await review({ text: '正文' });
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(UPSTREAM_URL);
    const parsed = JSON.parse(calls[0]!.body);
    expect(parsed.model).toBe(UPSTREAM_MODEL);
    expect(parsed.messages[1].content).toContain('正文');
    expect(calls[0]!.timeoutMs).toBe(30000);
  });

  it('returns the parsed model candidate as unknown', async () => {
    const { fn } = recordingTransport([
      deepseekResponse('{"schemaVersion":1,"issues":[{"ruleId":"x","originalText":"a","suggestedText":"b","explanation":"c"}]}'),
    ]);
    const review = createLiveUpstream(fn);
    const result = await review({ text: 'a' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 1,
        issues: [{ ruleId: 'x', originalText: 'a', suggestedText: 'b', explanation: 'c' }],
      });
    }
  });

  it('fails closed on non-200 upstream responses', async () => {
    const { fn } = recordingTransport([{ status: 500, bodyText: 'boom' }]);
    const review = createLiveUpstream(fn);
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'upstream-failed' });
  });

  it('fails closed on unparseable or non-JSON outer bodies', async () => {
    const { fn } = recordingTransport([
      { status: 200, bodyText: 'not json' },
      deepseekResponse('not json'),
    ]);
    const review = createLiveUpstream(fn);
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'upstream-failed' });
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'upstream-failed' });
  });

  it('fails closed when the assistant content is missing', async () => {
    const { fn } = recordingTransport([
      { status: 200, bodyText: JSON.stringify({ choices: [] }) },
    ]);
    const review = createLiveUpstream(fn);
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'upstream-failed' });
  });

  it('maps a timeout transport error to timeout', async () => {
    const fn: UpstreamTransport = async () => {
      throw new Error('timeout');
    };
    const review = createLiveUpstream(fn);
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'timeout' });
  });

  it('maps other transport errors to upstream-failed', async () => {
    const fn: UpstreamTransport = async () => {
      throw new Error('socket hang up');
    };
    const review = createLiveUpstream(fn);
    expect(await review({ text: 'a' })).toEqual({ ok: false, error: 'upstream-failed' });
  });
});
