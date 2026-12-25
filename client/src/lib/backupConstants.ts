/**
 * Shared backup/restore lifecycle event constants.
 * Kept in a zero-dependency module so boot-path components (AppShell, TodayFocusStrip)
 * can subscribe to restore events without eagerly bundling backupService.ts (~90 KB).
 */
export const SETTINGS_RESTORED_EVENT = 'buyo:settings-restored';
