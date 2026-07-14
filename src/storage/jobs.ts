import { openDb } from './db.js';
import type { Job, JobType, JobStatus } from '../shared/job-types.js';

export const MAX_ATTEMPTS = 5;

export type JobInput = { type: JobType; payload: unknown; nextRunAt?: number };

async function enqueue(input: JobInput): Promise<string> {
  const id = `job-${crypto.randomUUID()}`;
  const now = Date.now();
  const row: Job = {
    id,
    type: input.type,
    payload: input.payload,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    nextRunAt: input.nextRunAt ?? 0,
  };
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readwrite');
    tx.objectStore('jobs').add(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return id;
}

async function claimNext(
  leaseHolder: string,
  now: number = Date.now(),
  leaseMs: number = 30_000,
): Promise<Job | undefined> {
  const db = await openDb();
  return new Promise<Job | undefined>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readwrite');
    tx.onerror = () => reject(tx.error);
    const store = tx.objectStore('jobs');
    const req = store.getAll();
    req.onsuccess = () => {
      const all = (req.result as Job[])
        .filter((j) => j.status !== 'done' && j.status !== 'failed')
        .filter((j) => j.nextRunAt <= now)
        .filter((j) => j.status === 'pending' || (j.leaseExpiresAt ?? 0) <= now)
        .sort((a, b) => a.nextRunAt - b.nextRunAt);
      const claim = all[0];
      if (!claim) { resolve(undefined); return; }
      claim.status = 'in_progress';
      claim.leaseHolder = leaseHolder;
      claim.leaseExpiresAt = now + leaseMs;
      claim.attempts += 1;
      store.put(claim);
      tx.oncomplete = () => resolve(claim);
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

async function renewLease(
  id: string,
  leaseHolder: string,
  now: number = Date.now(),
  leaseMs: number = 30_000,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readwrite');
    const store = tx.objectStore('jobs');
    const req = store.get(id);
    req.onsuccess = () => {
      const row = req.result as Job | undefined;
      if (!row) { reject(new Error(`job ${id} not found`)); tx.abort(); return; }
      if (row.leaseHolder !== leaseHolder) {
        reject(new Error(`lease holder mismatch: ${row.leaseHolder} != ${leaseHolder}`));
        tx.abort();
        return;
      }
      row.leaseExpiresAt = now + leaseMs;
      store.put(row);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function complete(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readwrite');
    tx.objectStore('jobs').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function fail(id: string, err: string, backoffMs: number): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('jobs', 'readwrite');
    const store = tx.objectStore('jobs');
    const req = store.get(id);
    req.onsuccess = () => {
      const row = req.result as Job | undefined;
      if (!row) { reject(new Error(`job ${id} not found`)); tx.abort(); return; }
      row.lastError = err;
      if (row.attempts >= MAX_ATTEMPTS) {
        row.status = 'failed';
        row.leaseHolder = undefined;
        row.leaseExpiresAt = undefined;
      } else {
        row.status = 'pending';
        row.leaseHolder = undefined;
        row.leaseExpiresAt = undefined;
        row.nextRunAt = Date.now() + backoffMs;
      }
      store.put(row);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function pending(): Promise<Job[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('jobs', 'readonly');
    const req = tx.objectStore('jobs').getAll();
    req.onsuccess = () => resolve((req.result as Job[]).filter((j) => j.status !== 'done'));
    req.onerror = () => reject(req.error);
  });
}

export const jobs = { enqueue, claimNext, renewLease, complete, fail, pending };
export type { Job, JobType, JobStatus };
