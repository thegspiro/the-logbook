import { useCallback, useRef } from 'react';
import type React from 'react';
import { crrService } from '../../services/crrServices';

interface Place {
  city: string;
  state: string;
}

const FIVE_DIGITS = /^\d{5}(-\d{4})?$/;

/**
 * The city and state a ZIP code names, filled into a form that holds all
 * three. A city or state the recorder typed is kept; one the form itself put
 * there (its starting value, or an earlier ZIP's) is replaced.
 *
 * ``settled`` is for the save: the lookup starts when the ZIP box is left, so
 * a click straight onto Save would otherwise send the previous place.
 */
export function useZipPlace<V extends Place & { zipCode: string }>(
  setValues: React.Dispatch<React.SetStateAction<V>>
): {
  reset: (startsAs: Place) => void;
  lookUp: (zipCode: string, known?: Place) => void;
  settled: (values: V) => Promise<V>;
} {
  const filled = useRef<Place>({ city: '', state: '' });
  const latest = useRef<Promise<(values: V) => V> | null>(null);

  const reset = useCallback((startsAs: Place) => {
    filled.current = startsAs;
    latest.current = null;
  }, []);

  const lookUp = useCallback(
    (zipCode: string, known?: Place) => {
      const zip = zipCode.trim();
      if (!known && !FIVE_DIGITS.test(zip)) return;
      const ours = filled.current;
      const asked = (known ? Promise.resolve(known) : crrService.lookupZip(zip)).then(
        (place) =>
          (values: V): V => {
            if (values.zipCode.trim() !== zip) return values;
            filled.current = { city: place.city, state: place.state };
            return {
              ...values,
              city: !values.city || values.city === ours.city ? place.city : values.city,
              state: !values.state || values.state === ours.state ? place.state : values.state,
            };
          },
        // Not in the data: the recorder types the city.
        () => (values: V) => values
      );
      latest.current = asked;
      void asked.then((fill) => {
        if (latest.current === asked) setValues(fill);
      });
    },
    [setValues]
  );

  const settled = useCallback(async (values: V) => {
    const fill = await latest.current;
    return fill ? fill(values) : values;
  }, []);

  return { reset, lookUp, settled };
}
