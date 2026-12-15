import type { Logger } from 'pino';

export type Background = ReturnType<typeof createBackground>;

/**
 * Work that continues after the response, such as sending an email. It keeps
 * slow mail servers from holding up requests, and response times from showing
 * whether an account exists. Failures are logged; shutdown waits for the rest.
 */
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
