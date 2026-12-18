import { useEffect, useState } from 'react';
import { getErrorMessage } from '@/utils/errorHandling';

type LoadState<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

export function useBuilderLoad<T>(load: () => Promise<T>, failure: string) {
  const [resource, setResource] = useState<LoadState<T>>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    void load().then(
      (data) => {
        if (current) setResource({ status: 'ready', data });
      },
      (err: unknown) => {
        if (current) setResource({ status: 'error', message: getErrorMessage(err, failure) });
      }
    );
    return () => {
      current = false;
    };
  }, [load, revision, failure]);
  return {
    resource,
    reload: () => {
      setResource({ status: 'loading' });
      setRevision((value) => value + 1);
    },
    adopt: (data: T) => setResource({ status: 'ready', data }),
  };
}
