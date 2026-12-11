import { messagesFor } from "./i18n.ts";
import type { Snapshot } from "./protocol.ts";
import type { Language } from "./timer.ts";

type DesktopNotificationPermission = NotificationPermission | "insecure" | "unavailable";
type PreviewDelivery = "shown" | "failed" | "unconfirmed";
let permissionRequest: Promise<DesktopNotificationPermission> | undefined;

export function desktopNotificationPermission(): DesktopNotificationPermission {
  if (!globalThis.isSecureContext) return "insecure";
  if (typeof globalThis.Notification !== "function" || typeof Notification.requestPermission !== "function") return "unavailable";
  return Notification.permission;
}

export async function requestDesktopNotificationPermission(): Promise<DesktopNotificationPermission> {
  const permission = desktopNotificationPermission();
  if (permission !== "default") return permission;
  try {
    permissionRequest ??= Notification.requestPermission()
      .catch(() => "unavailable" as const)
      .finally(() => { permissionRequest = undefined; });
    return permissionRequest;
  } catch {
    return "unavailable";
  }
}

function showNotification(options: NotificationOptions): Notification | null {
  if (desktopNotificationPermission() !== "granted") return null;
  try {
    return new Notification("Dyntick", options);
  } catch { return null; /* Some platforms expose the API without supporting page notifications. */ }
}

export async function previewDesktopNotification(language: Language): Promise<PreviewDelivery> {
  // An untagged preview is a new alert each time, even if a previous preview is still open.
  const notification = showNotification({ body: messagesFor(language).notificationPreviewBody, lang: language });
  if (!notification) return "failed";
  return new Promise((resolve) => {
    const finish = (result: PreviewDelivery) => {
      clearTimeout(timeout);
      notification.removeEventListener("show", shown);
      notification.removeEventListener("error", failed);
      resolve(result);
    };
    const shown = () => finish("shown");
    const failed = () => finish("failed");
    const timeout = setTimeout(() => finish("unconfirmed"), 2_500);
    notification.addEventListener("show", shown);
    notification.addEventListener("error", failed);
  });
}

export function notifyTimerCompletion({ instanceId, preferences, timer }: Snapshot) {
  if (!preferences.notificationsEnabled) return;
  const copy = messagesFor(preferences.language);
  const interval = timer.status === "completed" ? timer.mode : timer.lastCompletedMode;
  const body = interval ? copy.notificationComplete[interval] : copy.notificationIntervalComplete;
  showNotification({ body, lang: preferences.language, silent: true, tag: `dyntick-${instanceId}-${timer.completionId}` });
}
