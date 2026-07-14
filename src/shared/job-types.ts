export type JobType =
  | 'index-bookmark'
  | 'index-history'
  | 'index-tab'
  | 'delete-item'
  | 'lru-sweep'
  | 'snippet-opportunistic'
  | 'autotag'
  | 'reembed';

export type JobStatus = 'pending' | 'in_progress' | 'failed' | 'done';

export type Job = {
  id: string;
  type: JobType;
  payload: unknown;
  status: JobStatus;
  attempts: number;
  createdAt: number;
  nextRunAt: number;
  leaseHolder?: string;
  leaseExpiresAt?: number;
  lastError?: string;
};
