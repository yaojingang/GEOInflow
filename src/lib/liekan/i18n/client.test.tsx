import { render, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LiekanLocaleContext, useLiekanPageTitle } from './client';

function PageTitle({ name }: { name: string }) {
  useLiekanPageTitle('抓取页面', name);
  return null;
}

it('preserves the current dashboard title when server metadata arrives after navigation', async () => {
  const view = render(<PageTitle name="示例品牌" />);
  expect(document.title).toBe('抓取页面 | 示例品牌');

  document.title = 'Websites | GEOInflow';
  await waitFor(() => expect(document.title).toBe('抓取页面 | 示例品牌'));

  view.rerender(
    <LiekanLocaleContext.Provider value="en-US">
      <PageTitle name="Example Analytics" />
    </LiekanLocaleContext.Provider>,
  );
  document.title = 'Websites | 示例品牌';
  await waitFor(() => expect(document.title).toBe('Crawled pages | Example Analytics'));

  view.unmount();
  document.title = 'Login | GEOInflow';
  await Promise.resolve();
  expect(document.title).toBe('Login | GEOInflow');
});

it('keeps the dashboard title when streaming metadata updates a title in the body', async () => {
  document.head.querySelector('title')?.remove();
  const streamed = document.createElement('title');
  streamed.textContent = 'Websites | GEOInflow';
  document.body.append(streamed);

  try {
    render(<PageTitle name="示例品牌" />);
    expect(document.title).toBe('抓取页面 | 示例品牌');
    streamed.firstChild!.nodeValue = 'Pages | GEOInflow';
    await waitFor(() => expect(document.title).toBe('抓取页面 | 示例品牌'));
  } finally {
    streamed.remove();
  }
});
