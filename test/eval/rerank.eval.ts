/**
 * Offline re-rank benchmark harness.
 *
 * Measures whether remote re-rank improves top-1 / top-3 accuracy on a small
 * curated fixture set. Runs deterministically in Node using recorded responses;
 * set RUN_REAL=1 (+ REMOTE_BASE_URL / REMOTE_API_KEY / REMOTE_CHAT_MODEL) to
 * exercise a live endpoint instead.
 *
 * Run via: pnpm test:eval
 */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { rerankTop20, _clearRerankCacheForTest } from '../../src/query/rerank.js';
import type { RemoteConfig } from '../../src/models/remote.js';
import fixturesRaw from './fixtures/rerank-fixtures.json';
import responsesRaw from './fixtures/rerank-responses.json';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Candidate {
  id: string;
  title: string;
  url: string;
  snippet: string;
}

interface Fixture {
  query: string;
  candidates: Candidate[];
  expectedTop1: string;
  expectedTop3: string[];
}

interface FixtureResult {
  query: string;
  expectedTop1: string;
  baselinePos: number;
  rerankPos: number;
  top3BaselineHits: number;
  top3RerankHits: number;
  top3Size: number;
}

// ─── Hoist mocks ─────────────────────────────────────────────────────────────

const { mockRerank, mockCreateRemoteClient, mockGetFeatureFlag, mockGetRemoteConfig, mockGetRemoteApiKey } =
  vi.hoisted(() => {
    const mockRerank = vi.fn<(query: string, candidates: Array<{ id: string; text: string }>) => Promise<string[]>>();
    const mockCreateRemoteClient = vi.fn(() => ({ rerank: mockRerank }));
    return {
      mockRerank,
      mockCreateRemoteClient,
      mockGetFeatureFlag: vi.fn<() => Promise<boolean>>(),
      mockGetRemoteConfig: vi.fn<() => Promise<Omit<RemoteConfig, 'apiKey'> | null>>(),
      mockGetRemoteApiKey: vi.fn<() => Promise<string | null>>(),
    };
  });

vi.mock('../../src/models/remote.js', async (importOriginal) => {
  if (process.env.RUN_REAL === '1') {
    return importOriginal<typeof import('../../src/models/remote.js')>();
  }
  return { createRemoteClient: mockCreateRemoteClient };
});

vi.mock('../../src/shared/features.js', () => ({ getFeatureFlag: mockGetFeatureFlag }));
vi.mock('../../src/storage/remote-config.js', () => ({ getRemoteConfig: mockGetRemoteConfig }));
vi.mock('../../src/storage/settings-secret.js', () => ({ getRemoteApiKey: mockGetRemoteApiKey }));

// ─── Fixture / response loading ───────────────────────────────────────────────

const RUN_REAL = process.env.RUN_REAL === '1';
const fixtures = fixturesRaw as Fixture[];
const responses = responsesRaw as Record<string, string[]>;

const FAKE_CFG: Omit<RemoteConfig, 'apiKey'> = {
  provider: 'generic',
  baseUrl: process.env.REMOTE_BASE_URL ?? 'https://api.openai.com/v1',
  embedModel: 'text-embedding-3-small',
  chatModel: process.env.REMOTE_CHAT_MODEL ?? 'gpt-4o-mini',
};

// ─── Shared results (filled in beforeAll) ─────────────────────────────────────

const results: FixtureResult[] = [];
let baselineTop1Count = 0;
let rerankTop1Count = 0;
let baselineTop3Total = 0;
let rerankTop3Total = 0;

// ─── Describe ────────────────────────────────────────────────────────────────

