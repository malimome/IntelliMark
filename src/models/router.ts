import { embed } from './local.js';

export async function embedQuery(text: string): Promise<Float32Array> {
  const [v] = await embed([text]);
  return v;
}

export async function embedIndex(texts: string[]): Promise<Float32Array[]> {
  return embed(texts);
}
