import { messagesFor } from "./i18n.ts";
import type { Snapshot } from "./protocol.ts";

type DesktopNotificationPermission = NotificationPermission | "unavailable";

export function desktopNotificationPermission(): DesktopNotificationPermission {
  return globalThis.isSecureContext && typeof globalThis.Notification === "function"
    ? Notification.permission : "unavailable";
}

export async function requestDesktopNotificationPermission(): Promise<DesktopNotificationPermission> {
  const permission = desktopNotificationPermission();
  if (permission !== "default") return permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return "unavailable";
  }
}

export function notifyTimerCompletion({ instanceId, preferences, timer }: Snapshot) {
  if (!preferences.notificationsEnabled || desktopNotificationPermission() !== "granted") return;
  const copy = messagesFor(preferences.language);
  const interval = timer.status === "completed" ? timer.mode : null;
  const body = interval ? copy.notificationComplete[interval] : copy.notificationIntervalComplete;
  try {
    new Notification("Dyntick", {
      body,
      lang: preferences.language,
      silent: true,
      tag: `dyntick-${instanceId}-${timer.completionId}`,
    });
  } catch { /* Some platforms expose the API without supporting page notifications. */ }
}
