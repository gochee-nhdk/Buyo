/**
 * Shared backup/restore lifecycle event constants.
 * Kept in a zero-dependency module so boot-path components (AppShell, TodayFocusStrip)
 * can subscribe to restore events without eagerly bundling backupService.ts (~90 KB).
 */
export const SETTINGS_RESTORED_EVENT = 'buyo:settings-restored';

/** Exact marker written by the deliberately redacted unencrypted folder mirror. */
export const LOCKED_NOTE_BACKUP_PLACEHOLDER = '[Ghi chú đã khóa bằng mã PIN]';