describe('rerank eval — top-1 and top-3 accuracy uplift', () => {
  beforeAll(async () => {
    // Always mock feature-flag, config, and key (these require IDB which isn't available in tests).
    mockGetFeatureFlag.mockResolvedValue(true);
    mockGetRemoteConfig.mockResolvedValue(FAKE_CFG);
    mockGetRemoteApiKey.mockResolvedValue(
      RUN_REAL ? (process.env.REMOTE_API_KEY ?? '') : 'test-api-key',
    );

    // In offline mode, wire the mock rerank to return canned responses by query.
    if (!RUN_REAL) {
      mockRerank.mockImplementation((query) => {
        const orderedIds = responses[query];
        if (!orderedIds) {
          return Promise.reject(new Error(`No canned response for query: "${query}"`));
        }
        return Promise.resolve(orderedIds);
      });
    }

    for (const [i, fixture] of fixtures.entries()) {
      _clearRerankCacheForTest();

      const rerankCandidates = fixture.candidates.map(c => ({
        id: c.id,
        text: `${c.title} — ${c.snippet}`,
      }));

      const rerankResult = await rerankTop20({
        refineToken: `eval-${i}`,
        query: fixture.query,
        candidates: rerankCandidates,
      });

      // Baseline: original candidate order (candidates[0] = "baseline top-1")
      const baselineIds = rerankCandidates.map(c => c.id);
      const baselineTop1Hit = baselineIds[0] === fixture.expectedTop1 ? 1 : 0;
      const rerankTop1Hit = rerankResult.orderedIds[0] === fixture.expectedTop1 ? 1 : 0;

      const top3Baseline = new Set(baselineIds.slice(0, 3));
      const top3Rerank = new Set(rerankResult.orderedIds.slice(0, 3));
      const baselineTop3Hits = fixture.expectedTop3.filter(id => top3Baseline.has(id)).length;
      const rerankTop3Hits = fixture.expectedTop3.filter(id => top3Rerank.has(id)).length;

      baselineTop1Count += baselineTop1Hit;
      rerankTop1Count += rerankTop1Hit;
      baselineTop3Total += baselineTop3Hits;
      rerankTop3Total += rerankTop3Hits;

      results.push({
        query: fixture.query,
        expectedTop1: fixture.expectedTop1,
        baselinePos: baselineIds.indexOf(fixture.expectedTop1) + 1,
        rerankPos: rerankResult.orderedIds.indexOf(fixture.expectedTop1) + 1,
        top3BaselineHits: baselineTop3Hits,
        top3RerankHits: rerankTop3Hits,
        top3Size: fixture.expectedTop3.length,
      });
    }
  }, 60_000);

  it('prints per-fixture summary table', () => {
    const n = fixtures.length;
    const baselineTop1Acc = (baselineTop1Count / n).toFixed(2);
    const rerankTop1Acc = (rerankTop1Count / n).toFixed(2);
    const baselineTop3Recall = (baselineTop3Total / (n * 3)).toFixed(2);
    const rerankTop3Recall = (rerankTop3Total / (n * 3)).toFixed(2);

    const header = ['Query', 'Exp.Top1', 'BL Pos', 'RR Pos', 'BL Top3', 'RR Top3'].join(' | ');
    const divider = header.replace(/[^|]/g, '-');
    const rows = results.map(r =>
      [
        r.query.slice(0, 36).padEnd(36),
        r.expectedTop1.padEnd(8),
        `${r.baselinePos}`.padStart(6),
        `${r.rerankPos}`.padStart(6),
        `${r.top3BaselineHits}/${r.top3Size}`.padStart(7),
        `${r.top3RerankHits}/${r.top3Size}`.padStart(7),
      ].join(' | '),
    );

    const summary = [
      '',
      `  Mode: ${RUN_REAL ? 'REAL endpoint' : 'offline (canned responses)'}`,
      '',
      `  ${header}`,
      `  ${divider}`,
      ...rows.map(r => `  ${r}`),
      '',
      `  Top-1 accuracy   baseline=${baselineTop1Acc}  rerank=${rerankTop1Acc}`,
      `  Top-3 recall     baseline=${baselineTop3Recall}  rerank=${rerankTop3Recall}`,
      '',
    ].join('\n');

    console.info(summary);

    // Always true — just ensures the table is printed
    expect(results.length).toBe(fixtures.length);
  });

  it('re-rank top-1 accuracy strictly beats baseline', () => {
    const n = fixtures.length;
    const baselineAcc = baselineTop1Count / n;
    const rerankAcc = rerankTop1Count / n;
    expect(
      rerankAcc,
      `re-rank top-1 (${rerankAcc.toFixed(2)}) must exceed baseline (${baselineAcc.toFixed(2)})`,
    ).toBeGreaterThan(baselineAcc);
  });

  it('re-rank top-3 recall strictly beats baseline', () => {
    const maxHits = fixtures.length * 3;
    const baselineRecall = baselineTop3Total / maxHits;
    const rerankRecall = rerankTop3Total / maxHits;
    expect(
      rerankRecall,
      `re-rank top-3 recall (${rerankRecall.toFixed(2)}) must exceed baseline (${baselineRecall.toFixed(2)})`,
    ).toBeGreaterThan(baselineRecall);
  });
});
