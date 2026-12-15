import type { Logger } from 'pino';

import type { Jobs } from './jobs.ts';

const EVERY_MS = 60_000;

/** Runs the jobs once a minute until stopped. A run that takes longer than that is never overtaken by the next. */
export function startSchedule(jobs: Jobs, log: Logger) {
  let current = Promise.resolve();
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    current = (async () => {
      for (const [name, job] of Object.entries(jobs)) await job().catch((err: unknown) => log.error({ err, job: name }, 'Scheduled job failed'));
    })().finally(() => {
      busy = false;
    });
  };
  const timer = setInterval(tick, EVERY_MS);
  tick();
  return {
    /** Starts no new run, and waits for the one in progress. */
    async stop() {
      clearInterval(timer);
      await current;
    },
  };
}
