'use client';
import { liekanProduct } from '@/lib/liekan/contracts/product';
import { createContext, useContext, useEffect } from 'react';
import type { LiekanLocale } from './locale';
import {
  translateText,
  translateSystemText,
  metricLabel,
  countUnit,
  fillMessage,
  type LiekanTranslator,
} from './text';

export const LiekanLocaleContext = createContext<LiekanLocale>('zh-CN');
export const LiekanMessageContext = createContext<LiekanTranslator | null>(null);

export function useLiekanI18n() {
  const locale = useContext(LiekanLocaleContext);
  const messages = useContext(LiekanMessageContext);
  const text = messages?.text || translateText;
  const system = messages?.system || translateSystemText;
  const formatter = (language: LiekanLocale) => ({
    locale: language,
    source: fillMessage,
    text: (source: string, values?: readonly unknown[]) => text(source, language, values),
    label: (source: string, context: Parameters<typeof metricLabel>[1]) =>
      metricLabel(source, context, language),
    unit: (source: string, count: unknown, leading = true, trailing = false) =>
      `${language === 'en-US' && leading ? ' ' : ''}${countUnit(source, count, language)}${language === 'en-US' && trailing ? ' ' : ''}`,
    system: <T>(value: T): T => (typeof value === 'string' ? system(value, language) : value) as T,
    fragment: (source: string, leading = false, trailing = false) =>
      `${language === 'en-US' && leading && !/^[\s,.;:!?%\])}]/.test(text(language === 'en-US' ? source.trim() : source, language)) ? ' ' : ''}${text(language === 'en-US' ? source.trim() : source, language)}${language === 'en-US' && trailing && !/[\s([{/]$/.test(text(language === 'en-US' ? source.trim() : source, language)) ? ' ' : ''}`,
  });
  return { ...formatter(locale), english: formatter('en-US') };
}

export function useLiekanPageTitle(title: string, dashboardName?: string) {
  const { system } = useLiekanI18n();
  const currentTitle = `${system(title)} | ${dashboardName ?? liekanProduct.name}`;
  const hasDashboardTitle = dashboardName !== undefined;
  useEffect(() => {
    const syncTitle = () => {
      if (document.title !== currentTitle) document.title = currentTitle;
    };
    syncTitle();
    if (!hasDashboardTitle) return;

    // Next can stream a title into the body after the dashboard has rendered.
    const observer = new MutationObserver(() => {
      syncTitle();
      watchTitle();
    });
    function watchTitle() {
      observer.disconnect();
      observer.observe(document.head, { childList: true });
      observer.observe(document.body, { childList: true });
      const node = document.querySelector('head > title, body > title');
      if (node) observer.observe(node, { childList: true, subtree: true, characterData: true });
    }
    watchTitle();
    return () => observer.disconnect();
  }, [currentTitle, hasDashboardTitle]);
}
