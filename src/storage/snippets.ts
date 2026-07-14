export class NotImplementedError extends Error {
  constructor(phase: string) {
    super(`NotImplemented(${phase})`);
    this.name = 'NotImplementedError';
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function getOrPut(_hash: string, _text: string): Promise<string> {
  throw new NotImplementedError('Phase 3');
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function getByHash(_hash: string): Promise<undefined> {
  return undefined;
}

async function count(): Promise<number> {
  return 0; // snippets store deferred to Phase 3
}

export const snippets = { getOrPut, getByHash, count };
