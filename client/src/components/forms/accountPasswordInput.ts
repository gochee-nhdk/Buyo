import type { AccountItem } from '@/types/workspace';

/** Omitting the field preserves sealed ciphertext when the secret is unchanged or unavailable. */
export function accountPasswordPatch(password: string, initialData?: Pick<AccountItem, 'password'> | null): { password?: string } {
  return !initialData || password !== (initialData.password || '') ? { password } : {};
}
