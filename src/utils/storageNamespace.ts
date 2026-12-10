let activeRuntimeStorageProfile: string | null = null;

export function setActiveRuntimeStorageProfile(profile?: string | null): void {
  const trimmed = typeof profile === 'string' ? profile.trim() : '';
  activeRuntimeStorageProfile = trimmed || null;
}

export function getActiveRuntimeStorageProfile(): string | null {
  return activeRuntimeStorageProfile;
}

/**
 * Returns a profile-isolated localStorage key while preserving the legacy base key
 * for the default (null/empty) profile so existing user preferences remain intact.
 */
export function getProfileScopedStorageKey(baseKey: string, profile?: string | null): string {
  const effective = profile !== undefined ? profile : activeRuntimeStorageProfile;
  const trimmed = typeof effective === 'string' ? effective.trim() : '';
  if (!trimmed) {
    return baseKey;
  }
  return `${baseKey}:profile:${encodeURIComponent(trimmed)}`;
}
