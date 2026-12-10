// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';

const state = vi.hoisted(() => ({
  auth: vi.fn(),
  roleInTransaction: 'admin',
  row: undefined as { value: string } | undefined,
  write: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ checkAuth: state.auth }));
vi.mock('@/lib/prisma', () => ({
  getRawQueryClient: client => client,
  getSchema: () => 'public',
  default: {
    client: { appSetting: { findUnique: async () => state.row } },
    transaction: work =>
      work({
        $queryRaw: async ([sql]: TemplateStringsArray) => {
          if (sql.includes('FROM "user"')) return [{ role: state.roleInTransaction }];
          if (sql.includes('FROM app_setting')) return [state.row];
          return [];
        },
        appSetting: { createMany: vi.fn(), update: state.write },
      }),
  },
}));
vi.mock('@/lib/liekan/upstream/server', async () => ({
  LiekanError: (await import('@/lib/liekan/upstream/errors')).LiekanError,
}));

import { SHARE_CONTEXT_HEADER, SHARE_TOKEN_HEADER } from '@/lib/constants';
import { GET, POST } from './route';

const actor = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
const request = (body?: object, headers = {}) =>
  new Request('http://localhost/api/liekan/dashboard-branding', {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

beforeEach(() => {
  state.row = undefined;
  state.roleInTransaction = 'admin';
  state.auth.mockReset().mockResolvedValue({ authType: 'session', user: actor });
  state.write.mockReset().mockImplementation(async ({ data }) => {
    state.row = data;
  });
});

it('requires a complete session, and checks administrator authority again before writing', async () => {
  const body = { name: '示例品牌', mode: 'text' };
  state.auth.mockResolvedValueOnce(null);
  expect((await GET(request())).status).toBe(401);
  state.auth.mockResolvedValueOnce({ authType: 'api-key', user: actor });
  expect((await POST(request(body))).status).toBe(401);
  for (const header of [SHARE_CONTEXT_HEADER, SHARE_TOKEN_HEADER])
    expect((await POST(request(body, { [header]: 'public' }))).status).toBe(401);
  state.auth.mockResolvedValueOnce({ authType: 'session', user: { ...actor, role: 'user' } });
  expect((await POST(request(body))).status).toBe(403);
  state.roleInTransaction = 'user';
  expect((await POST(request(body))).status).toBe(403);
  expect(state.write).not.toHaveBeenCalled();
});

it('starts with the product default, validates uploads, and restores the saved image after changing modes', async () => {
  expect(await (await GET(request())).json()).toEqual({
    name: 'GEOInflow',
    mode: 'text',
    logo: null,
  });
  const image = { name: '示例品牌', mode: 'image' };
  expect((await POST(request(image))).status).toBe(400);
  expect(
    (await POST(request({ ...image, imageBase64: Buffer.from('<svg/>').toString('base64') })))
      .status,
  ).toBe(400);
  expect(state.write).not.toHaveBeenCalled();

  const png = await sharp({
    create: { width: 800, height: 160, channels: 4, background: '#fa540080' },
  })
    .png()
    .toBuffer();
  const logoResponse = await POST(request({ ...image, imageBase64: png.toString('base64') }));
  expect(logoResponse.status).toBe(200);
  const { logo } = await logoResponse.json();
  expect(logo).toMatch(/^data:image\/webp;base64,/);
  const metadata = await sharp(Buffer.from(logo.split(',')[1], 'base64')).metadata();
  expect(metadata).toMatchObject({ width: 640, height: 128, hasAlpha: true });

  expect((await POST(request({ name: '示例品牌', mode: 'text' }))).status).toBe(200);
  state.auth.mockResolvedValueOnce({ authType: 'session', user: { ...actor, role: 'user' } });
  expect(await (await GET(request())).json()).toEqual({ name: '示例品牌', mode: 'text', logo: null });
  expect(await (await POST(request(image))).json()).toEqual({ ...image, logo });
});
