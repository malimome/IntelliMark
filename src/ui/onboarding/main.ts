import { rpc as rpcRaw } from '../shared/rpc.js';
import type { RpcMethodMap } from '../../shared/rpc-protocol.js';
import { mountWelcome } from './steps/welcome.js';
import { mountPermissions } from './steps/permissions.js';
import { mountIndexing } from './steps/indexing.js';
import { mountShortcut } from './steps/shortcut.js';
import type { StepDeps, StepMounted } from './steps/types.js';

type RpcClient = <M extends keyof RpcMethodMap>(
  method: M,
  ...args: RpcMethodMap[M]['args']
) => Promise<RpcMethodMap[M]['result']>;

const rpc = rpcRaw as unknown as RpcClient;

const TOTAL_STEPS = 4;
let currentStep = 0;
let mounted: StepMounted | null = null;

const stepRoot = document.getElementById('step-root')!;
const dotsRoot = document.getElementById('progress-dots')!;

function renderDots(): void {
  dotsRoot.innerHTML = '';
  for (let i = 0; i < TOTAL_STEPS; i++) {
    const dot = document.createElement('div');
    dot.className = 'dot' + (i === currentStep ? ' active' : '');
    dotsRoot.appendChild(dot);
  }
}

function goTo(step: number): void {
  mounted?.unmount();
  mounted = null;
  stepRoot.innerHTML = '';
  currentStep = step;
  renderDots();

  const deps: StepDeps = {
    rpc,
    onNext: () => goTo(currentStep + 1),
    onSkip: () => goTo(currentStep + 1),
    onFinish: () => {
      window.close();
      // In case close is blocked, show a fallback message
      setTimeout(() => {
        stepRoot.innerHTML = '<p>Setup complete. You may close this tab.</p>';
      }, 300);
    },
  };

  switch (step) {
    case 0: mounted = mountWelcome(stepRoot, deps); break;
    case 1: mounted = mountPermissions(stepRoot, deps); break;
    case 2: mounted = mountIndexing(stepRoot, deps); break;
    case 3: mounted = mountShortcut(stepRoot, deps); break;
    default:
      stepRoot.innerHTML = '<p>Setup complete. You may close this tab.</p>';
  }
}

goTo(0);
