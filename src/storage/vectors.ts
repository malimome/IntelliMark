import { openDb } from './db.js';
import { log } from '../shared/log.js';

export type VectorRow = {
  hash: string;
  bytes: Uint8Array;
  norm: number;
  modelId: string;
  createdAt: number;
};

export function encodeFp16(vec: Float32Array): Uint8Array {
  const out = new Uint8Array(vec.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < vec.length; i++) view.setUint16(i * 2, floatToHalf(vec[i]), true);
  return out;
}

export function decodeFp16(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.byteLength / 2);
  for (let i = 0; i < out.length; i++) out[i] = halfToFloat(view.getUint16(i * 2, true));
  return out;
}

// Minimal IEEE-754 half conversion (round-to-nearest-even).
function floatToHalf(v: number): number {
  const f = new Float32Array(1); f[0] = v;
  const u = new Uint32Array(f.buffer)[0];
  const sign = (u >>> 16) & 0x8000;
  const exp = ((u >>> 23) & 0xff) - 127 + 15;
  let mant = u & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | (mant + 0x1000) >> 13;
  } else if (exp >= 31) {
    return sign | 0x7c00 | (mant ? 0x200 : 0);
  }
  return sign | (exp << 10) | ((mant + 0x1000) >> 13);
}

function halfToFloat(h: number): number {
  const sign = (h & 0x8000) << 16;
  const exp = (h & 0x7c00) >> 10;
  const mant = h & 0x03ff;
  let bits: number;
  if (exp === 0) bits = mant ? sign | (((mant << 13) + (127 - 15 - 10) * 0x800000)) : sign;
  else if (exp === 31) bits = sign | 0x7f800000 | (mant << 13);
  else bits = sign | ((exp + 127 - 15) << 23) | (mant << 13);
  const u = new Uint32Array([bits]);
  return new Float32Array(u.buffer)[0];
}

async function get(hash: string): Promise<VectorRow | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vectors', 'readonly');
    const req = tx.objectStore('vectors').get(hash);
    req.onsuccess = () => resolve(req.result as VectorRow | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function getOrPut(
  hash: string,
  vec: Float32Array,
  norm: number,
  modelId: string,
): Promise<{ hash: string; reused: boolean }> {
  const existing = await get(hash);
  if (existing) {
    if (existing.modelId === modelId) return { hash, reused: true };
    log.warn('[vectors] modelId mismatch — overwriting', {
      hash,
      stored: existing.modelId,
      caller: modelId,
    });
  }
  const bytes = encodeFp16(vec);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('vectors', 'readwrite');
    tx.objectStore('vectors').put({ hash, bytes, norm, modelId, createdAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return { hash, reused: false };
}

async function del(hash: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('vectors', 'readwrite');
    tx.objectStore('vectors').delete(hash);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function listHashes(): Promise<string[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vectors', 'readonly');
    const req = tx.objectStore('vectors').getAllKeys();
    req.onsuccess = () => resolve(req.result as string[]);
    req.onerror = () => reject(req.error);
  });
}

async function count(): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vectors', 'readonly');
    const req = tx.objectStore('vectors').count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const vectors = { get, getOrPut, delete: del, listHashes, count };
