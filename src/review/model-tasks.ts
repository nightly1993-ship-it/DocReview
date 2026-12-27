import { REVIEW_TOTAL_TIMEOUT_MS, streamTotalTimeoutMsForThinking } from './provider/thinking';

interface Task { id: string; controller: AbortController; lease: ReturnType<typeof setTimeout> }

/** Request lifetime only, never a write queue or persistent transaction ledger. */
export function createModelTasks() {
  const tasks = new Map<string, Task>();
  const leaseMs = 90_000;
  const arm = (task: Task) => setTimeout(() => task.controller.abort(), leaseMs);
  return {
    async run<T>(owner: string, kind: 'review' | 'chat', id: string, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const key = JSON.stringify([owner, kind]);
      const previous = tasks.get(key);
      if (previous?.id === id) throw new Error('duplicate-model-request');
      previous?.controller.abort();
      if (!previous && tasks.size >= 64) throw new Error('model-capacity-exhausted');
      const controller = new AbortController();
      const task: Task = { id, controller, lease: undefined as unknown as ReturnType<typeof setTimeout> };
      task.lease = arm(task);
      tasks.set(key, task);
      // The transport still applies the selected level's tighter budget.
      // Do not shorten the existing 30-minute max-thinking chat allowance.
      const deadline = setTimeout(() => controller.abort(),
        kind === 'review' ? REVIEW_TOTAL_TIMEOUT_MS : streamTotalTimeoutMsForThinking('max'));
      let onAbort!: () => void;
      const cancelled = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(new Error('model-request-ended'));
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });
      let work: Promise<T>;
      try {
        work = job(controller.signal);
      } catch (error) {
        work = Promise.reject(error);
      }
      // Prevent unhandledrejection if cancellation wins the race before `work` rejects.
      work.catch(() => undefined);
      try { return await Promise.race([work, cancelled]); }
      finally {
        clearTimeout(task.lease); clearTimeout(deadline);
        controller.signal.removeEventListener('abort', onAbort);
        controller.abort();
        if (tasks.get(key) === task) tasks.delete(key);
      }
    },
    touch(owner: string, id: string): boolean {
      for (const kind of ['review', 'chat']) {
        const task = tasks.get(JSON.stringify([owner, kind]));
        if (task?.id === id && !task.controller.signal.aborted) {
          clearTimeout(task.lease); task.lease = arm(task); return true;
        }
      }
      return false;
    },
    cancel(owner: string, id: string): void {
      for (const kind of ['review', 'chat']) {
        const task = tasks.get(JSON.stringify([owner, kind]));
        if (task?.id === id) task.controller.abort();
      }
    },
  };
}
export type ModelTasks = ReturnType<typeof createModelTasks>;
