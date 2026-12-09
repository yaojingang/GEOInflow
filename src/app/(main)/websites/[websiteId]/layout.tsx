import type { Metadata } from 'next';
import { WebsiteLayout } from '@/app/(main)/websites/[websiteId]/WebsiteLayout';
import { dashboardTitleBrand } from '@/lib/liekan/upstream/dashboard-branding';
import { getWebsite } from '@/queries/prisma';

export default async function ({
  children,
  modal,
  params,
}: {
  children: any;
  modal: React.ReactNode;
  params: Promise<{ websiteId: string }>;
}) {
  const { websiteId } = await params;
  const website = await getWebsite(websiteId);

  if (!website || website?.deletedAt) {
    return null;
  }

  return (
    <WebsiteLayout websiteId={websiteId}>
      {children}
      {modal}
    </WebsiteLayout>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const name = await dashboardTitleBrand();
  return { title: { template: `%s | ${name}`, default: 'Websites' } };
}
