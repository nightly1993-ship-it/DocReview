/**
 * In-memory fake for the M3a GatewayTransport seam. It records every submitted
 * call (URL, headers, body, timeout) without mutating the caller's input and
 * returns a caller-provided response or rejects. No network, storage, or
 * browser calls.
 */

import type {
  GatewayTransport,
  GatewayTransportInput,
  GatewayTransportResponse,
} from '../../review/gateway/model-gateway-client';

export interface FakeGatewayTransportOptions {
  /** Called for each request; may throw to simulate a transport failure. */
  handler?: (
    input: GatewayTransportInput,
  ) => GatewayTransportResponse | Promise<GatewayTransportResponse>;
  /** Shortcut: FIFO queue of responses returned for successive requests. */
  responses?: readonly GatewayTransportResponse[];
}

export interface FakeGatewayTransport {
  transport: GatewayTransport;
  calls(): readonly GatewayTransportInput[];
  callCount(): number;
}

export function createFakeGatewayTransport(
  options: FakeGatewayTransportOptions = {},
): FakeGatewayTransport {
  const calls: GatewayTransportInput[] = [];
  const queue = [...(options.responses ?? [])];
  let index = 0;

  const transport: GatewayTransport = {
    async postJson(input) {
      // Copy the submitted fields; never mutate or spread the caller's object.
      calls.push({
        url: input.url,
        headers: { ...input.headers },
        body: input.body,
        timeoutMs: input.timeoutMs,
      });
      const emitSse = (bodyText: string): void => {
        if (input.onSseData === undefined) return;
        for (const line of bodyText.replace(/\r\n/g, '\n').split('\n')) {
          if (line.startsWith('data:')) {
            input.onSseData(line.slice(5).trim());
          }
        }
      };
      if (options.handler !== undefined) {
        const handled = await options.handler(input);
        emitSse(handled.bodyText);
        return handled;
      }
      const next = queue[index];
      if (next === undefined) {
        throw new Error('fake transport: no response queued');
      }
      index += 1;
      emitSse(next.bodyText);
      return next;
    },
  };

  return {
    transport,
    calls() {
      return calls.map((call) => ({
        url: call.url,
        headers: { ...call.headers },
        body: call.body,
        timeoutMs: call.timeoutMs,
      }));
    },
    callCount() {
      return calls.length;
    },
  };
}
