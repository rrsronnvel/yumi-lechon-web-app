import { useEffect, useState } from 'react';

export function scheduleSearchUpdate(value: string, update: (value: string) => void) {
  const timer = setTimeout(() => update(value.trim()), 200);
  return () => clearTimeout(timer);
}

export function useDebouncedSearch(value: string) {
  const [search, setSearch] = useState(() => value.trim());

  useEffect(() => scheduleSearchUpdate(value, setSearch), [value]);

  return search;
}
