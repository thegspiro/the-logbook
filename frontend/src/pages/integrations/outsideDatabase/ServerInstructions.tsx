/**
 * What to ask of whoever runs the other server: a login that can only read,
 * accepted only from The Logbook's address, over an encrypted connection.
 */

import React from 'react';
import { Copy } from 'lucide-react';
import toast from 'react-hot-toast';
import { Collapsible } from '../../../components/ux';
import { readOnlyLoginSql } from './readOnlyLoginSql';

interface ServerInstructionsProps {
  database: string | null;
  /** The address the other server sees, once a connection has been made. */
  seenAs: string | null;
  defaultOpen: boolean;
}

export const ServerInstructions: React.FC<ServerInstructionsProps> = ({ database, seenAs, defaultOpen }) => {
  const sql = readOnlyLoginSql(database, seenAs);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select the text and copy it.');
    }
  };

  return (
    <Collapsible
      className="card"
      title={<h2 className="text-theme-text-primary text-lg font-semibold">Prepare the other server</h2>}
      defaultOpen={defaultOpen}
    >
      <p className="text-theme-text-secondary mt-2 text-sm">
        These steps are done on the other application&apos;s server, by whoever runs it. Send them this page&apos;s
        text. Send the password some other way than email or chat.
      </p>
      <ol className="text-theme-text-secondary mt-3 list-decimal space-y-4 pl-5 text-sm">
        <li>
          <span className="text-theme-text-primary font-medium">Accept only The Logbook.</span> In the server&apos;s
          firewall, allow the MySQL port (usually 3306) from The Logbook&apos;s address and from nowhere else on the
          internet.{' '}
          {seenAs ? (
            <>
              The other server sees The Logbook as <strong className="text-theme-text-primary">{seenAs}</strong>.
            </>
          ) : (
            <>
              That address is the public one of the server The Logbook runs on. Once a connection is made, this page
              shows the address the other server sees.
            </>
          )}{' '}
          If The Logbook&apos;s internet connection changes its address from time to time, the rule has to be changed
          with it.
        </li>
        <li>
          <span className="text-theme-text-primary font-medium">Offer an encrypted connection.</span> MySQL 5.7 and
          later do this by default, with a certificate they make themselves. Copy the file{' '}
          <code className="font-mono">ca.pem</code> from MySQL&apos;s data folder; it is not secret. Paste it into the
          connection settings and choose &ldquo;Check the certificate only&rdquo;.
        </li>
        <li>
          <span className="text-theme-text-primary font-medium">Make a login that can only read.</span> An administrator
          of that database runs:
          <div className="bg-theme-surface-secondary mt-2 rounded-md p-3">
            <pre className="text-theme-text-primary font-mono text-xs break-all whitespace-pre-wrap">{sql}</pre>
            <button
              type="button"
              className="btn-secondary btn-sm mt-3 inline-flex items-center gap-1.5"
              onClick={() => void copy()}
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy
            </button>
          </div>
          <p className="mt-2">
            If only a login that can also write is available, it will work. The Logbook puts its connection in
            MySQL&apos;s read-only mode, so that server refuses any change sent over it.
          </p>
        </li>
      </ol>
    </Collapsible>
  );
};
