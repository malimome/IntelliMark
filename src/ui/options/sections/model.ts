import { CONFIG } from '../../../shared/config.js';
import { PROVIDER_PRESETS } from '../../../models/remote.js';
import { KEY_PLACEHOLDER } from '../../../storage/settings-secret.js';
import type { RemoteProvider } from '../../../storage/settings-secret.js';
import type { RpcMethodMap } from '../../../shared/rpc-protocol.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

function buildInputRow(labelText: string, role: string, inputType: string): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'remote-form-field';
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement('input');
  input.type = inputType;
  input.dataset.role = role;
  row.appendChild(label);
  row.appendChild(input);
  return row;
}

export function mountModel(root: HTMLElement, rpc: RpcClient): { unmount: () => void } {
  // ── Local model info ────────────────────────────────────────────────────────
  const localEl = document.createElement('div');
  localEl.className = 'model-info';

  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = 'Local';

  const modelLabel = document.createElement('span');
  modelLabel.appendChild(document.createTextNode('Model: '));
  const modelStrong = document.createElement('strong');
  modelStrong.textContent = CONFIG.MODEL_ID;
  modelLabel.appendChild(modelStrong);

  const deviceSpan = document.createElement('span');
  deviceSpan.textContent = 'Runs on your device.';

  localEl.appendChild(badge);
  localEl.appendChild(modelLabel);
  localEl.appendChild(deviceSpan);

  // ── Remote model configuration section ─────────────────────────────────────
  const remoteSection = document.createElement('div');
  remoteSection.className = 'model-remote-section';

  const remoteHeading = document.createElement('h3');
  remoteHeading.className = 'model-remote-heading';
  remoteHeading.textContent = 'Remote model configuration';

  // Enable remote model toggle
  const toggleRow = document.createElement('div');
  toggleRow.className = 'field';
  const toggleLabel = document.createElement('label');
  const enableCb = document.createElement('input');
  enableCb.type = 'checkbox';
  enableCb.dataset.role = 'remote-enable';
  enableCb.disabled = true;
  toggleLabel.appendChild(enableCb);
  toggleLabel.appendChild(document.createTextNode(' Enable remote model'));
  toggleRow.appendChild(toggleLabel);

  // Inline error span for the toggle (cleared automatically after 5 s).
  const toggleErrorEl = document.createElement('span');
  toggleErrorEl.className = 'toggle-error';
  toggleErrorEl.dataset.role = 'toggle-error';
  toggleRow.appendChild(toggleErrorEl);

  // Provider dropdown
  const providerRow = document.createElement('div');
  providerRow.className = 'remote-form-field';
  const providerLabel = document.createElement('label');
  providerLabel.textContent = 'Provider';
  const providerSelect = document.createElement('select');
  providerSelect.dataset.role = 'provider';
  for (const p of ['openai', 'azure', 'ollama', 'generic'] as const) {
    const opt = document.createElement('option');
    opt.value = p;
    opt.textContent = p.charAt(0).toUpperCase() + p.slice(1);
    providerSelect.appendChild(opt);
  }
  providerRow.appendChild(providerLabel);
  providerRow.appendChild(providerSelect);

  // URL / model inputs
  const baseUrlRow = buildInputRow('Base URL', 'baseUrl', 'text');
  const baseUrlInput = baseUrlRow.querySelector<HTMLInputElement>('[data-role="baseUrl"]')!;

  const embedRow = buildInputRow('Embed model', 'embedModel', 'text');
  const embedInput = embedRow.querySelector<HTMLInputElement>('[data-role="embedModel"]')!;

  const chatRow = buildInputRow('Chat model', 'chatModel', 'text');
  const chatInput = chatRow.querySelector<HTMLInputElement>('[data-role="chatModel"]')!;

  // API key row
  const apiKeyRow = document.createElement('div');
  apiKeyRow.className = 'remote-form-field remote-key-row';
  const apiKeyLabel = document.createElement('label');
  apiKeyLabel.textContent = 'API key';
  const apiKeyInput = document.createElement('input');
  apiKeyInput.type = 'password';
  apiKeyInput.dataset.role = 'apiKey';
  const revealBtn = document.createElement('button');
  revealBtn.type = 'button';
  revealBtn.dataset.role = 'reveal';
  revealBtn.textContent = 'Show';
  const clearKeyBtn = document.createElement('button');
  clearKeyBtn.type = 'button';
  clearKeyBtn.dataset.role = 'clear-key';
  clearKeyBtn.textContent = 'Clear';
  apiKeyRow.appendChild(apiKeyLabel);
  apiKeyRow.appendChild(apiKeyInput);
  apiKeyRow.appendChild(revealBtn);
  apiKeyRow.appendChild(clearKeyBtn);

  // Actions row
  const actionsRow = document.createElement('div');
  actionsRow.className = 'remote-form-actions';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.dataset.role = 'save';
  saveBtn.textContent = 'Save';
  const testBtn = document.createElement('button');
  testBtn.type = 'button';
  testBtn.dataset.role = 'test';
  testBtn.textContent = 'Test connection';
  testBtn.disabled = true;
  actionsRow.appendChild(saveBtn);
  actionsRow.appendChild(testBtn);

  // Inline test result
  const testResultEl = document.createElement('span');
  testResultEl.className = 'model-test-result';
  testResultEl.dataset.role = 'test-result';

  // Form wrapper
  const form = document.createElement('div');
  form.className = 'model-remote-form';
  form.appendChild(providerRow);
  form.appendChild(baseUrlRow);
  form.appendChild(embedRow);
  form.appendChild(chatRow);
  form.appendChild(apiKeyRow);
  form.appendChild(actionsRow);
  form.appendChild(testResultEl);

  remoteSection.appendChild(remoteHeading);
  remoteSection.appendChild(toggleRow);
  remoteSection.appendChild(form);

  root.appendChild(localEl);
  root.appendChild(remoteSection);

  // ── State helpers ───────────────────────────────────────────────────────────
  let canTest = false;

  function setFormDisabled(disabled: boolean): void {
    providerSelect.disabled = disabled;
    baseUrlInput.disabled = disabled;
    embedInput.disabled = disabled;
    chatInput.disabled = disabled;
    apiKeyInput.disabled = disabled;
    revealBtn.disabled = disabled;
    clearKeyBtn.disabled = disabled;
    saveBtn.disabled = disabled;
    testBtn.disabled = disabled || !canTest;
  }

  let toggleErrorTimer: ReturnType<typeof setTimeout> | null = null;
  function showToggleError(msg: string): void {
    toggleErrorEl.textContent = msg;
    if (toggleErrorTimer !== null) clearTimeout(toggleErrorTimer);
    toggleErrorTimer = setTimeout(() => {
      toggleErrorEl.textContent = '';
      toggleErrorTimer = null;
    }, 5000);
  }

  // ── Initial load ────────────────────────────────────────────────────────────
  void Promise.all([
    rpc('remote-config-get'),
    rpc('feature-flag-get', 'REMOTE_MODEL'),
  ]).then(([cfg, enabled]) => {
    enableCb.disabled = false;
    const isEnabled = Boolean(enabled);
    enableCb.checked = isEnabled;

    if (cfg) {
      const c = cfg as { provider: RemoteProvider; baseUrl: string; embedModel: string; chatModel: string; hasKey: boolean };
      providerSelect.value = c.provider;
      baseUrlInput.value = c.baseUrl;
      embedInput.value = c.embedModel;
      chatInput.value = c.chatModel;
      if (c.hasKey) {
        apiKeyInput.placeholder = KEY_PLACEHOLDER;
        canTest = true;
      }
    } else {
      providerSelect.value = 'openai';
    }

    setFormDisabled(!isEnabled);
  });

  // ── Event listeners ─────────────────────────────────────────────────────────
  const ac = new AbortController();

  // Enable toggle
  enableCb.addEventListener('change', async () => {
    const on = enableCb.checked;
    try {
      await rpc('feature-flag-set', 'REMOTE_MODEL', on);
      setFormDisabled(!on);
    } catch (err) {
      enableCb.checked = !on;
      showToggleError(`Failed to update setting: ${String((err as Error)?.message ?? err)}`);
    }
  }, { signal: ac.signal });

  // Provider change → prefill only empty fields
  providerSelect.addEventListener('change', () => {
    const preset = PROVIDER_PRESETS[providerSelect.value as RemoteProvider];
    if (!baseUrlInput.value) baseUrlInput.value = preset.baseUrl;
    if (!embedInput.value) embedInput.value = preset.embedModel;
    if (!chatInput.value) chatInput.value = preset.chatModel;
  }, { signal: ac.signal });

  // Reveal / hide API key
  revealBtn.addEventListener('click', () => {
    if (apiKeyInput.type === 'password') {
      apiKeyInput.type = 'text';
      revealBtn.textContent = 'Hide';
    } else {
      apiKeyInput.type = 'password';
      revealBtn.textContent = 'Show';
    }
  }, { signal: ac.signal });

  // Clear stored API key
  clearKeyBtn.addEventListener('click', async () => {
    const provider = providerSelect.value as RemoteProvider;
    await rpc('remote-key-clear', provider);
    apiKeyInput.value = '';
    apiKeyInput.placeholder = '';
    canTest = false;
    testBtn.disabled = true;
  }, { signal: ac.signal });

  // Save config
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const patch: { provider?: RemoteProvider; baseUrl?: string; embedModel?: string; chatModel?: string } = {};
      if (providerSelect.value) patch.provider = providerSelect.value as RemoteProvider;
      if (baseUrlInput.value) patch.baseUrl = baseUrlInput.value;
      if (embedInput.value) patch.embedModel = embedInput.value;
      if (chatInput.value) patch.chatModel = chatInput.value;
      await rpc('remote-config-set', patch);
      const rawKey = apiKeyInput.value.trim();
      if (rawKey && rawKey !== KEY_PLACEHOLDER) {
        await rpc('remote-key-set', providerSelect.value as RemoteProvider, rawKey);
        apiKeyInput.value = '';
        apiKeyInput.placeholder = KEY_PLACEHOLDER;
      }
      canTest = true;
      testBtn.disabled = false;
    } finally {
      saveBtn.disabled = !enableCb.checked;
    }
  }, { signal: ac.signal });

  // Test connection
  let testResultTimer: ReturnType<typeof setTimeout> | null = null;

  testBtn.addEventListener('click', async () => {
    testResultEl.textContent = 'Testing…';
    testResultEl.style.color = '';
    if (testResultTimer !== null) {
      clearTimeout(testResultTimer);
      testResultTimer = null;
    }
    try {
      const res = await rpc('remote-test-connection');
      const { ok, latencyMs, error } = res as { ok: boolean; latencyMs: number; error?: string };
      if (ok) {
        testResultEl.textContent = `OK ${Math.round(latencyMs)}ms`;
        testResultEl.style.color = 'green';
      } else {
        testResultEl.textContent = `Failed: ${error ?? 'unknown'}`;
        testResultEl.style.color = 'red';
      }
    } catch (err) {
      testResultEl.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
      testResultEl.style.color = 'red';
    }
    testResultTimer = setTimeout(() => {
      testResultEl.textContent = '';
      testResultEl.style.color = '';
      testResultTimer = null;
    }, 5000);
  }, { signal: ac.signal });

  return {
    unmount() {
      ac.abort();
      if (testResultTimer !== null) {
        clearTimeout(testResultTimer);
        testResultTimer = null;
      }
      if (toggleErrorTimer !== null) {
        clearTimeout(toggleErrorTimer);
        toggleErrorTimer = null;
      }
      localEl.remove();
      remoteSection.remove();
    },
  };
}
