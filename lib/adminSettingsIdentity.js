export const ADMIN_SETTINGS_UID = "hillkoff-admin-settings";
export const ADMIN_SETTINGS_USERNAME = "dev01";

const SETTINGS_API_PATHS = new Set([
  "/api/auth/admin-settings",
  "/api/admin/users",
  "/api/backup/list",
  "/api/backup/now",
  "/api/backup/restore",
  "/api/store/settings",
  "/api/preparation/checkers",
  "/api/outstation-labels/settings"
]);

export function isAdminSettingsSession(decoded, request) {
  return Boolean(process.env.ADMIN_SETTINGS_PASSWORD)
    && decoded.adminSettings === true
    && decoded.firebase?.sign_in_provider === "custom"
    && Number.isFinite(decoded.auth_time)
    && decoded.auth_time > Math.floor(Date.now() / 1000) - 8 * 60 * 60
    && SETTINGS_API_PATHS.has(new URL(request.url).pathname);
}
