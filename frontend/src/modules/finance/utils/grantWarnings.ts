/**
 * A payment response's grant overspend warnings, shown once the payment has
 * gone through. They describe the grant as the payment left it, which can
 * differ from what the dialog warned of beforehand, so they are the response's
 * own rather than the page's earlier copy.
 */

import toast from 'react-hot-toast';

export function toastGrantWarnings(warnings: string[] | undefined): void {
  for (const warning of warnings ?? []) toast(warning, { icon: '⚠️', duration: 8000 });
}
