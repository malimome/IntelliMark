import { jobs } from '../storage/jobs.js';
import { log } from '../shared/log.js';
import { handlers } from './handlers.js';

const BACKOFF_MS = [1_000, 5_000, 30_000, 300_000];
const LEASE_MS = 30_000;
const RENEWAL_MS = 10_000;

export type LoopOptions = { leaseHolder?: string };

let running = false;
let stopFlag = false;

export async function runOnce(opts: LoopOptions = {}): Promise<boolean> {
  const holder = opts.leaseHolder ?? `holder-${crypto.randomUUID()}`;
  const job = await jobs.claimNext(holder);
  if (!job) return false;
  const renewer = setInterval(() => {
    jobs.renewLease(job.id, holder, Date.now(), LEASE_MS).catch((err) =>
      log.warn(`lease renewal failed: ${err instanceof Error ? err.message : String(err)}`)
    );
  }, RENEWAL_MS);
  try {
    const handler = handlers[job.type];
    if (!handler) throw new Error(`unknown job type: ${job.type}`);
    await handler(job.payload);
    await jobs.complete(job.id);
  } catch (err) {
    const idx = Math.min(job.attempts, BACKOFF_MS.length - 1);
    const backoff = BACKOFF_MS[idx];
    const message = err instanceof Error ? err.message : String(err);
    log.warn(`job ${job.id} (${job.type}) failed: ${message}; backoff ${backoff}ms`);
    await jobs.fail(job.id, message, backoff);
  } finally {
    clearInterval(renewer);
  }
  return true;
}

export function startIndexerLoop(opts: LoopOptions = {}): void {
  if (running) return;
  running = true;
  stopFlag = false;
  void (async () => {
    try {
      while (!stopFlag) {
        const worked = await runOnce(opts);
        if (!worked) await new Promise((r) => setTimeout(r, 1_000));
        else await new Promise((r) => queueMicrotask(() => r(undefined)));
      }
    } finally {
      running = false;
    }
  })().catch((err) => log.error(`indexer loop crashed: ${err instanceof Error ? err.message : String(err)}`));
}

export function stopIndexerLoop(): void {
  stopFlag = true;
}
