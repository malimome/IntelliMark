type Meta = Record<string, unknown>;

export const log = {
  info: (msg: string, meta?: Meta) => console.info('[intellimark]', msg, meta ?? ''),
  warn: (msg: string, meta?: Meta) => console.warn('[intellimark]', msg, meta ?? ''),
  error: (msg: string, meta?: Meta) => console.error('[intellimark]', msg, meta ?? '')
};
