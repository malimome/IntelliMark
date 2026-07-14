import type { EmbedRequest, EmbedResponse, WorkerLike } from './protocol.js';

export const EMBED_TIMEOUT_MS = 60_000;

export function getLocalModelId(): string {
  return 'MiniLM-L6-v2';
}

let factory: (() => WorkerLike) | null = null;
let worker: WorkerLike | null = null;
let nextId = 1;

type PendingEntry = {
  resolve: (v: Float32Array[]) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  handler: (ev: MessageEvent<EmbedResponse>) => void;
  w: WorkerLike;
};
const pending = new Map<number, PendingEntry>();

/** Cast helper — WorkerLike only declares 'message'; workers also fire 'error'/'messageerror'. */
type WorkerWithErrorEvents = {
  addEventListener(type: 'error' | 'messageerror', h: (ev: Event) => void): void;
};

export function setWorkerFactory(f: () => WorkerLike): void {
  factory = f;
}

export function resetWorker(): void {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.w.removeEventListener('message', entry.handler);
    entry.reject(new Error('embed: worker terminated'));
  }
  pending.clear();
  if (worker?.terminate) worker.terminate();
  worker = null;
}

function installErrorHandlers(w: WorkerLike): void {
  const ew = w as unknown as WorkerWithErrorEvents;
  const onError = (ev: Event) => {
    // Some test mocks use a single type-agnostic listener set and broadcast
    // all events (including message replies) to every registered handler.
    // Real ErrorEvents never carry a `.data` property; MessageEvents always do.
    // Skip anything that looks like a message event to avoid false positives.
    if ('data' in (ev as unknown as Record<string, unknown>)) return;
    // Guard: if worker was already replaced, do nothing.
    if (worker !== w) return;
    const err = new Error(
      `embed: worker error — ${(ev as ErrorEvent).message ?? 'unknown'}`,
    );
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.w.removeEventListener('message', entry.handler);
      entry.reject(err);
    }
    pending.clear();
    worker = null;
  };
  ew.addEventListener('error', onError);
  ew.addEventListener('messageerror', onError);
}

function getWorker(): WorkerLike {
  if (worker) return worker;
  if (!factory) throw new Error('worker factory not set — call setWorkerFactory before embed()');
  worker = factory();
  installErrorHandlers(worker);
  return worker;
}

export async function embed(
  texts: string[],
  opts?: { timeoutMs?: number },
): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const w = getWorker();
  const id = nextId++;
  const timeoutMs = opts?.timeoutMs ?? EMBED_TIMEOUT_MS;

  return new Promise<Float32Array[]>((resolve, reject) => {
    const handler = (ev: MessageEvent<EmbedResponse>) => {
      if (ev.data.id !== id) return;
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      entry.w.removeEventListener('message', handler);
      pending.delete(id);
      if (ev.data.ok) resolve(ev.data.vectors);
      else reject(new Error(ev.data.error));
    };

    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.get(id)!.w.removeEventListener('message', handler);
      pending.delete(id);
      reject(new Error(`embed: timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    pending.set(id, { resolve, reject, timer, handler, w });
    w.addEventListener('message', handler);
    w.postMessage({ id, texts });
  });
}
