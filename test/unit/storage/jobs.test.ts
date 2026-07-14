import { describe, it, expect } from 'vitest';
import { jobs } from '../../../src/storage/jobs.js';

describe('jobs queue', () => {
  it('enqueues then claims exactly once', async () => {
    const id = await jobs.enqueue({ type: 'index-bookmark', payload: { itemId: 'a' } });
    const a = await jobs.claimNext('holder-A');
    const b = await jobs.claimNext('holder-B');
    expect(a?.id).toBe(id);
    expect(b).toBeUndefined();
  });

  it('expired lease becomes reclaimable', async () => {
    await jobs.enqueue({ type: 'index-bookmark', payload: {} });
    const claim1 = await jobs.claimNext('A', 1000, 100);
    expect(claim1).toBeDefined();
    // now = 2000, past lease expiry (1100)
    const claim2 = await jobs.claimNext('B', 2000, 100);
    expect(claim2?.id).toBe(claim1?.id);
    expect(claim2?.leaseHolder).toBe('B');
  });

  it('renewLease fails for wrong holder', async () => {
    await jobs.enqueue({ type: 'index-bookmark', payload: {} });
    const j = await jobs.claimNext('A', 1000, 100);
    await expect(jobs.renewLease(j!.id, 'B', 1050, 100)).rejects.toThrow(/holder/);
  });

  it('fail sets nextRunAt with backoff and clears lease', async () => {
    await jobs.enqueue({ type: 'index-bookmark', payload: {} });
    const j = await jobs.claimNext('A', 1000, 100);
    await jobs.fail(j!.id, 'boom', 5000);
    const pending = await jobs.pending();
    expect(pending[0].status).toBe('pending');
    expect(pending[0].leaseHolder).toBeUndefined();
    expect(pending[0].nextRunAt).toBeGreaterThan(1000);
  });

  it('complete removes from pending', async () => {
    await jobs.enqueue({ type: 'index-bookmark', payload: {} });
    const j = await jobs.claimNext('A');
    await jobs.complete(j!.id);
    expect(await jobs.pending()).toEqual([]);
  });
});
