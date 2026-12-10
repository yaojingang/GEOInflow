import type { Metadata } from 'next';
import { Suspense } from 'react';
import { App } from './App';
import { dashboardTitleBrand } from '@/lib/liekan/upstream/dashboard-branding';

export default async function ({ children }) {
  const initialBrandName = await dashboardTitleBrand();
  return (
    <Suspense>
      <App initialBrandName={initialBrandName}>{children}</App>
    </Suspense>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const name = await dashboardTitleBrand();
  return { title: { template: `%s | ${name}`, default: name } };
}
