import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LiekanError } from '../upstream/errors';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  query: vi.fn(),
  rows: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  open: vi.fn(),
}));
vi.mock('../upstream/server', async () => ({
  ...(await vi.importActual('../upstream/errors')),
  query: mocks.rows,
  transaction: mocks.transaction,
  sourceWebsite: vi.fn().mockResolvedValue({ domain: 'example.com' }),
}));
vi.mock('./service', () => ({
  createSource: vi.fn(),
  ensureState: vi.fn().mockResolvedValue({ epoch: 1 }),
  publicUrl: () => 'https://stats.example.com',
  uuid: (value: string) => value,
  activateSource: vi.fn(),
  validateSource: vi.fn(),
}));
vi.mock('./secrets', () => ({
  newToken: () => 'a'.repeat(43),
  tokenHash: (value: string) => value,
  sealPlatformSecret: () => 'encrypted-fixture',
  openPlatformSecret: mocks.open,
}));
vi.mock('./capabilities', () => ({
  getLogCapabilities: vi.fn().mockResolvedValue({ cloudflare: { available: true } }),
}));
vi.mock('./queue', () => ({ enqueue: vi.fn(), PROVIDER_QUEUE: 'test-provider' }));

import {
  acceptCloudflareCallback,
  beginCloudflare,
  cloudflareApi,
  finalizeCloudflare,
  maintainCloudflare,
} from './cloudflare';
import { createSource, validateSource } from './service';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_ID', 'fixture-client');
  vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_SECRET', 'fixture-client-secret');
  vi.stubEnv('CLOUDFLARE_OAUTH_SCOPES', '');
  mocks.query.mockResolvedValue([{ n: 0 }]);
  mocks.rows.mockReset();
  mocks.rows.mockResolvedValue([]);
  mocks.execute.mockResolvedValue(1);
  mocks.transaction.mockImplementation(fn =>
    fn({
      $queryRawUnsafe: mocks.query,
      $executeRawUnsafe: mocks.execute,
    }),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('requests Zone, Logpush, and offline_access scopes with PKCE and browser binding', async () => {
  const result = await beginCloudflare('site', { userId: 'owner' });
  const url = new URL(result.authorizationUrl);
  expect(url.searchParams.get('scope')).toBe('zone.read logs.read logs.write offline_access');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('state')).toHaveLength(43);
  expect(result.cookie).toContain('HttpOnly; Secure; SameSite=Lax');
});
it('normalizes an explicit scope override and still requests offline_access', async () => {
  vi.stubEnv('CLOUDFLARE_OAUTH_SCOPES', ' zone.read  logs.read logs.read account-logs.read ');
  const result = await beginCloudflare('site', { userId: 'owner' });
  expect(new URL(result.authorizationUrl).searchParams.get('scope')).toBe(
    'zone.read logs.read account-logs.read offline_access',
  );
});
it('keeps a configured offline_access scope in place without duplicating it', async () => {
  vi.stubEnv('CLOUDFLARE_OAUTH_SCOPES', 'offline_access zone.read logs.read offline_access');
  const result = await beginCloudflare('site', { userId: 'owner' });
  expect(new URL(result.authorizationUrl).searchParams.get('scope')).toBe(
    'offline_access zone.read logs.read',
  );
});
it('rejects invalid configured scopes before creating an authorization grant', async () => {
  vi.stubEnv('CLOUDFLARE_OAUTH_SCOPES', 'zone.read&redirect_uri=other');
  await expect(beginCloudflare('site', { userId: 'owner' })).rejects.toMatchObject({ status: 503 });
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it.each([
  [403, 1004, 'logpush is not enabled for this account', 'provider-not-entitled', 403],
  [403, 10000, 'Authentication error', 'reauthorization-required', 401],
  [401, 0, 'Unauthorized', 'reauthorization-required', 401],
  [403, 9109, 'Insufficient permissions', 'provider-permission-denied', 403],
  [429, 0, 'Rate limited', 'provider-unavailable', 503],
  [500, 0, 'Internal error', 'provider-unavailable', 503],
  [503, 10000, 'Provider outage with an authentication-shaped error', 'provider-unavailable', 503],
] as const)(
  'classifies provider HTTP %s code %s without exposing response text',
  async (status, code, message, errorCode, exposedStatus) => {
    mocks.fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ code, message: `${message}; fixture-response-secret` }],
        }),
        { status },
      ),
    );
    await expect(
      cloudflareApi('fixture-access-token', '/zones/zone/logpush/jobs'),
    ).rejects.toMatchObject({ status: exposedStatus, code: errorCode });
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logs).not.toMatch(/fixture-access-token|fixture-response-secret|fixture-client-secret/);
  },
);
it('does not treat another API product code 1004 as a Logpush entitlement error', async () => {
  mocks.fetch.mockResolvedValue(
    new Response(
      JSON.stringify({
        success: false,
        errors: [{ code: 1004, message: 'An unrelated product failure' }],
      }),
      { status: 403 },
    ),
  );
  await expect(cloudflareApi('fixture-access-token', '/zones/zone/settings')).rejects.toMatchObject(
    { code: 'provider-permission-denied' },
  );
});
it('returns successful provider results unchanged', async () => {
  mocks.fetch.mockResolvedValue(
    new Response(JSON.stringify({ success: true, result: [{ id: 'job' }] })),
  );
  expect(await cloudflareApi('fixture-access-token', '/zones/zone/logpush/jobs')).toEqual([
    { id: 'job' },
  ]);
  expect(console.error).not.toHaveBeenCalled();
});

