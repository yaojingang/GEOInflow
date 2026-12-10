import { installBrowserReadCancellationGuard } from '@/lib/liekan/upstream/browser-read-cancellation';

// Register before Next.js installs its runtime error overlay handlers.
installBrowserReadCancellationGuard();
