import { rpc } from '../shared/rpc.js';

async function boot() {
  const status = document.getElementById('status');
  if (!status) return;
  try {
    const reply = await rpc<string>('ping');
    status.textContent = reply;
  } catch (err) {
    status.textContent = `error: ${(err as Error).message}`;
  }
}

void boot();