it.each(['ENOTFOUND', 'ETIMEDOUT', 'CERT_HAS_EXPIRED', 'ECONNRESET'])(
  'records a safe %s diagnostic and preserves only sanitized cause metadata',
  async code => {
    mocks.fetch.mockRejectedValue(
      new TypeError('fixture-secret https://user:password@private/', {
        cause: Object.assign(new Error('fixture-cause-secret'), { code }),
      }),
    );
    let failure: LiekanError | undefined;
    try {
      await cloudflareApi('fixture-access-token', '/zones/zone/logpush/jobs');
    } catch (error) {
      failure = error as LiekanError;
    }
    expect(failure).toMatchObject({ status: 503, cause: { code } });
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logs).toContain(code);
    expect(logs).toContain('api');
    expect(logs).not.toMatch(
      /fixture-secret|fixture-cause-secret|fixture-access-token|user:password|private/,
    );
  },
);
it('records timeout and redirect causes without logging arbitrary error messages', async () => {
  mocks.fetch.mockRejectedValueOnce(new DOMException('fixture-timeout-secret', 'TimeoutError'));
  await expect(
    cloudflareApi('fixture-access-token', '/zones/zone/logpush/jobs'),
  ).rejects.toMatchObject({ status: 503 });
  mocks.fetch.mockRejectedValueOnce(
    new TypeError('fetch failed', { cause: new Error('unexpected redirect fixture-secret') }),
  );
  await expect(
    cloudflareApi('fixture-access-token', '/zones/zone/logpush/jobs'),
  ).rejects.toMatchObject({ status: 503 });
  const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logs).toContain('TimeoutError');
  expect(logs).toContain('redirect-not-allowed');
  expect(logs).not.toMatch(/fixture-timeout-secret|fixture-secret/);
});

it.each([429, 500])(
  'reports token exchange HTTP %s as temporary provider failure instead of expired authorization',
  async status => {
    mocks.query.mockResolvedValue([
      {
        id: 'flow',
        browser_hash: 'browser',
        expires_at: new Date(Date.now() + 60000),
        payload: 'encrypted',
      },
    ]);
    mocks.open.mockReturnValue(JSON.stringify({ phase: 'pending', verifier: 'fixture-verifier' }));
    mocks.fetch.mockResolvedValue(new Response('{}', { status }));
    const url = `https://stats.example.com/callback?state=${'a'.repeat(43)}&code=fixture-code`;
    await expect(
      acceptCloudflareCallback(
        new Request(url, { headers: { cookie: 'liekan_oauth_flow=browser' } }),
      ),
    ).rejects.toMatchObject({ status: 503, code: 'provider-unavailable' });
    const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logs).not.toMatch(/fixture-code|fixture-verifier|fixture-client-secret/);
  },
);

const sourceId = '11111111-1111-4111-8111-111111111111';
const flowId = '33333333-3333-4333-8333-333333333333';
const zoneId = 'a'.repeat(32);
function stageProvider(config: Record<string, unknown>, row: Record<string, unknown> = {}) {
  mocks.rows.mockResolvedValue([
    {
      id: sourceId,
      state: 'active',
      provider_config: 'sealed',
      provider_job_id: '19',
      error_code: null,
      domain: 'example.com',
      website_id: '22222222-2222-4222-8222-222222222222',
      health: {},
      ...row,
    },
  ]);
  mocks.open.mockReturnValue(
    JSON.stringify({
      accessToken: 'fixture-access-token',
      zoneId,
      receiverToken: 'fixture-receiver-token',
      receiverOrigin: 'https://stats.example.com',
      ...config,
    }),
  );
}
function providerResponses() {
  mocks.fetch.mockImplementation(async (url: string) => {
    const target = String(url);
    if (target.endsWith('/token'))
      return Response.json({
        access_token: 'fixture-access-token-2',
        refresh_token: 'fixture-refresh-token-2',
        token_type: 'Bearer',
        expires_in: 3600,
      });
    if (target.endsWith('/revoke')) return new Response(null, { status: 200 });
    return Response.json({ success: true, result: [] });
  });
}

