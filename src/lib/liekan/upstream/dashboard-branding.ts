import { cache } from 'react';
import { connection } from 'next/server';
import { checkAuth } from '@/lib/auth';
import { ROLES, SHARE_CONTEXT_HEADER, SHARE_TOKEN_HEADER } from '@/lib/constants';
import prisma, { getRawQueryClient, getSchema } from '@/lib/prisma';
import {
  type DashboardBranding,
  dashboardBrandingSchema,
  dashboardLogoUploadLimit,
  defaultDashboardBranding,
  saveDashboardBrandingSchema,
} from '../contracts/dashboard-branding';
import { LiekanError } from './errors';

const settingKey = 'liekanDashboardBranding';

function parseSetting(row?: { value: string }): DashboardBranding {
  if (!row) return defaultDashboardBranding;
  try {
    const parsed = dashboardBrandingSchema.parse(JSON.parse(row.value));
    return parsed.mode === 'image' && !parsed.logo ? defaultDashboardBranding : parsed;
  } catch {
    return defaultDashboardBranding;
  }
}

export async function requireDashboardBrandingSession(request: Request) {
  if (request.headers.has(SHARE_CONTEXT_HEADER) || request.headers.has(SHARE_TOKEN_HEADER))
    throw new LiekanError('需要完整登录', 401);
  const auth = await checkAuth(request);
  if (auth?.authType !== 'session' || !auth.user?.id || auth.user.deletedAt || auth.shareToken)
    throw new LiekanError('需要完整登录', 401);
  return auth.user;
}

export async function readDashboardBranding() {
  const primary = getRawQueryClient(prisma.client, { write: true }) as typeof prisma.client;
  return parseSetting(await primary.appSetting.findUnique({ where: { key: settingKey } }));
}

export const dashboardTitleBrand = cache(async () => {
  await connection();
  try {
    return (await readDashboardBranding()).name;
  } catch {
    return defaultDashboardBranding.name;
  }
});

async function normalizeLogo(base64: string) {
  const input = Buffer.from(base64, 'base64');
  if (input.length > dashboardLogoUploadLimit) throw new LiekanError('Logo 图片最大为 2 MB', 413);
  const png = input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp =
    input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP';
  const invalidImage = () => new LiekanError('请选择有效的静态 PNG 或 WebP 图片');
  if (!png && !webp) throw invalidImage();
  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(input, { limitInputPixels: 16_000_000, failOn: 'warning' });
    const { pages = 1 } = await image.metadata();
    if (pages !== 1) throw invalidImage();
    const resized = await image
      .rotate()
      .resize({ width: 640, height: 256, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer();
    return `data:image/webp;base64,${resized.toString('base64')}`;
  } catch {
    throw invalidImage();
  }
}

export async function saveDashboardBranding(actorId: string, input: unknown) {
  const parsed = saveDashboardBrandingSchema.safeParse(input);
  if (!parsed.success) throw new LiekanError('品牌设置格式无效');
  const { name, mode, imageBase64 } = parsed.data;
  const uploadedLogo = mode === 'image' && imageBase64 ? await normalizeLogo(imageBase64) : null;
  return prisma.transaction<DashboardBranding>(async tx => {
    await tx.$queryRaw`SELECT set_config('search_path', quote_ident(${getSchema() || 'public'}), true)`;
    const [actor] = await tx.$queryRaw`
      SELECT role FROM "user" WHERE user_id = ${actorId}::uuid AND deleted_at IS NULL FOR SHARE`;
    if (actor?.role !== ROLES.admin) throw new LiekanError('需要系统管理员权限', 403);

    await tx.appSetting.createMany({
      data: { key: settingKey, value: JSON.stringify(defaultDashboardBranding) },
      skipDuplicates: true,
    });
    const [current] =
      await tx.$queryRaw`SELECT value FROM app_setting WHERE key = ${settingKey} FOR UPDATE`;
    const logo = uploadedLogo ?? parseSetting(current).logo;
    if (mode === 'image' && !logo) throw new LiekanError('请上传 Logo 图片');

    const branding = dashboardBrandingSchema.parse({ name, mode, logo });
    await tx.appSetting.update({
      where: { key: settingKey },
      data: { value: JSON.stringify(branding) },
    });
    return branding;
  });
}
