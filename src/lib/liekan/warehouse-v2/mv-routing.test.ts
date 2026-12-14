import { describe, expect, it } from 'vitest';
import {
  intervalBoundaryHours,
  isIntegerHourTimezone,
  splitWindowByClosedUtcHours,
  v2LogHourAggWhere,
} from './mv-routing';
import { v2Tables, v2Views, warehouseV2DDL } from './schema';
import { v2NativeRelations } from './relations';
import { QueryCache } from '../upstream/query-cache';

describe('warehouse v2 MV routing & guardrails', () => {
  it('splits closed UTC hours and partial sub-hour edge windows cleanly', () => {
    const start = Date.UTC(2026, 3, 1, 0, 15, 0);
    const end = Date.UTC(2026, 3, 1, 3, 45, 0);
    const split = splitWindowByClosedUtcHours(start, end, true);
    expect(split.hasClosedHours).toBe(true);
    expect(split.closedStartMs).toBe(Date.UTC(2026, 3, 1, 1, 0, 0));
    expect(split.closedEndMs).toBe(Date.UTC(2026, 3, 1, 3, 0, 0));
    expect(split.rawEdges).toEqual([
      { startMs: start, endMs: Date.UTC(2026, 3, 1, 1, 0, 0), endExclusive: true },
      { startMs: Date.UTC(2026, 3, 1, 3, 0, 0), endMs: end, endExclusive: true },
    ]);
  });

  it('produces zero raw edges for exact UTC hour-aligned half-open ranges', () => {
    const start = Date.UTC(2026, 3, 1, 0, 0, 0);
    const end = Date.UTC(2026, 3, 8, 0, 0, 0);
    const split = splitWindowByClosedUtcHours(start, end, true);
    expect(split.hasClosedHours).toBe(true);
    expect(split.closedStartMs).toBe(start);
    expect(split.closedEndMs).toBe(end);
    expect(split.rawEdges).toEqual([]);
  });

  it('detects integer-hour timezones vs non-integer-hour offsets (Asia/Kolkata)', () => {
    const start = Date.UTC(2026, 3, 1, 0, 0, 0);
    const end = Date.UTC(2026, 3, 30, 0, 0, 0);
    expect(isIntegerHourTimezone('Asia/Shanghai', start, end)).toBe(true);
    expect(isIntegerHourTimezone('UTC', start, end)).toBe(true);
    expect(isIntegerHourTimezone('America/New_York', start, end)).toBe(true);
    expect(isIntegerHourTimezone('Asia/Kolkata', start, end)).toBe(false);
    expect(isIntegerHourTimezone('Asia/Kathmandu', start, end)).toBe(false);
  });

  it('identifies UTC hours bisected by mid-hour log-source interval boundaries', () => {
    const alignedUs = String(BigInt(Date.UTC(2026, 3, 1, 2, 0, 0)) * 1000n);
    const midHourUs = String(BigInt(Date.UTC(2026, 3, 1, 5, 23, 10)) * 1000n);
    const bisected = intervalBoundaryHours([
      { source_id: 'src-1', starts_us: alignedUs, ends_us: midHourUs },
    ]);
    expect(bisected).toEqual([Date.UTC(2026, 3, 1, 5, 0, 0)]);
  });

  it('includes verification and self-check predicates in v2LogHourAggWhere', () => {
    const sql = v2LogHourAggWhere(
      { crawlerIdentityScope: 'verified_identity', crawlerMetricsVersion: 1 },
      'a',
    );
    expect(sql).toContain("a.verification IN ('verified_range', 'verified_dns', 'verified_edge')");
    expect(sql).toContain('NOT a.is_self_check');
  });

  it('declares extended v2 log & dual-tier visit AggregatingMergeTree tables and MVs', () => {
    const ddl = warehouseV2DDL().join('\n');
    expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${v2Tables.logHourAggV2}`);
    expect(ddl).toContain(`CREATE MATERIALIZED VIEW IF NOT EXISTS ${v2Views.logHourAggV2}`);
    expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${v2Tables.visitEntryAgg}`);
    expect(ddl).toContain(`CREATE MATERIALIZED VIEW IF NOT EXISTS ${v2Views.visitEntryAgg}`);
    expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${v2Tables.visitHourAgg}`);
    expect(ddl).toContain(`CREATE MATERIALIZED VIEW IF NOT EXISTS ${v2Views.visitHourAgg}`);
    expect(ddl).toContain('v2_log_path_ngram');
    expect(ddl).toContain('v2_log_ua_ngram');
    expect(ddl).toContain('minIfState(created_at');
    expect(ddl).not.toContain('9999-12-31');
  });

  it('prunes unreferenced CTEs in v2NativeRelations while retaining transitive dependencies', () => {
    const onlyEvents = v2NativeRelations(undefined, 'SELECT count() FROM website_event');
    expect(onlyEvents).toHaveLength(1);
    expect(onlyEvents[0]).toMatch(/^website_event AS /);

    const withPivot = v2NativeRelations(undefined, 'SELECT * FROM event_data_pivot');
    expect(withPivot.map(r => r.split(' ')[0])).toEqual([
      'website_event',
      'event_data',
      'event_data_pivot',
    ]);
  });

  it('serves stale-while-revalidate hits immediately and refreshes in background', async () => {
    let clock = 1000;
    const cache = new QueryCache(16, 1024 * 1024, () => clock);
    let loads = 0;
    const load = async () => ({ count: ++loads });

    const first = await cache.read('k1', 100, ['website:1'], load, false, 500);
    expect(first.status).toBe('miss');
    expect(first.value).toEqual({ count: 1 });

    // Advance past soft TTL (100ms) but within hard stale window (500ms)
    clock = 1200;
    const stale = await cache.read('k1', 100, ['website:1'], load, false, 500);
    expect(stale.status).toBe('stale');
    expect(stale.value).toEqual({ count: 1 });

    // Wait a microtask for background refresh to complete
    await new Promise(resolve => setTimeout(resolve, 10));
    const refreshed = await cache.read('k1', 100, ['website:1'], load, false, 500);
    expect(refreshed.status).toBe('hit');
    expect(refreshed.value).toEqual({ count: 2 });
  });
});
