/**
 * A finance page's own header, which steps aside inside Finance
 * Administration.
 *
 * Inside the hub the title, trail and description belong to the hub's header
 * and the page strip names the page, so a page drawing its own `AdminPageHeader`
 * as well would stack two headers. There the page keeps only its actions, on
 * a row of their own above its body. Outside the hub — a viewer it is not
 * drawn for — the page's header is drawn exactly as before.
 */

import React from 'react';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import { useFinanceAdminShell } from './financeAdminShell';

type FinancePageHeaderProps = React.ComponentProps<typeof AdminPageHeader> & {
  /**
   * Keep the description inside the hub too, beside the actions: for a page
   * whose description says what the strip's one-line hint cannot, and an
   * officer needs before acting.
   */
  keepDescription?: boolean;
};

export const FinancePageHeader: React.FC<FinancePageHeaderProps> = ({ keepDescription = false, ...props }) => {
  const shell = useFinanceAdminShell();
  const hubNote = keepDescription ? props.description : undefined;
  if (!shell) return <AdminPageHeader {...props} />;
  if (!props.actions && !hubNote) return null;
  return (
    <div className={`mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 ${props.className ?? ''}`}>
      {hubNote ? (
        <div className="text-theme-text-secondary max-w-3xl min-w-0 grow-[999] basis-64 text-sm">{hubNote}</div>
      ) : null}
      {props.actions ? (
        <div className="page-header-actions flex max-w-full grow flex-wrap items-center gap-2 sm:shrink-0 sm:grow-0 sm:justify-end">
          {props.actions}
        </div>
      ) : null}
    </div>
  );
};

export default FinancePageHeader;
