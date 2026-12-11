import { defaultGradeSystem, type CreditSystem, type DateFormat, type GradeSystem } from "./planning.ts";
import { DEFAULT_WEEK_START, type WeekStart } from "./week.ts";

export type Mode = "focus" | "shortBreak" | "longBreak";
export type TimerStatus = "idle" | "running" | "paused" | "completed";
export type ThemeMode = "system" | "light" | "dark";
export const LANGUAGES = ["en", "it", "de", "es"] as const;
export const HOUR_FORMATS = ["24h", "12h"] as const;
export const MAX_CYCLE_SESSIONS = 6;
export const MAX_TIMER_MINUTES = 180;
export const MAX_DISPLAY_NAME_LENGTH = 35;
export const TIMER_DURATION_KEYS = ["focusMinutes", "shortBreakMinutes", "longBreakMinutes"] as const;
export const FIRST_ACTIVITY_YEAR = 2026;
export type Language = typeof LANGUAGES[number];
export type HourFormat = typeof HOUR_FORMATS[number];

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language === value);
}

export function isHourFormat(value: unknown): value is HourFormat {
  return HOUR_FORMATS.some((format) => format === value);
}

export function isActivityYear(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= FIRST_ACTIVITY_YEAR && value <= 9999;
}

export function parseDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length <= MAX_DISPLAY_NAME_LENGTH && !/[\p{Cc}\u2028\u2029]/u.test(name) ? formatDisplayName(name) : null;
}

