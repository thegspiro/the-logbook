import React, { useState } from 'react';
import { QuartermasterShellContext } from '../components/quartermasterShell';
import type { QuartermasterShell } from '../components/quartermasterShell';

interface InsideQuartermasterProps {
  /** Called when the page asks the header to load its figures again. */
  reload?: () => Promise<void>;
  children: React.ReactNode;
}

/** For tests: a page inside the Quartermaster header, with a button standing in for a finished hand-out. */
export const InsideQuartermaster: React.FC<InsideQuartermasterProps> = ({
  reload = () => Promise.resolve(),
  children,
}) => {
  const [completions, setCompletions] = useState(0);
  const shell = { completions, data: { reload } } as unknown as QuartermasterShell;
  return (
    <QuartermasterShellContext.Provider value={shell}>
      <button onClick={() => setCompletions((count) => count + 1)}>finish hand-out</button>
      {children}
    </QuartermasterShellContext.Provider>
  );
};
