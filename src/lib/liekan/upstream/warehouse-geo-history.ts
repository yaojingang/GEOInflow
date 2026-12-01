import { createHash } from 'node:crypto';
import { pendingBeforeSql } from '../log-ingestion/pending';
import { warehouseTime } from '../warehouse/fact-input';
import { geoLogFingerprint, v2Tables } from '../warehouse-v2/schema';
import { warehouseReportQuery } from './warehouse-report-snapshot';
import type { AiTx } from './ai-db';

type Segment = { segment: string; rows: string; fingerprint: string };
export type GeoHistoryProof = { signature: string | null; segments: Segment[] };

// Bound the part-name parameter on a pinned content scan. If it would exceed
// this budget, the unrestricted authoritative query remains available.
const maxPinnedParts = 256;

// Immutable parts are created by every writer, including direct native imports.
// Only this table layout identifies created_at as the physical min/max time key.
async function historicalParts(site: string, end: number, signal?: AbortSignal) {
  const [row] = await warehouseReportQuery<{
    definition: string;
    epoch: string;
    valid: number;
    parts: [string, string][];
  }>(
    site,
    `WITH toDateTime64({cutoff:String},6,'UTC') AS cutoff,
      toString(toYYYYMM(cutoff)) AS month,
      (partition_id < month OR (partition_id = month AND
        (min_time = 0 OR toString(toYYYYMM(toTimeZone(min_time,'UTC'))) != month OR min_time < cutoff))) AS historical
    SELECT (SELECT concat(toString(uuid),':',hex(SHA256(create_table_query)))
            FROM system.tables WHERE database=currentDatabase() AND name={table:String}
              AND engine='ReplacingMergeTree' AND partition_key='toYYYYMM(created_at)'
              AND uuid != toUUID('00000000-0000-0000-0000-000000000000')) AS definition,
      toString({wh_epoch:UInt64}) AS epoch,
      count()>0 AND countIf(NOT match(partition_id,'^[0-9]{6}$'))=0
        AND countIf(historical AND (empty(hash_of_all_files) OR hash_of_all_files=repeat('0',32)))=0
        AND countIf(historical)<=${maxPinnedParts} AND NOT getSetting('apply_mutations_on_fly') AS valid,
      arraySort(groupArrayIf(${maxPinnedParts})((name,hash_of_all_files),historical)) AS parts
    FROM system.parts WHERE active AND database=currentDatabase() AND table={table:String}`,
    { cutoff: warehouseTime(new Date(end)), table: v2Tables.logs },
    { signal, traceStage: 'geo-history-parts' },
  );
  if (!row?.definition || !Number(row.valid)) return null;
  const signature = createHash('sha256')
    .update(JSON.stringify([1, site, end, row.epoch, row.definition, row.parts]))
    .digest('hex');
  return { signature, names: row.parts.map(([name]) => name) };
}

// The first eligible observation can precede every scoring window.
async function exactHistory(site: string, end: number, signal?: AbortSignal, parts?: string[]) {
  const hour = Math.floor(end / 3600000) * 3600000;
  const scope = `FROM ${v2Tables.logs} WHERE website_id={wh_site:UUID}
    AND epoch={wh_epoch:UInt64} AND _deleted=0
    ${parts ? 'AND _part IN {geoParts:Array(String)}' : ''}`;
  const counts = `count() AS rows, toString(${geoLogFingerprint}) AS fingerprint`;
  const rows = await warehouseReportQuery<Segment>(
    site,
    `SELECT 'hours' AS segment, ${counts} ${scope} AND hour < {geoHour:DateTime('UTC')}
     ${
       hour === end
         ? ''
         : `UNION ALL SELECT 'edge' AS segment, ${counts} ${scope}
      AND hour={geoHour:DateTime('UTC')} AND created_at<{geoEnd:DateTime64(6,'UTC')}`
}`,
    {
      geoHour: warehouseTime(new Date(hour)).slice(0, 19),
      geoEnd: warehouseTime(new Date(end)),
      ...(parts ? { geoParts: parts } : {}),
    },
    { signal, traceStage: 'geo-history-content' },
  );
  if (rows.length !== (hour === end ? 1 : 2)) throw new Error('geo-history-incomplete');
  return rows.sort((a, b) => a.segment.localeCompare(b.segment));
}

