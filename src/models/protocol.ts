export type EmbedRequest = { id: number; texts: string[] };
export type EmbedResponse =
  | { id: number; ok: true; vectors: Float32Array[] }
  | { id: number; ok: false; error: string };

export interface WorkerLike {
  postMessage(msg: EmbedRequest): void;
  addEventListener(type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void;
  removeEventListener(type: 'message', h: (ev: MessageEvent<EmbedResponse>) => void): void;
  terminate?(): void;
}
