/**
 * M3a Gateway upstream adapters.
 *
 * mockReviewResponse never touches the network and always returns a
 * Schema-valid response whose originalText is drawn from the incoming text, so
 * the response is deterministic and resolvable against the snapshot later.
 *
 * createLiveUpstream talks to the fixed DeepSeek endpoint through an
 * injectable transport (production uses node:https). The model output is
 * returned as `unknown` and is never logged. The adapter never follows
 * redirects to hosts other than the fixed upstream.
 */

import https from 'node:https';

import { UPSTREAM_MODEL, UPSTREAM_URL } from './constants.mjs';

/**
 * Deterministic Schema-valid mock response. Copies a leading slice of the text
 * into originalText/suggestedText so the payload is meaningful, but the full
 * text is never included in the response and never logged.
 */
export function mockReviewResponse(requestId, text) {
  const sample = text.slice(0, 24);
  return {
    schemaVersion: 1,
    requestId,
    issues: [
      {
        ruleId: 'synthetic-mock',
        originalText: sample,
        suggestedText: `${sample}（修正）`,
        explanation: 'Mock 上游生成的合成建议，仅用于本地 Spike 验证。',
      },
    ],
  };
}

/**
 * Production transport for the fixed DeepSeek endpoint. Uses node:https only;
 * the URL is the frozen UPSTREAM_URL. Timeout destroys the request.
 */
export function createNodeHttpsTransport() {
  return function postJson({ url, headers, body, timeoutMs }) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(url);
      const req = https.request(
        parsed,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              bodyText: Buffer.concat(chunks).toString('utf8'),
            });
          });
        },
      );
      const timer = setTimeout(() => {
        req.destroy(new Error('upstream timeout'));
      }, timeoutMs);
      req.on('error', (err) => {
        clearTimeout(timer);
        if (err.message === 'upstream timeout') {
          reject(new Error('timeout'));
        } else {
          reject(err);
        }
      });
      req.on('close', () => clearTimeout(timer));
      req.write(body);
      req.end();
    });
  };
}

/**
 * Live adapter. Prompts the model to return exactly `{"schemaVersion":1,
 * "issues":[...]}`, then extracts the assistant content and parses it as the
 * unknown Gateway response candidate. Transport failures map to
 * 'timeout'/'upstream-failed'; a non-200 or unparseable response fails closed
 * as 'upstream-failed'. The model output is returned as `unknown` and the
 * Gateway overwrites requestId before Schema validation.
 */
export function createLiveUpstream(transport) {
  return async function review({ text }) {
    const body = JSON.stringify({
      model: UPSTREAM_MODEL,
      messages: [
        {
          role: 'system',
          content: '你是公文核稿助手。只返回 JSON，不要输出其他文本。',
        },
        {
          role: 'user',
          content:
            '请按以下结构核稿并只返回 JSON：{"schemaVersion":1,"issues":[{"ruleId":"...","originalText":"...","suggestedText":"...","explanation":"..."}]}。正文：' +
            text,
        },
      ],
      stream: false,
      response_format: { type: 'json_object' },
    });

    let response;
    try {
      response = await transport({
        url: UPSTREAM_URL,
        headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY ?? ''}` },
        body,
        timeoutMs: 30000,
      });
    } catch (err) {
      if (err !== null && typeof err === 'object' && err.message === 'timeout') {
        return { ok: false, error: 'timeout' };
      }
      return { ok: false, error: 'upstream-failed' };
    }

    if (response.status !== 200) {
      return { ok: false, error: 'upstream-failed' };
    }

    let outer;
    try {
      outer = JSON.parse(response.bodyText);
    } catch {
      return { ok: false, error: 'upstream-failed' };
    }

    const content =
      outer !== null &&
      typeof outer === 'object' &&
      Array.isArray(outer.choices) &&
      outer.choices[0] !== undefined &&
      outer.choices[0].message !== undefined
        ? outer.choices[0].message.content
        : undefined;
    if (typeof content !== 'string') {
      return { ok: false, error: 'upstream-failed' };
    }

    let candidate;
    try {
      candidate = JSON.parse(content);
    } catch {
      return { ok: false, error: 'upstream-failed' };
    }
    return { ok: true, value: candidate };
  };
}
