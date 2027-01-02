import { useEffect, useState } from 'react';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type { OutsideColumnValues } from '../../../modules/integrations/types/outsideDatabase';
import { getErrorMessage } from '../../../utils/errorHandling';

interface ColumnValuesState {
  values: OutsideColumnValues | null;
  error: string | null;
}

/** What one column holds, read again whenever the table or column changes. */
export const useColumnValues = (table: string, column: string | null): ColumnValuesState => {
  const [state, setState] = useState<ColumnValuesState & { of: string }>({ of: '', values: null, error: null });
  const key = column ? JSON.stringify([table, column]) : '';
  useEffect(() => {
    if (!column) return;
    let current = true;
    void (async () => {
      try {
        const values = await outsideDatabaseService.listValues(table, column);
        if (current) setState({ of: key, values, error: null });
      } catch (err: unknown) {
        if (current) setState({ of: key, values: null, error: getErrorMessage(err, 'Could not read that column') });
      }
    })();
    return () => {
      current = false;
    };
  }, [table, column, key]);
  return state.of === key ? state : { values: null, error: null };
};
