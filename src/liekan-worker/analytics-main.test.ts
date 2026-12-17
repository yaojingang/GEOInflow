// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  events: [] as string[],
  history: vi.fn(),
  geoJob: vi.fn(async (_jobData: unknown, _boss: unknown) => {}),
  geoDelivery: vi.fn(async (_job: unknown, _boss: unknown) => {}),
  workers: new Map<string, (jobs: any[]) => Promise<void>>(),
}));
vi.mock('pg-boss', () => ({
  PgBoss: class {
    on() {}
    async start() {}
    async work(name: string, _options: unknown, handler: (jobs: any[]) => Promise<void>) {
      m.workers.set(name, handler);
    }
  },
}));
vi.mock('node:fs/promises', () => ({ writeFile: async () => {} }));
vi.mock('../lib/prisma', () => ({ default: { client: {} } }));
vi.mock('../lib/liekan/log-ingestion/queue', () => ({ QUEUE_SCHEMA: 'synthetic' }));
vi.mock('../lib/liekan/upstream/analytics-engine-worker', () => ({
  pumpAnalyticsEngine: async () => {},
}));
vi.mock('../lib/liekan/upstream/analysis-expansion', () => ({
  probeAnalysisExpansion: async () => {},
}));
vi.mock('../lib/liekan/upstream/analysis-queries', () => ({
  pumpAnalysisQueries: async () => {
    m.events.push('queries');
  },
  processAnalysisQueryDelivery: async () => {},
}));
vi.mock('../lib/liekan/upstream/dashboard-snapshots', () => ({
  pumpDashboardDemand: async (dispatch?: () => Promise<void>) => {
    m.events.push('dashboard-batch-1');
    await dispatch?.();
    m.events.push('dashboard-batch-2');
  },
}));
vi.mock('../lib/liekan/upstream/analysis-build-queue', () => ({
  pumpAnalysisBuilds: async () => {
    m.events.push('builds');
  },
  processAnalysisBuild: async () => {},
}));
vi.mock('../lib/liekan/upstream/analysis-rollups-worker', () => ({
  bootstrapAnalysisHistory: () => m.history(),
  reconcileAnalysisRollups: async () => {
    m.events.push('reconcile');
  },
}));
vi.mock('../lib/liekan/upstream/analysis-background', () => ({
  withAnalysisPermit: async () => {},
}));
vi.mock('../lib/liekan/upstream/geo-weight-snapshots', () => ({
  GEO_SNAPSHOT_QUEUE: 'synthetic-geo',
  processGeoSnapshotJob: m.geoJob,
  processGeoSnapshotDelivery: m.geoDelivery,
  reconcileGeoSnapshots: async () => {},
}));
vi.mock('../lib/liekan/upstream/analytics-hot', () => ({
  ANALYTICS_QUEUE: 'synthetic-hot',
  pumpAnalyticsHot: async () => {
    m.events.push('hot');
  },
}));
vi.mock('../lib/liekan/upstream/analytics-redis', () => ({ analyticsRedis: {} }));
vi.mock('./analytics-refresh', () => ({
  processAnalyticsRefresh: async () => {},
  readAnalyticsHotStrongVersion: async () => '',
}));
vi.mock('../lib/liekan/upstream/storage-retention', () => ({
  pumpStorageRetention: async () => {},
}));
vi.mock('../lib/liekan/upstream/analytics-input-summary', () => ({
  maintainAnalyticsInputSummaries: async () => {},
}));

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('dispatches queued reads before blocked history discovery and between dashboard batches', async () => {
  vi.useFakeTimers();
  vi.spyOn(process, 'on').mockReturnValue(process);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  m.history.mockImplementation(async () => {
    m.events.push('history');
    await gate;
  });
  await import('./analytics-main');
  expect(m.events).toEqual(['queries', 'history']);
  release();
  await vi.waitFor(() => expect(m.events.at(-1)).toBe('hot'));
  expect(m.events).toEqual([
    'queries',
    'history',
    'queries',
    'reconcile',
    'dashboard-batch-1',
    'queries',
    'dashboard-batch-2',
    'queries',
    'builds',
    'hot',
  ]);
});

it('routes GEO snapshot deliveries through processGeoSnapshotDelivery when Postgres-only', async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(process, 'on').mockReturnValue(process);
  m.events.length = 0;
  m.workers.clear();
  m.geoJob.mockClear();
  m.geoDelivery.mockClear();
  m.history.mockResolvedValue(undefined);
  await import('./analytics-main');
  const handler = m.workers.get('synthetic-geo');
  expect(handler).toBeDefined();
  const job = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'synthetic-geo',
    data: { headId: '00000000-0000-4000-8000-000000000002' },
    retryCount: 0,
    expireInSeconds: 120,
    heartbeatSeconds: null,
    signal: new AbortController().signal,
  };
  await handler?.([job]);
  expect(m.geoDelivery).toHaveBeenCalledOnce();
  expect(m.geoDelivery.mock.calls[0]?.[0]).toBe(job);
  expect(m.geoJob).not.toHaveBeenCalled();
});
