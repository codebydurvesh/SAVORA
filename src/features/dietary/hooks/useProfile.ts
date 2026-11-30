'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useAuth } from '@/contexts/AuthContext';
import { getProfile, saveProfile } from '../client';
import { withProfileDefaults } from '../lib/profile';
import type { ProfilePatch } from '../lib/profile';
import type { ProfileDTO } from '../types';

/**
 * The signed-in user's dietary profile. Saving sends only the dirty fields (dotted `$set` on the server), updates the SWR
 * cache and refreshes the auth context so badges and summaries across the app pick the change up.
 */
export function useProfile() {
  const { user, refreshUser } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<ProfileDTO>(user ? ['dietary-profile', user._id] : null, () => getProfile(), {
    fallbackData: user ? withProfileDefaults(user.profile) : undefined,
    revalidateOnFocus: false,
  });

  const save = useCallback(
    async (patch: ProfilePatch): Promise<ProfileDTO> => {
      const next = await saveProfile(patch);
      await mutate(next, { revalidate: false });
      await refreshUser();
      return next;
    },
    [mutate, refreshUser]
  );

  return { profile: data ?? null, loading: isLoading && !data, error: error as Error | undefined, reload: () => mutate(), save };
}
