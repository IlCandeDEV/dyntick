import { defaultGradeSystem, isCreditSystem, isDateFormat, isGradeSystem, isPlanningYear } from "./planning.ts";
import { isWeekStart } from "./week.ts";
import {
  createTimer,
  DEFAULT_PREFERENCES,
  isActivityYear,
  isHourFormat,
  isLanguage,
  isTimerDurations,
  isTimerMinutes,
  MAX_CYCLE_SESSIONS,
  MODES,
  parseDisplayName,
  scaleBreakDurations,
  settleTimer,
  TIMER_DURATION_KEYS,
  type CompletedBreak,
  type FocusCompletion,
  type Preferences,
  type TimerState,
} from "./timer.ts";

export const PREFERENCES_KEY = "dyntick.preferences.v1";
export const TIMER_KEY = "dyntick.timer.v1";
export const ONBOARDING_SEEN_KEY = "dyntick.onboarding.v1";
export const RELEASE_NOTES_VERSION_KEY = "dyntick.release-notes-version.v1";
export const UPDATE_NOTICE_VERSION_KEY = "dyntick.update-notice-version.v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) &&
    value >= minimum && value <= maximum;
}

export function parsePreferences(raw: string | null): Preferences {
  const defaults = { ...DEFAULT_PREFERENCES };
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!record(value)) return defaults;
    defaults.displayName = parseDisplayName(value.displayName) ?? DEFAULT_PREFERENCES.displayName;
    for (const key of TIMER_DURATION_KEYS) {
      const minutes = value[key];
      if (isTimerMinutes(minutes)) defaults[key] = minutes;
    }
    if (isTimerDurations(value.durationProportions)) {
      defaults.durationProportions = value.durationProportions;
      Object.assign(defaults, scaleBreakDurations(defaults.focusMinutes, value.durationProportions));
    }
    // Older saved cycles may exceed the current limit; keep their other preferences.
    if (integer(value.longBreakInterval, 1, Number.MAX_SAFE_INTEGER)) {
      defaults.longBreakInterval = Math.min(value.longBreakInterval, MAX_CYCLE_SESSIONS);
    }
    if (typeof value.soundEnabled === "boolean") defaults.soundEnabled = value.soundEnabled;
    if (typeof value.notificationsEnabled === "boolean") defaults.notificationsEnabled = value.notificationsEnabled;
    if (typeof value.autoStartBreaks === "boolean") defaults.autoStartBreaks = value.autoStartBreaks;
    if (typeof value.autoStartFocus === "boolean") defaults.autoStartFocus = value.autoStartFocus;
    if (value.theme === "system" || value.theme === "light" || value.theme === "dark") {
      defaults.theme = value.theme;
    }
    if (isLanguage(value.language)) defaults.language = value.language;
    if (isCreditSystem(value.creditSystem)) defaults.creditSystem = value.creditSystem;
    defaults.gradeSystem = isGradeSystem(value.gradeSystem) ? value.gradeSystem : defaultGradeSystem(defaults.creditSystem);
    if (isDateFormat(value.dateFormat)) defaults.dateFormat = value.dateFormat;
    if (isHourFormat(value.hourFormat)) defaults.hourFormat = value.hourFormat;
    if (isActivityYear(value.activityYear)) defaults.activityYear = value.activityYear;
    if (isWeekStart(value.weekStart)) defaults.weekStart = value.weekStart;
    if (isPlanningYear(value.planningYear)) defaults.planningYear = value.planningYear;
  } catch { /* A damaged or older preference file must not prevent opening the app. */ }
  return defaults;
}

export function parseTimer(raw: string | null, preferences: Preferences, now: number): TimerState {
  const fallback = () => createTimer(preferences);
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!record(value) || value.version !== 1 || !MODES.includes(value.mode as TimerState["mode"]) ||
      !["idle", "running", "paused", "completed"].includes(String(value.status)) ||
      !integer(value.durationMs, 60_000, 180 * 60_000) ||
      typeof value.remainingMs !== "number" || !Number.isFinite(value.remainingMs) ||
      value.remainingMs < 0 || value.remainingMs > value.durationMs ||
      !integer(value.completedFocuses, 0, 1_000_000) ||
      !integer(value.completionId, 0, Number.MAX_SAFE_INTEGER)) return fallback();

    if (value.status === "running") {
      if (typeof value.endAt !== "number" || !Number.isFinite(value.endAt) ||
        value.endAt < 0 || value.endAt > now + value.durationMs) return fallback();
    } else if (value.endAt !== null) return fallback();
    if (value.status === "completed" && value.remainingMs !== 0) return fallback();
    if (value.status !== "completed" && value.remainingMs === 0) return fallback();
    const completionValue = value.lastFocusCompletion;
    const lastFocusCompletion = record(completionValue) &&
        typeof completionValue.id === "string" && completionValue.id.length > 0 &&
        completionValue.id.length <= 128 &&
        integer(completionValue.completedAt, 0, 8_640_000_000_000_000) &&
        integer(completionValue.minutes, 1, 180)
      ? completionValue as unknown as FocusCompletion
      : null;
    const focusSessionId = typeof value.focusSessionId === "string" &&
        value.focusSessionId.length > 0 && value.focusSessionId.length <= 128
      ? value.focusSessionId
      : null;
    const maxBreakPosition = Math.min(value.completedFocuses, MAX_CYCLE_SESSIONS);
    const completedBreaks = Array.isArray(value.completedBreaks) ? value.completedBreaks.flatMap<CompletedBreak>((entry: unknown) => {
      if (!record(entry) || (entry.mode !== "shortBreak" && entry.mode !== "longBreak") ||
        !integer(entry.afterFocus, 1, maxBreakPosition)) return [];
      return [{ mode: entry.mode, afterFocus: entry.afterFocus }];
    }).slice(0, MAX_CYCLE_SESSIONS * 2) : undefined;
    return settleTimer({
      version: 1,
      mode: value.mode as TimerState["mode"],
      status: value.status as TimerState["status"],
      durationMs: value.durationMs,
      remainingMs: value.remainingMs,
      endAt: value.endAt as number | null,
      completedFocuses: value.completedFocuses,
      ...(completedBreaks && { completedBreaks }),
      completionId: value.completionId,
      ...(MODES.includes(value.lastCompletedMode as TimerState["mode"]) && { lastCompletedMode: value.lastCompletedMode as TimerState["mode"] }),
      focusSessionId,
      lastFocusCompletion,
    }, now);
  } catch {
    return fallback();
  }
}

export function readStorage(storage: StorageLike | null, key: string): string | null {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}

export function browserStorage(kind: "localStorage" | "sessionStorage"): StorageLike | null {
  try { return globalThis[kind] ?? null; } catch { return null; }
}
