import {
  dashboardBrandingSchema,
  saveDashboardBrandingSchema,
} from '@/lib/liekan/contracts/dashboard-branding';
import { defineOperation } from '@/openapi/operation';
import { badRequestResponse, forbiddenResponse, unauthorizedResponse } from '@/openapi/schemas';

const success = {
  description: 'Dashboard brand name and current logo settings',
  content: { 'application/json': { schema: dashboardBrandingSchema } },
};

export const operations = [
  defineOperation({
    method: 'get',
    path: '/api/liekan/dashboard-branding',
    audience: 'internal',
    auth: 'bearer',
    operation: {
      operationId: 'getLiekanDashboardBranding',
      summary: 'Read dashboard branding with a complete session',
      tags: ['Liekan'],
      responses: { '200': success, '401': unauthorizedResponse },
    },
  }),
  defineOperation({
    method: 'post',
    path: '/api/liekan/dashboard-branding',
    audience: 'internal',
    auth: 'bearer',
    operation: {
      operationId: 'saveLiekanDashboardBranding',
      summary: 'Update dashboard branding as a system administrator',
      tags: ['Liekan'],
      requestBody: { content: { 'application/json': { schema: saveDashboardBrandingSchema } } },
      responses: {
        '200': success,
        '400': badRequestResponse,
        '401': unauthorizedResponse,
        '403': forbiddenResponse,
        '413': { description: 'Logo upload exceeds the size limit' },
      },
    },
  }),
] as const;
