import type { EmbedRequest, EmbedResponse, WorkerLike } from './protocol.js';

export function getLocalModelId(): string {
  return 'MiniLM-L6-v2';
}

let factory: (() => WorkerLike) | null = null;
let worker: WorkerLike | null = null;
let nextId = 1;

export function setWorkerFactory(f: () => WorkerLike): void {
  factory = f;
}

export function resetWorker(): void {
  if (worker?.terminate) worker.terminate();
  worker = null;
}

function getWorker(): WorkerLike {
  if (worker) return worker;
  if (!factory) throw new Error('worker factory not set — call setWorkerFactory before embed()');
  worker = factory();
  return worker;
}

export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const w = getWorker();
  const id = nextId++;
  return new Promise<Float32Array[]>((resolve, reject) => {
    const handler = (ev: MessageEvent<EmbedResponse>) => {
      if (ev.data.id !== id) return;
      w.removeEventListener('message', handler);
      if (ev.data.ok) resolve(ev.data.vectors);
      else reject(new Error(ev.data.error));
    };
    w.addEventListener('message', handler);
    const req: EmbedRequest = { id, texts };
    w.postMessage(req);
  });
}
