'use client';

import { useEffect, useId, useState } from 'react';
import { DashboardBrand, useDashboardBranding } from '@/components/liekan/DashboardBranding';
import {
  type DashboardBranding,
  dashboardBrandNameLimit,
  dashboardLogoAccept,
  dashboardLogoUploadLimit,
  defaultDashboardBranding,
} from '@/lib/liekan/contracts/dashboard-branding';
import { useLiekanI18n } from '@/lib/liekan/i18n/client';
import styles from '@/styles/liekan/Navigation.module.css';
import { Body, Button, Field, Form, Notice, Panel, Select } from './ui';

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取 Logo 图片'));
    reader.readAsDataURL(file);
  });
}

function BrandingForm({
  config,
}: {
  config: NonNullable<ReturnType<typeof useDashboardBranding>>;
}) {
  const i18n = useLiekanI18n();
  const [draft, setDraft] = useState<Pick<DashboardBranding, 'name' | 'mode'> | null>(null);
  const [file, setFile] = useState<File>();
  const [fileError, setFileError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [saved, setSaved] = useState(false);
  const uploadDetails = useId();
  const { name, mode } = draft ?? config.branding;

  useEffect(() => {
    if (!file) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <>
      <Form
        submitLabel={i18n.text('保存品牌设置')}
        onSubmit={async (_values, form: HTMLFormElement) => {
          setSaved(false);
          if (mode === 'image' && fileError) throw new Error(fileError);
          if (mode === 'image' && !file && !config.branding.logo)
            throw new Error('请上传 Logo 图片');
          const imageBase64 =
            mode === 'image' && file ? (await readImage(file)).split(',')[1] : undefined;
          await config.save({ name, mode, imageBase64 });
          form.reset();
          setDraft(null);
          setFile(undefined);
          setFileError('');
          setSaved(true);
        }}
      >
        <div className={`form-grid ${styles.brandFields}`}>
          <Field
            name="name"
            label={i18n.text('品牌名称')}
            help={i18n.text('用于浏览器标签标题。')}
            value={name}
            required
            maxLength={dashboardBrandNameLimit}
            onChange={event => {
              setSaved(false);
              setDraft({ name: event.currentTarget.value, mode });
            }}
          />
          <Select
            name="mode"
            label={i18n.text('Logo 样式')}
            options={[
              ['text', i18n.text('文字 Logo')],
              ['image', i18n.text('图片 Logo')],
            ]}
            value={mode}
            onChange={event => {
              setSaved(false);
              setDraft({ name, mode: event.currentTarget.value === 'image' ? 'image' : 'text' });
            }}
          />
        </div>
        {mode === 'image' && (
          <div className="field">
            <div className={styles.brandUploadRow}>
              <label className={styles.brandUpload}>
                <input
                  className={styles.srOnly}
                  name="logo"
                  type="file"
                  accept={dashboardLogoAccept}
                  aria-describedby={uploadDetails}
                  aria-invalid={!!fileError || undefined}
                  onChange={event => {
                    setSaved(false);
                    const next = event.currentTarget.files?.[0];
                    const tooLarge = next && next.size > dashboardLogoUploadLimit;
                    setFile(tooLarge ? undefined : next);
                    setFileError(tooLarge ? 'Logo 图片最大为 2 MB' : '');
                  }}
                />
                <span className="btn">{i18n.text('上传 Logo')}</span>
              </label>
              {file && <span className={styles.brandFileName}>{file.name}</span>}
            </div>
            <small id={uploadDetails} className={fileError ? 'field-error' : 'field-help'}>
              {fileError ? i18n.system(fileError) : i18n.text('PNG 或 WebP，最大 2 MB。')}
            </small>
          </div>
        )}
        <div className="field">
          <span>{i18n.text('Logo 预览')}</span>
          <div className={`${styles.brand} ${styles.brandPreview}`}>
            <DashboardBrand
              branding={{
                name: name.trim() || defaultDashboardBranding.name,
                mode,
                logo: previewUrl || config.branding.logo,
              }}
            />
          </div>
        </div>
      </Form>
      {saved && <Notice tone="green">{i18n.text('后台品牌已保存')}</Notice>}
    </>
  );
}

export function DashboardBrandingSettings() {
  const i18n = useLiekanI18n();
  const config = useDashboardBranding();
  if (!config) return null;
  return (
    <Panel title={i18n.text('后台品牌')} subtitle={i18n.text('应用于此后台的所有网站。')}>
      <Body>
        {config.loading ? (
          <Notice>{i18n.text('正在读取后台品牌设置…')}</Notice>
        ) : config.error ? (
          <>
            <Notice tone="red">{i18n.text('后台品牌设置读取失败')}</Notice>
            <Button onClick={config.reload}>{i18n.text('重试')}</Button>
          </>
        ) : (
          <BrandingForm config={config} />
        )}
      </Body>
    </Panel>
  );
}
