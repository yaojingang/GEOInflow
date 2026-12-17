import { expect, it, vi } from 'vitest';
import { WarehouseConflict } from '../lib/liekan/warehouse/control-db';
import { runAnalyticsMaintenance } from './analytics-maintenance';

it('runs later maintenance after an earlier failure and logs only diagnostic metadata', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const pumpAnalysisBuilds = vi.fn(async () => {});
  try {
    await runAnalyticsMaintenance({
      bootstrapAnalysisHistory: async () => {
        throw new TypeError('private connection details');
      },
      pumpAnalysisBuilds,
    });

    expect(pumpAnalysisBuilds).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        event: 'analytics-maintenance-failed',
        step: 'bootstrapAnalysisHistory',
        errorType: 'TypeError',
      }),
    );
  } finally {
    log.mockRestore();
  }
});

it('executes ordered step tuples and rethrows WarehouseConflict immediately', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const events: string[] = [];
  try {
    await expect(
      runAnalyticsMaintenance([
        [
          'pumpAnalysisQueries',
          async () => {
            events.push('queries-1');
          },
        ],
        [
          'reconcileAnalysisRollups',
          async () => {
            throw new WarehouseConflict('warehouse-authority-frozen');
          },
        ],
        [
          'pumpAnalysisBuilds',
          async () => {
            events.push('builds');
          },
        ],
      ]),
    ).rejects.toThrow(WarehouseConflict);

    expect(events).toEqual(['queries-1']);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
