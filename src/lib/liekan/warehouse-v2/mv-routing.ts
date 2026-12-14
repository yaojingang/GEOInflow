import { formatInTimeZone } from 'date-fns-tz';
import type { CrawlerMetricOptions } from '../contracts/crawler-metrics';
import { v2Tables } from './schema';

const HOUR_MS = 3_600_000;
const HOUR_US = 3_600_000_000n;

export type TimeSegment = {
  startMs: number;
  endMs: number;
  endExclusive: boolean;
};

export type WindowHourSplit = {
  /** Closed full UTC hours [closedStartMs, closedEndMs) eligible for hourly MV reads. */
  closedStartMs: number;
  closedEndMs: number;
  hasClosedHours: boolean;
  /** Partial sub-hour windows at head/tail that must read raw fact tables. */
  rawEdges: TimeSegment[];
};

export function v2MvReadEnabled(): boolean {
  return process.env.LIEKAN_V2_MV_READ === '1';
}

export function v2VisitAggEnabled(): boolean {
  return process.env.LIEKAN_V2_VISIT_AGG === '1';
}

/**
 * Splits a millisecond query window into exact closed UTC hours (for MV reads)
 * plus at most two sub-hour edge segments (for raw table fallback).
 */
export function splitWindowByClosedUtcHours(
  startMs: number,
  endMs: number,
  endExclusive: boolean,
): WindowHourSplit {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs < startMs) {
    return {
      closedStartMs: 0,
      closedEndMs: 0,
      hasClosedHours: false,
      rawEdges: [],
    };
  }
  if (endExclusive && endMs === startMs) {
    return {
      closedStartMs: 0,
      closedEndMs: 0,
      hasClosedHours: false,
      rawEdges: [],
    };
  }

  const closedStartMs = Math.ceil(startMs / HOUR_MS) * HOUR_MS;
  // For inclusive endMs, an hour [H, H + HOUR_MS) is fully covered only if endMs >= H + HOUR_MS - 1
  // AND there are no microseconds beyond endMs in that millisecond; conservatively require
  // closedEndMs <= Math.floor(endMs / HOUR_MS) * HOUR_MS so sub-ms boundary rows stay exact.
  const closedEndMs = Math.floor(endMs / HOUR_MS) * HOUR_MS;

  if (closedEndMs <= closedStartMs) {
    return {
      closedStartMs: 0,
      closedEndMs: 0,
      hasClosedHours: false,
      rawEdges: [{ startMs, endMs, endExclusive }],
    };
  }

  const rawEdges: TimeSegment[] = [];
  if (startMs < closedStartMs) {
    rawEdges.push({ startMs, endMs: closedStartMs, endExclusive: true });
  }
  if (endExclusive ? closedEndMs < endMs : closedEndMs <= endMs) {
    rawEdges.push({ startMs: closedEndMs, endMs, endExclusive });
  }

  return {
    closedStartMs,
    closedEndMs,
    hasClosedHours: true,
    rawEdges,
  };
}

/**
 * Guardrail 1: Checks whether the timezone uses integer-hour UTC offsets across [startMs, endMs].
 * Non-integer offsets (e.g. Asia/Kolkata +05:30) split UTC hours across local calendar days.
 */
export function isIntegerHourTimezone(timezone: string, startMs: number, endMs: number): boolean {
  try {
    const midMs = Math.floor((startMs + endMs) / 2);
    for (const ts of [startMs, midMs, endMs]) {
      const offset = formatInTimeZone(ts, timezone, 'xxx'); // e.g. +08:00, +05:30, -04:00
      const match = /^[+-]\d{2}:(\d{2})$/.exec(offset);
      if (!match || match[1] !== '00') return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Guardrail 2: Identifies UTC hours bisected by automatic log-source interval boundaries.
 * Any hour containing a mid-hour start or end boundary must fall back to ch_v2_logs.
 */
export function intervalBoundaryHours(
  intervals: readonly { source_id: string; starts_us: string; ends_us: string | null }[],
): number[] {
  const bisected = new Set<number>();
  for (const interval of intervals) {
    for (const raw of [interval.starts_us, interval.ends_us]) {
      if (!raw) continue;
      try {
        const us = BigInt(raw);
        if (us >= 0n && us % HOUR_US !== 0n) {
          const hourMs = Number((us / HOUR_US) * 3_600_000n);
          if (Number.isSafeInteger(hourMs)) bisected.add(hourMs);
        }
      } catch {
        // Ignore unparseable sentinel bounds
      }
    }
  }
  return [...bisected].sort((a, b) => a - b);
}

/**
 * Builds the ClickHouse WHERE clause for ch_v2_log_hour_agg_v2 aligned with
 * crawlerIdentityScope, crawlerMetricsVersion, and non-bisected log intervals.
 */
export function v2LogHourAggWhere(
  metrics: CrawlerMetricOptions = { crawlerIdentityScope: 'all' },
  alias = 'a',
): string {
  const identity =
    metrics.crawlerIdentityScope === 'verified_identity'
      ? `AND ${alias}.verification IN ('verified_range', 'verified_dns', 'verified_edge')`
      : metrics.crawlerIdentityScope === 'verified_range'
        ? `AND ${alias}.verification = 'verified_range'`
        : '';
  const selfCheck = metrics.crawlerMetricsVersion === 1 ? `AND NOT ${alias}.is_self_check` : '';
  const interval = `arrayExists(i -> toUnixTimestamp64Micro(toDateTime64(${alias}.hour, 6, 'UTC')) >= toInt64(i.2)
    AND toUnixTimestamp64Micro(toDateTime64(${alias}.hour, 6, 'UTC')) < toInt64(i.3)
    AND (NOT ${alias}.has_source OR ${alias}.source_id = i.1),
    arrayZip({wh_interval_source:Array(UUID)}, {wh_interval_start:Array(String)}, {wh_interval_end:Array(String)}))`;
  const sourceClause = `((NOT ${alias}.has_source AND NOT ${interval}) OR (${alias}.has_source AND ${interval}))`;
  return `${alias}.website_id = {wh_site:UUID} AND ${alias}.epoch = {wh_epoch:UInt64}
    AND ${alias}.hour >= toStartOfHour({mvStart:DateTime64(6,'UTC')})
    AND ${alias}.hour < toStartOfHour({mvEnd:DateTime64(6,'UTC')})
    ${identity} ${selfCheck} AND ${sourceClause}`;
}

export function v2LogHourAggTable(): string {
  return v2Tables.logHourAggV2;
}
