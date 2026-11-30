'use client';

import { useCallback, useEffect, useState } from 'react';

/** useState persisted in localStorage (SSR safe: starts with `initialValue`, loads the stored value after mount). */
export function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((prev: T) => T)) => void] {
  const [stored, setStored] = useState<T>(initialValue);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const item = window.localStorage.getItem(key);
      if (item !== null) setStored(JSON.parse(item) as T);
    } catch (err) {
      console.error(`Error reading localStorage key "${key}":`, err);
    }
    setLoaded(true);
  }, [key]);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(stored));
    } catch (err) {
      console.error(`Error setting localStorage key "${key}":`, err);
    }
  }, [key, stored, loaded]);

  const set = useCallback((value: T | ((prev: T) => T)) => setStored(value), []);
  return [stored, set];
}

export default useLocalStorage;
