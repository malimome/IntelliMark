import { MAX_EMBED_BATCH, CONFIG } from '../shared/config.js';
import type { EmbedRequest, EmbedResponse } from './protocol.js';

let pipePromise: Promise<(texts: string[]) => Promise<{ data: Float32Array; dims: number[] }>> | null = null;

async function getPipeline() {
  if (!pipePromise) {
    if (CONFIG.MODEL_ID === 'unset') throw new Error('MODEL_ID is unset — build define missing');
    pipePromise = (async () => {
      try {
        const mod = await import('@xenova/transformers');
        return await mod.pipeline('feature-extraction', CONFIG.MODEL_ID, { quantized: true });
      } catch (e) {
        pipePromise = null;
        throw e;
      }
    })() as unknown as Promise<(texts: string[]) => Promise<{ data: Float32Array; dims: number[] }>>;
  }
  return pipePromise!;
}

export async function handleEmbed(req: EmbedRequest): Promise<EmbedResponse> {
  try {
    const pipe = await getPipeline();
    const out: Float32Array[] = [];
    for (let start = 0; start < req.texts.length; start += MAX_EMBED_BATCH) {
      const batch = req.texts.slice(start, start + MAX_EMBED_BATCH);
      const result = await pipe(batch);
      const dim = result.dims[result.dims.length - 1];
      for (let i = 0; i < batch.length; i++) {
        out.push(result.data.slice(i * dim, (i + 1) * dim));
      }
    }
    return { id: req.id, ok: true, vectors: out };
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// Wire onmessage when running as a real Worker
const ctx = globalThis as unknown as {
  onmessage?: ((ev: MessageEvent<EmbedRequest>) => void) | null;
  postMessage?: (m: EmbedResponse) => void;
};
if (typeof ctx.postMessage === 'function') {
  ctx.onmessage = async (ev) => {
    const resp = await handleEmbed(ev.data);
    ctx.postMessage!(resp);
  };
}
