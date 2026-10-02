import { expect, it, vi } from 'vitest';
import { createAsyncActionGate } from '../../src/ui/async-action';

it('preserves synchronous activation, prevents overlapping mutations and never replays skipped clicks', async () => {
  const busy = vi.fn();
  const error = vi.fn();
  const run = createAsyncActionGate(busy, error);
  let finish!: () => void;
  let invoked = false;
  const first = run(() => {
    invoked = true;
    return new Promise<void>((resolve) => { finish = resolve; });
  });
  expect(invoked).toBe(true);
  const second = vi.fn(async () => undefined);
  await run(second);
  expect(second).not.toHaveBeenCalled();
  finish();
  await first;
  expect(second).not.toHaveBeenCalled();
  await run(second);
  expect(second).toHaveBeenCalledOnce();
  expect(busy.mock.calls).toEqual([[true], [false], [true], [false]]);
  expect(error).not.toHaveBeenCalled();
});

it('handles synchronous throws and rejected promises without exposing their contents or wedging the gate', async () => {
  const error = vi.fn();
  const run = createAsyncActionGate(() => undefined, error);
  await run(() => { throw new Error('synthetic credential'); });
  await run(() => Promise.reject(new Error('synthetic credential')));
  expect(error.mock.calls).toEqual([[], []]);
  const next = vi.fn(async () => undefined);
  await run(next);
  expect(next).toHaveBeenCalledOnce();
});