export function formatDisplayName(value: string): string {
  return value.trim().replace(/\p{L}/u, (initial) => initial.toUpperCase())
    .slice(0, MAX_DISPLAY_NAME_LENGTH).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

export interface FocusCompletion {
  id: string;
  completedAt: number;
  minutes: number;
}

export interface CompletedBreak {
  mode: Exclude<Mode, "focus">;
  afterFocus: number;
}

export type TimerDurations = Record<typeof TIMER_DURATION_KEYS[number], number>;

export function isTimerMinutes(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TIMER_MINUTES;
}

export function isTimerDurations(value: unknown): value is TimerDurations {
  return typeof value === "object" && value !== null && Object.keys(value).length === TIMER_DURATION_KEYS.length &&
    TIMER_DURATION_KEYS.every((key) => Object.hasOwn(value, key) && isTimerMinutes((value as Record<string, unknown>)[key]));
}

export function sameTimerDurations(left: TimerDurations | null, right: TimerDurations | null): boolean {
  return left === right || (left !== null && right !== null && TIMER_DURATION_KEYS.every((key) => left[key] === right[key]));
}

export function scaleBreakDurations(focusMinutes: number, baseline: TimerDurations) {
  const scale = (minutes: number) => Math.min(MAX_TIMER_MINUTES, Math.max(1, Math.round(focusMinutes * minutes / baseline.focusMinutes)));
  return { shortBreakMinutes: scale(baseline.shortBreakMinutes), longBreakMinutes: scale(baseline.longBreakMinutes) };
}

export interface Preferences extends TimerDurations {
  displayName: string;
  longBreakInterval: number;
  durationProportions: TimerDurations | null;
  soundEnabled: boolean;
  notificationsEnabled: boolean;
  autoStartBreaks: boolean;
  autoStartFocus: boolean;
  theme: ThemeMode;
  language: Language;
  creditSystem: CreditSystem;
  gradeSystem: GradeSystem;
  dateFormat: DateFormat;
  hourFormat: HourFormat;
  activityYear: number | null;
  weekStart: WeekStart;
  planningYear: number | null;
}

export interface TimerState {
  version: 1;
  mode: Mode;
  status: TimerStatus;
  durationMs: number;
  remainingMs: number;
  endAt: number | null;
  completedFocuses: number;
  completedBreaks?: readonly CompletedBreak[];
  completionId: number;
  lastCompletedMode?: Mode;
  focusSessionId: string | null;
  lastFocusCompletion: FocusCompletion | null;
}

export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({
  displayName: "",
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4,
  durationProportions: null,
  soundEnabled: true,
  notificationsEnabled: false,
  autoStartBreaks: false,
  autoStartFocus: false,
  theme: "dark",
  language: "en",
  creditSystem: "CFU",
  gradeSystem: defaultGradeSystem("CFU"),
  dateFormat: "dmy",
  hourFormat: "24h",
  activityYear: null,
  weekStart: DEFAULT_WEEK_START,
  planningYear: null,
});

export const MODES: readonly Mode[] = ["focus", "shortBreak", "longBreak"];

export function durationFor(mode: Mode, preferences: Preferences): number {
  const minutes = mode === "focus"
    ? preferences.focusMinutes
    : mode === "shortBreak"
    ? preferences.shortBreakMinutes
    : preferences.longBreakMinutes;
  return minutes * 60_000;
}

export function createTimer(
  preferences: Preferences,
  mode: Mode = "focus",
  completedFocuses = 0,
  completionId = 0,
  lastFocusCompletion: FocusCompletion | null = null,
  completedBreaks: readonly CompletedBreak[] = [],
): TimerState {
  const durationMs = durationFor(mode, preferences);
  return {
    version: 1,
    mode,
    status: "idle",
    durationMs,
    remainingMs: durationMs,
    endAt: null,
    completedFocuses,
    completedBreaks,
    completionId,
    focusSessionId: null,
    lastFocusCompletion,
  };
}

export function remainingAt(state: TimerState, now: number): number {
  return state.status === "running" && state.endAt !== null
    ? Math.max(0, Math.min(state.durationMs, state.endAt - now))
    : state.remainingMs;
}

function recordBreak(state: TimerState): readonly CompletedBreak[] {
  const completed = state.completedBreaks ?? [];
  const { mode, completedFocuses: afterFocus } = state;
  if (mode === "focus" || afterFocus < 1 || afterFocus > MAX_CYCLE_SESSIONS ||
    completed.some((entry) => entry.mode === mode && entry.afterFocus === afterFocus)) return completed;
  return [...completed, { mode, afterFocus }];
}

function breakProgress(state: TimerState): readonly CompletedBreak[] {
  // Older timers can still tell us whether the currently displayed break finished.
  return state.completedBreaks ?? (state.status === "completed" ? recordBreak(state) : []);
}

/** Record completion of the current phase once. */
export function settleTimer(state: TimerState, now: number): TimerState {
  if (state.status !== "running" || state.endAt === null || now < state.endAt) return state;
  const lastFocusCompletion = state.mode === "focus"
    ? {
      // The persisted run ID makes recovery and React updater replays idempotent.
      // Older running sessions have a deterministic migration ID instead.
      id: state.focusSessionId ?? `legacy-${state.endAt.toString(36)}-${state.durationMs.toString(36)}-${state.completionId.toString(36)}`,
      completedAt: state.endAt,
      minutes: Math.round(state.durationMs / 60_000),
    }
    : state.lastFocusCompletion;
  return {
    ...state,
    status: "completed",
    remainingMs: 0,
    endAt: null,
    completedFocuses: state.completedFocuses + (state.mode === "focus" ? 1 : 0),
    completedBreaks: recordBreak(state),
    completionId: state.completionId + 1,
    lastCompletedMode: state.mode,
    lastFocusCompletion,
  };
}

function createCompletionId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch { /* Fall back to a local, non-security identifier in restricted contexts. */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function nextMode(state: TimerState, preferences: Preferences): Mode {
  if (state.mode !== "focus") return "focus";
  return state.completedFocuses >= preferences.longBreakInterval
    ? "longBreak"
    : "shortBreak";
}

export function startTimer(
  current: TimerState,
  preferences: Preferences,
  now: number,
): TimerState {
  // A delayed click on a running timer may finish it, but must not also start a break.
  if (current.status === "running") return settleTimer(current, now);
  let state = current;
  if (state.status === "completed") {
    const mode = nextMode(state, preferences);
    const newCycle = mode === "focus" && state.completedFocuses >= preferences.longBreakInterval;
    state = createTimer(preferences, mode, newCycle ? 0 : state.completedFocuses, state.completionId,
      state.lastFocusCompletion, newCycle ? [] : breakProgress(state));
    if (current.lastCompletedMode) state.lastCompletedMode = current.lastCompletedMode;
  }
  return {
    ...state,
    status: "running",
    endAt: now + state.remainingMs,
    focusSessionId: state.mode === "focus" ? state.focusSessionId ?? createCompletionId() : null,
  };
}

export function startNextAutomatically(completed: TimerState, preferences: Preferences, deadline: number, now: number): TimerState {
  const next = nextMode(completed, preferences);
  const autoStart = next === "focus" ? preferences.autoStartFocus : preferences.autoStartBreaks;
  // Recover the next phase only while it would still be running. Missed intervals never count as completed.
  if (!autoStart || now >= deadline + durationFor(next, preferences)) return completed;
  return startTimer(completed, preferences, deadline);
}

export function pauseTimer(current: TimerState, now: number): TimerState {
  const state = settleTimer(current, now);
  if (state.status !== "running") return state;
  return { ...state, status: "paused", remainingMs: remainingAt(state, now), endAt: null };
}

export function resetTimer(state: TimerState, preferences: Preferences): TimerState {
  // Resetting a finished focus phase lets the user repeat that same session.
  const count = state.mode === "focus" && state.status === "completed"
    ? Math.max(0, state.completedFocuses - 1)
    : state.completedFocuses;
  const breaks = breakProgress(state).filter(({ afterFocus }) => afterFocus <= count);
  return createTimer(preferences, state.mode, count, state.completionId, state.lastFocusCompletion, breaks);
}

export function selectMode(
  state: TimerState,
  mode: Mode,
  preferences: Preferences,
): TimerState {
  if (state.status === "running" || state.mode === mode) return state;
  const newCycle = mode === "focus" && state.completedFocuses >= preferences.longBreakInterval;
  return createTimer(preferences, mode, newCycle ? 0 : state.completedFocuses, state.completionId,
    state.lastFocusCompletion, newCycle ? [] : breakProgress(state));
}

export function updateDurations(state: TimerState, preferences: Preferences): TimerState {
  // Shortening a cycle keeps the current focus in its last available slot.
  const pendingFocus = state.mode === "focus" && state.status !== "completed";
  const count = Math.min(state.completedFocuses, preferences.longBreakInterval - (pendingFocus ? 1 : 0));
  const current = count === state.completedFocuses ? state : {
    ...state,
    completedFocuses: count,
    completedBreaks: breakProgress(state).filter(({ afterFocus }) => afterFocus <= count),
  };
  // Never change a phase already in progress, including a paused phase.
  return current.status === "idle"
    ? createTimer(preferences, current.mode, current.completedFocuses, current.completionId, current.lastFocusCompletion, breakProgress(current))
    : current;
}

export function formatTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function msToNextCountdownSecond(remainingMs: number): number {
  return remainingMs > 0 ? remainingMs % 1000 || 1000 : Infinity;
}
