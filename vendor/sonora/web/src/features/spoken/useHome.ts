import type { SpokenHomeResponse } from '@sonora/core';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { HOME_KEY, spokenApi } from './api.js';

const WHILE_SCANNING_MS = 3000;

export function useHome(): UseQueryResult<SpokenHomeResponse> {
  return useQuery({
    queryKey: HOME_KEY,
    queryFn: () => spokenApi.home(),
    refetchInterval: ({ state }) =>
      state.data?.folder.isScanning ? WHILE_SCANNING_MS : false,
  });
}