it('does not call Cloudflare when the access token expired without a refresh token', async () => {
  stageProvider({ expiresAt: Date.now() - 1000 }, { state: 'disconnected' });
  providerResponses();
  await expect(maintainCloudflare(sourceId, 'disconnect')).rejects.toMatchObject({
    status: 401,
    code: 'reauthorization-required',
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('does not call Cloudflare again after the credential was rejected', async () => {
  stageProvider(
    { expiresAt: Date.now() + 3600000, refreshToken: 'fixture-refresh-token' },
    {
      health: { providerCredentialUnusable: true },
      state: 'error',
      error_code: 'reauthorization-required',
    },
  );
  providerResponses();
  await expect(maintainCloudflare(sourceId, 'health')).rejects.toMatchObject({
    status: 401,
    code: 'reauthorization-required',
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
    /fixture-access-token|fixture-refresh-token|fixture-receiver-token/,
  );
});

it('still disables a provider job when reauthorization came from the website and the token is valid', async () => {
  stageProvider(
    { expiresAt: Date.now() + 3600000 },
    { state: 'disconnected', error_code: 'reauthorization-required' },
  );
  providerResponses();
  await maintainCloudflare(sourceId, 'disconnect');
  const urls = mocks.fetch.mock.calls.map(call => String(call[0]));
  expect(urls.some(url => url.includes('/logpush/jobs'))).toBe(true);
  expect(urls.some(url => url.endsWith('/revoke'))).toBe(true);
});

it('refreshes a near-expiry token before reading provider jobs', async () => {
  stageProvider({ expiresAt: Date.now() + 10000, refreshToken: 'fixture-refresh-token' });
  providerResponses();
  vi.mocked(validateSource).mockResolvedValue({ epoch: 1, source: { state: 'active' } } as never);
  await expect(maintainCloudflare(sourceId, 'health')).rejects.toMatchObject({ status: 409 });
  expect(String(mocks.fetch.mock.calls[0][0])).toMatch(/\/token$/);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
    /fixture-refresh-token|fixture-access-token/,
  );
});

it('reports a missing refresh token from finalize without returning OAuth secrets', async () => {
  const access = { accessToken: 'fixture-access-token', expiresAt: Date.now() + 3600000 };
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes('liekan_oauth_cleanup')) return [{ id: flowId }];
    if (sql.includes('liekan_log_source')) return [{ provider_config: 'sealed-source' }];
    return [
      {
        id: flowId,
        created_by: 'owner',
        expires_at: new Date(Date.now() + 60000),
        epoch: 1,
        domain: 'example.com',
        browser_hash: 'browser-token',
        consumed_at: null,
        payload: 'sealed-flow',
      },
    ];
  });
  mocks.open.mockImplementation((sealed: string) =>
    sealed === 'sealed-source'
      ? JSON.stringify(access)
      : JSON.stringify({
          phase: 'authorized',
          verifier: '',
          access,
          zones: [{ id: zoneId, name: 'example.com', status: 'active' }],
        }),
  );
  vi.mocked(createSource).mockResolvedValue({
    source: { id: sourceId },
    token: 'fixture-receiver-token',
  } as never);
  const request = new Request('https://stats.example.com/finalize', {
    headers: { cookie: `liekan_oauth_${flowId}=browser-token` },
  });
  const identity = { userId: 'owner' };
  const zones = await finalizeCloudflare(
    '44444444-4444-4444-8444-444444444444',
    { flowId },
    identity,
    request,
  );
  expect(zones).toMatchObject({ domain: 'example.com', refreshTokenIssued: false });
  expect(JSON.stringify(zones)).not.toMatch(/fixture-access-token|fixture-receiver-token/);
  const saved = await finalizeCloudflare(
    '44444444-4444-4444-8444-444444444444',
    { flowId, zoneId, acceptCosts: true },
    identity,
    request,
  );
  expect(saved).toEqual({ sourceId, state: 'configuring', refreshTokenIssued: false });
  expect(JSON.stringify(saved)).not.toMatch(/fixture-access-token|fixture-receiver-token/);
  expect(JSON.stringify(mocks.execute.mock.calls)).not.toMatch(
    /fixture-access-token|fixture-receiver-token/,
  );
  mocks.open.mockReturnValue(
    JSON.stringify({
      phase: 'authorized',
      verifier: '',
      access: { ...access, refreshToken: 'fixture-refresh-token' },
      zones: [{ id: zoneId, name: 'example.com', status: 'active' }],
    }),
  );
  const issued = await finalizeCloudflare(
    '44444444-4444-4444-8444-444444444444',
    { flowId },
    identity,
    request,
  );
  expect(issued).toMatchObject({ refreshTokenIssued: true });
  expect(JSON.stringify(issued)).not.toContain('fixture-refresh-token');
});
