/** Invoke synchronously to preserve browser user activation; never queue/replay. */
export function createAsyncActionGate(onBusy: (busy: boolean) => void, onError: () => void) {
  let busy = false;
  return async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return;
    busy = true;
    onBusy(true);
    try { await action(); }
    catch { onError(); }
    finally { busy = false; onBusy(false); }
  };
}
