import { ROLES } from '@/lib/constants';
import { dashboardLogoUploadLimit } from '@/lib/liekan/contracts/dashboard-branding';
import { readBody } from '@/lib/liekan/http';
import {
  readDashboardBranding,
  requireDashboardBrandingSession,
  saveDashboardBranding,
} from '@/lib/liekan/upstream/dashboard-branding';
import { LiekanError } from '@/lib/liekan/upstream/errors';

async function respond(work: () => Promise<unknown>) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    return Response.json(await work(), { headers });
  } catch (error) {
    const known = error instanceof LiekanError;
    const status = known ? error.status : 500;
    const message = known ? error.message : '后台品牌设置请求失败';
    const code = known ? error.code : 'liekan-error';
    return Response.json({ error: { status, message, code } }, { status, headers });
  }
}

export function GET(request: Request) {
  return respond(async () => {
    const user = await requireDashboardBrandingSession(request);
    const branding = await readDashboardBranding();
    return user.role === ROLES.admin || branding.mode === 'image'
      ? branding
      : { ...branding, logo: null };
  });
}

export function POST(request: Request) {
  return respond(async () => {
    const user = await requireDashboardBrandingSession(request);
    if (user.role !== ROLES.admin) throw new LiekanError('需要系统管理员权限', 403);
    const input = await readBody(request, Math.ceil(dashboardLogoUploadLimit / 3) * 4 + 1024);
    return saveDashboardBranding(user.id, input);
  });
}
