/** Redacted Excel/paste column is a sentinel, never a usable credential. */
export const MASKED_ACCOUNT_PASSWORD_PLACEHOLDER = '••••••••';

/** Preserve all real credential characters; reject oversized values rather than truncating them. */
export function parseImportedAccountPassword(value: unknown): string {
  if (value === undefined || value === null || value === MASKED_ACCOUNT_PASSWORD_PLACEHOLDER) return '';
  const password = String(value);
  if (password.length > 300) throw new Error('Mật khẩu nhập từ bảng tính vượt quá 300 ký tự.');
  return password;
}
