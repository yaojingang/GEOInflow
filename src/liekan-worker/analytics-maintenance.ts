import { WarehouseConflict } from '../lib/liekan/warehouse/control-db';

export type AnalyticsMaintenanceStep = readonly [string, () => Promise<unknown>];

export async function runAnalyticsMaintenance(
  steps: Record<string, () => Promise<unknown>> | readonly AnalyticsMaintenanceStep[],
) {
  const entries = Array.isArray(steps) ? steps : Object.entries(steps);
  for (const [step, run] of entries) {
    try {
      await run();
    } catch (error) {
      if (error instanceof WarehouseConflict) throw error;
      console.error(
        JSON.stringify({
          event: 'analytics-maintenance-failed',
          step,
          errorType: error instanceof Error ? error.constructor.name : typeof error,
        }),
      );
    }
  }
}