// A physical change can be a merge with identical business data. Keep the exact
// content digest as the score key so this does not trigger a new score.
export async function geoLogHistory(
  site: string,
  end: number,
  signal?: AbortSignal,
  saved?: GeoHistoryProof,
  reuseParts = true,
): Promise<GeoHistoryProof> {
  if (!reuseParts) return { signature: null, segments: await exactHistory(site, end, signal) };
  const manifest = async () => {
    try {
      return await historicalParts(site, end, signal);
    } catch (err) {
      signal?.throwIfAborted();
      // Older or restricted ClickHouse installations can still read the facts.
      const code = (err as { code?: unknown })?.code;
      if (['497', '47', '60', '115', '46'].includes(String(code))) return null;
      throw err;
    }
  };
  const before = await manifest();
  if (before && saved?.signature === before.signature && Array.isArray(saved.segments)) {
    // jsonb does not retain object key order. Match the exact SQL column order
    // used by the existing score digest, including scores saved before migration 106.
    return {
      signature: before.signature,
      segments: saved.segments.map(({ segment, rows, fingerprint }) => ({
        segment,
        rows,
        fingerprint,
      })),
    };
  }
  if (before) {
    const segments = await exactHistory(site, end, signal, before.names);
    if ((await manifest())?.signature === before.signature)
      return { signature: before.signature, segments };
  }
  // Parts changed while establishing the proof. Read the current data without
  // a part restriction and never persist a certificate for an uncertain read.
  return { signature: null, segments: await exactHistory(site, end, signal) };
}

// Keep one flag per scoring window: a newer pending batch cannot mask an older backfill.
export const geoPendingWindowsSql = `ARRAY(SELECT EXISTS(
    SELECT 1 FROM liekan_ingest_batch WHERE website_id=$1 AND ${pendingBeforeSql('cutoff')}
  ) FROM unnest($2::timestamptz[]) AS windows(cutoff) ORDER BY cutoff)`;

// Interval bounds are clipped at the historical cutoff. Progress after that cutoff
// cannot affect this score. Archived rule/registry/range payloads are immutable;
// include their PG row versions to also detect replacement or removal.
export async function geoControlHistory(tx: AiTx, site: string, start: number, end: number) {
  const [row] = await tx.query<{ revision: string }>(
    `SELECT md5(jsonb_build_array(
        (SELECT policy_revision FROM liekan_log_state WHERE website_id=$1),
        ARRAY(SELECT jsonb_build_array(source_id, greatest(starts_at,$2),least(ends_at,$3),state,
            evidence->>'basis',evidence->>'classificationVersion',evidence->>'sourceVersion') AS q
          FROM liekan_crawler_quality WHERE website_id=$1 AND starts_at<$3 AND ends_at>$2 ORDER BY q),
        ARRAY(SELECT jsonb_build_array(source_id,starts_at,least(ends_at,$3),ends_at IS NULL) AS i
          FROM liekan_log_interval WHERE website_id=$1 AND starts_at<$3 ORDER BY i),
        ARRAY(SELECT jsonb_build_array(id,domain) FROM liekan_log_source WHERE website_id=$1 ORDER BY id),
        ARRAY(SELECT jsonb_build_array(version,xmin::text) FROM liekan_crawler_rule_version WHERE website_id=$1 ORDER BY version),
        ARRAY(SELECT jsonb_build_array(version,xmin::text) FROM liekan_crawler_registry_version ORDER BY version),
        ARRAY(SELECT jsonb_build_array(version,xmin::text) AS r FROM liekan_crawler_range_snapshot ORDER BY r),
        (SELECT version FROM liekan_crawler_registry_current WHERE id=1)
      )::text) AS revision`,
    site,
    new Date(start),
    new Date(end),
  );
  return row.revision;
}
