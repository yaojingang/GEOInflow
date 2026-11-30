// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { geoLogHistory } from './warehouse-geo-history';

const query = vi.hoisted(() => vi.fn());
vi.mock('./warehouse-report-snapshot', () => ({ warehouseReportQuery: query }));
const cutoff = Date.UTC(2026, 10, 29, 16);
const parts = (names: string[], epoch = '1') => [
  {
    definition: 'table-and-schema',
    epoch,
    valid: 1,
    parts: names.map(name => [name, 'content-' + name]),
  },
];
const segments = [{ segment: 'hours', rows: '12', fingerprint: '123' }];
beforeEach(() => query.mockReset());

it('certifies one pinned read and retains the original score key after a PostgreSQL jsonb round trip', async () => {
  query
    .mockResolvedValueOnce(parts(['a']))
    .mockResolvedValueOnce(segments)
    .mockResolvedValueOnce(parts(['a']));
  const proof = await geoLogHistory('site', cutoff);
  expect(query.mock.calls[1][2].geoParts).toEqual(['a']);
  query.mockClear().mockResolvedValueOnce(parts(['a']));
  const hit = await geoLogHistory('site', cutoff, undefined, {
    ...proof,
    segments: [{ rows: '12', segment: 'hours', fingerprint: '123' }],
  });
  expect(JSON.stringify(hit.segments)).toBe(JSON.stringify(segments));
  expect(query).toHaveBeenCalledTimes(1);
  query
    .mockReset()
    .mockResolvedValueOnce(parts(['a'], '2'))
    .mockResolvedValueOnce(segments)
    .mockResolvedValueOnce(parts(['a'], '2'));
  expect((await geoLogHistory('site', cutoff, undefined, proof)).signature).not.toBe(
    proof.signature,
  );
});

it('discards a pinned read when historical parts change before the proof is saved', async () => {
  const newRows = [{ segment: 'hours', rows: '13', fingerprint: '124' }];
  query
    .mockResolvedValueOnce(parts(['a']))
    .mockResolvedValueOnce(segments)
    .mockResolvedValueOnce(parts(['b']))
    .mockResolvedValueOnce(newRows);
  const result = await geoLogHistory('site', cutoff);
  expect(result).toEqual({ signature: null, segments: newRows });
  expect(query.mock.calls[3][2]).not.toHaveProperty('geoParts');
});

it('uses the original content scan for an unsupported layout or denied metadata and propagates cancellation', async () => {
  for (const mode of ['unsupported', 'denied']) {
    if (mode === 'denied')
      query.mockRejectedValueOnce(Object.assign(new Error('system.parts'), { code: '497' }));
    else query.mockResolvedValueOnce([{ ...parts([])[0], valid: 0 }]);
    query.mockResolvedValueOnce(segments);
    expect(await geoLogHistory('site', cutoff)).toEqual({ signature: null, segments });
  }
  const signal = AbortSignal.abort(new Error('cancelled'));
  query.mockRejectedValueOnce(Object.assign(new Error('system.parts'), { code: '497' }));
  await expect(geoLogHistory('site', cutoff, signal)).rejects.toThrow('cancelled');
});

it('preserves the partial-hour edge in the exact proof', async () => {
  const edge = { segment: 'edge', rows: '2', fingerprint: '9' };
  query
    .mockResolvedValueOnce(parts(['a']))
    .mockResolvedValueOnce([...segments, edge])
    .mockResolvedValueOnce(parts(['a']));
  const { segments: result } = await geoLogHistory('site', cutoff + 1800000);
  expect(result).toEqual([edge, ...segments]);
  expect(query.mock.calls[1][1]).toContain("created_at<{geoEnd:DateTime64(6,'UTC')}");
});
