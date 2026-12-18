import { Queue, Worker } from 'bullmq';
import { newRedisConnection, redisEnabled } from '../lib/redis';
import { MAINTENANCE_JOBS, runMaintenanceJob } from './maintenance';

// Runs the maintenance jobs (docs/00_BLUEPRINT.md §8.2, §9).
//
// With REDIS_URL: a BullMQ `maintenance` queue. Each job is a job scheduler with a fixed id, so
// every API instance can register them on start without duplicates, and BullMQ hands each run
// to exactly one worker. Failures retry with backoff and stay in the failed set for inspection.
//
// Without Redis (single instance, local dev): plain timers in this process.
//
// RUN_JOBS=false on an instance turns its worker off (e.g. keep jobs on one box only).

const QUEUE = 'maintenance';
let stop: (() => Promise<void>) | null = null;

const startWithTimers = () => {
  const timers = MAINTENANCE_JOBS.map((job) =>
    setInterval(() => {
      runMaintenanceJob(job.name).catch((error) => console.error(`[maintenance] ${job.name} failed:`, error));
    }, job.everyMs),
  );
  // Expire anything that piled up while the API was down.
  for (const job of MAINTENANCE_JOBS) {
    runMaintenanceJob(job.name).catch((error) => console.error(`[maintenance] ${job.name} failed:`, error));
  }
  console.log(`[maintenance] ${MAINTENANCE_JOBS.length} jobs on in-process timers (no REDIS_URL)`);
  return async () => timers.forEach(clearInterval);
};

const startWithBullmq = async () => {
  const queue = new Queue(QUEUE, { connection: newRedisConnection('bull-queue', { maxRetriesPerRequest: null }) });
  for (const job of MAINTENANCE_JOBS) {
    await queue.upsertJobScheduler(job.name, { every: job.everyMs }, {
      name: job.name,
      opts: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: { count: 50 },
        removeOnFail: { count: 200 },
      },
    });
  }
  // Schedulers that no longer exist in code are removed, so a renamed job doesn't run forever.
  const known = new Set(MAINTENANCE_JOBS.map((j) => j.name));
  for (const scheduler of await queue.getJobSchedulers()) {
    if (scheduler.key && !known.has(scheduler.key)) await queue.removeJobScheduler(scheduler.key);
  }

  const worker = new Worker(QUEUE, async (job) => runMaintenanceJob(job.name), {
    connection: newRedisConnection('bull-worker', { maxRetriesPerRequest: null }),
    concurrency: 2,
  });
  worker.on('failed', (job, error) => console.error(`[maintenance] ${job?.name} failed (attempt ${job?.attemptsMade}):`, error.message));
  console.log(`[maintenance] ${MAINTENANCE_JOBS.length} jobs scheduled on BullMQ queue "${QUEUE}"`);
  return async () => {
    await worker.close();
    await queue.close();
  };
};

export const startMaintenance = async () => {
  if (process.env.RUN_JOBS === 'false' || stop) return;
  stop = redisEnabled() ? await startWithBullmq() : startWithTimers();
};

export const stopMaintenance = async () => {
  await stop?.();
  stop = null;
};
