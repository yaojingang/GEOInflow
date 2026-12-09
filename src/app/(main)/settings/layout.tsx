import type { Metadata } from 'next';
import { dashboardTitleBrand } from '@/lib/liekan/upstream/dashboard-branding';
import { SettingsLayout } from './SettingsLayout';

export default function ({ children }) {
  if (process.env.cloudMode) {
    return null;
  }

  return <SettingsLayout>{children}</SettingsLayout>;
}

export async function generateMetadata(): Promise<Metadata> {
  const name = await dashboardTitleBrand();
  return { title: { template: `%s | Settings | ${name}`, default: 'Settings' } };
}
