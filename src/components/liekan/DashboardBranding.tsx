'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useState } from 'react';
import {
  type DashboardBranding,
  type DashboardBrandingInput,
  defaultDashboardBranding,
} from '@/lib/liekan/contracts/dashboard-branding';
import { liekanProduct } from '@/lib/liekan/contracts/product';
import { featureApi } from '@/lib/liekan/upstream/features-client';
import styles from '@/styles/liekan/Navigation.module.css';

const path = '/liekan/dashboard-branding';
const DashboardBrandingContext = createContext<{
  branding: DashboardBranding;
  loading: boolean;
  error: boolean;
  reload: () => void;
  save: (input: DashboardBrandingInput) => Promise<DashboardBranding>;
} | null>(null);

export function DashboardBrandingProvider({
  userId,
  initialName,
  children,
}: {
  userId: string;
  initialName: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const queryKey = ['liekan-dashboard-branding', userId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => featureApi.get<DashboardBranding>(path, undefined, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });

  const value = {
    branding: query.data ?? { ...defaultDashboardBranding, name: initialName },
    loading: query.isPending,
    error: query.isLoadingError,
    reload: () => void query.refetch(),
    async save(input: DashboardBrandingInput) {
      const branding = await featureApi.post<DashboardBranding>(path, input);
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, branding);
      return branding;
    },
  };
  return (
    <DashboardBrandingContext.Provider value={value}>{children}</DashboardBrandingContext.Provider>
  );
}

export const useDashboardBranding = () => useContext(DashboardBrandingContext);

export function DashboardBrand({ branding }: { branding?: DashboardBranding }) {
  const context = useDashboardBranding();
  const { name, mode, logo } = branding ?? context?.branding ?? defaultDashboardBranding;
  const [failedLogo, setFailedLogo] = useState<string>();

  if (mode === 'image' && logo && logo !== failedLogo) {
    return (
      <img
        className={styles.brandWordmark}
        src={logo}
        alt={name}
        onError={() => setFailedLogo(logo)}
      />
    );
  }
  return (
    <>
      <img
        className={styles.brandIcon}
        src={`${process.env.basePath || ''}/liekan/features/logo.svg`}
        alt=""
      />
      <span className={styles.brandText}>
        <span className={styles.brandName} title={name}>
          {name}
        </span>
        <small>{liekanProduct.caption}</small>
      </span>
    </>
  );
}
