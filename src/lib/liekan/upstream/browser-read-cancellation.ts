'use client';

import { processSingleton } from './process-singleton';

const { expectedCancellations, ignoreExpectedCancellation } = processSingleton(
  'browser-read-cancellation',
  () => {
    const expectedCancellations = new WeakSet<DOMException>();
    return {
      expectedCancellations,
      ignoreExpectedCancellation(event: PromiseRejectionEvent) {
        if (!expectedCancellations.has(event.reason)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
    };
  },
);

export function installBrowserReadCancellationGuard() {
  window.addEventListener('unhandledrejection', ignoreExpectedCancellation, true);
}

export function cancelBrowserRead(controller: AbortController) {
  if (controller.signal.aborted) return;

  // Fetch observers can leave a second, unhandled rejection for the same cancellation.
  const reason = new DOMException('请求已取消', 'AbortError');
  expectedCancellations.add(reason);
  controller.abort(reason);
}
