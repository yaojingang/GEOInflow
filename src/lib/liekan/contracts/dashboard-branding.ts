import { z } from 'zod';
import { liekanProduct } from './product';

export const dashboardBrandNameLimit = 40;
export const dashboardLogoUploadLimit = 2 * 1024 * 1024;
export const dashboardLogoAccept = 'image/png,image/webp';
const maxUploadBase64Length = Math.ceil(dashboardLogoUploadLimit / 3) * 4;
const name = z
  .string()
  .trim()
  .min(1)
  .max(dashboardBrandNameLimit)
  .regex(/^(?!.*%s)[^\p{Cc}\u2028\u2029]+$/u);
const mode = z.enum(['text', 'image']);

export const dashboardBrandingSchema = z.object({
  name,
  mode,
  logo: z
    .string()
    .max(256 * 1024)
    .startsWith('data:image/webp;base64,')
    .nullable(),
});

export const saveDashboardBrandingSchema = z.strictObject({
  name,
  mode,
  imageBase64: z.base64().min(1).max(maxUploadBase64Length).optional(),
});

export type DashboardBranding = z.infer<typeof dashboardBrandingSchema>;
export type DashboardBrandingInput = z.infer<typeof saveDashboardBrandingSchema>;

export const defaultDashboardBranding: DashboardBranding = {
  name: liekanProduct.name,
  mode: 'text',
  logo: null,
};
