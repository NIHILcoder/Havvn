import { useEffect, useState } from 'react';
import type { SeedingLibraryState } from '../../shared/seeding-library';

export function useSeedingLibrary() {
  const [state, setState] = useState<SeedingLibraryState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const available = typeof window.api.seedingLibrary?.list === 'function';
  useEffect(() => {
    if (!available) return;
    const api = window.api.seedingLibrary;
    let current = 0;
    const refresh = () => {
      const request = ++current;
      void api.list().then(value => {
        if (request !== current) return;
        setState(value);
        setFailed(false);
      }).catch(() => {
        if (request === current) setFailed(true);
      });
    };
    const off = api.onChanged(refresh);
    refresh();
    return () => { current++; off(); };
  }, [available, attempt]);
  return { available, state, failed, retry: () => { setFailed(false); retry(value => value + 1); } };
}
