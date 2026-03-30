import { useState, useCallback } from 'react';

export function useApi() {
  const [loading, setLoading] = useState(false);

  const fetchApi = useCallback(async <T = any>(url: string, options?: RequestInit): Promise<T> => {
    setLoading(true);
    try {
      const res = await fetch(url, options);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      setLoading(false);
    }
  }, []);

  return { fetchApi, loading };
}
