import type { Logger } from 'pino';

export type Background = ReturnType<typeof createBackground>;

/** Runs work after the response so timing never reveals whether an account exists; shutdown waits for it. */
export function createBackground(log: Logger) {
  const running = new Set<Promise<void>>();
  return {
    run(name: string, task: () => Promise<void>) {
      // Not before the response has gone out, so it takes the same time either way.
      const promise = new Promise((resolve) => setImmediate(resolve))
        .then(task)
        .catch((err: unknown) => log.error({ err, task: name }, 'Background task failed'))
        .finally(() => running.delete(promise));
      running.add(promise);
    },
    async settle() {
      while (running.size > 0) await Promise.all(running);
    },
  };
}
