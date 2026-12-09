import type { Metadata } from 'next';
import { dashboardTitleBrand } from '@/lib/liekan/upstream/dashboard-branding';
import { AdminLayout } from './AdminLayout';

export default function ({ children }) {
  if (process.env.cloudMode) {
    return null;
  }

  return <AdminLayout>{children}</AdminLayout>;
}

export async function generateMetadata(): Promise<Metadata> {
  const name = await dashboardTitleBrand();
  return { title: { template: `%s | Admin | ${name}`, default: 'Admin' } };
}
