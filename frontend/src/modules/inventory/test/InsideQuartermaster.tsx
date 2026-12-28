import React, { useState } from 'react';
import { QuartermasterShellContext } from '../components/quartermasterShell';
import type { QuartermasterShell } from '../components/quartermasterShell';

interface InsideQuartermasterProps {
  /** Called when the page asks the header to load its figures again. */
  reload?: () => Promise<void>;
  /** Stand-ins for the header's hand-out and take-back windows. */
  shell?: Partial<QuartermasterShell>;
  /** What is waiting, by queue name. */
  queues?: Record<string, unknown[]>;
  /** The queues that failed to load, as the header names them. */
  failedSources?: string[];
  children: React.ReactNode;
}

/** For tests: a page inside the Quartermaster header, with a button standing in for a finished hand-out. */
export const InsideQuartermaster: React.FC<InsideQuartermasterProps> = ({
  reload = () => Promise.resolve(),
  shell: actions = {},
  queues = {},
  failedSources = [],
  children,
}) => {
  const [completions, setCompletions] = useState(0);
  const queue = (name: string) => ({ items: queues[name] ?? [], total: queues[name]?.length ?? 0 });
  const data = { reload, failedSources, queues: { requests: queue('requests'), returns: queue('returns') } };
  const shell = { ...actions, completions, data } as unknown as QuartermasterShell;
  return (
    <QuartermasterShellContext.Provider value={shell}>
      <button onClick={() => setCompletions((count) => count + 1)}>finish hand-out</button>
      {children}
    </QuartermasterShellContext.Provider>
  );
};
