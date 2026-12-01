import { FIRST_ACTIVITY_YEAR, isActivityYear, type FocusCompletion } from "./timer.ts";
import { readStorage, type StorageLike } from "./storage.ts";

export const ACTIVITY_KEY = "dyntick.activity.v1";
export const ACTIVITY_MINUTE_LEVELS = [0, 1, 25, 50, 100] as const;

export interface StudyActivity {
  version: 1;
  entries: Record<string, FocusCompletion>;
}

export interface ActivityDay {
  sessions: number;
  minutes: number;
}

export interface StudyStreak {
  days: number;
  start: string;
  end: string;
}

const STREAK_MILESTONES = [5, 7, 14, 30, 60, 180, 360] as const;

export function studyStreakMilestones(longestStreak: number) {
  const milestones = STREAK_MILESTONES.map((days) => ({ days, earned: days <= longestStreak }));
  return { milestones, next: milestones.find((milestone) => !milestone.earned)?.days ?? null };
}

export function activityLevel(minutes: number): number {
  return ACTIVITY_MINUTE_LEVELS.reduce<number>((level, minimum, index) => minutes >= minimum ? index : level, 0);
}

export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function emptyActivity(): StudyActivity {
  return { version: 1, entries: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validCompletion(id: string, value: unknown): value is FocusCompletion {
  return id.length > 0 && id.length <= 128 && isRecord(value) &&
    value.id === id &&
    Number.isSafeInteger(value.completedAt) && Number(value.completedAt) >= 0 &&
    Number(value.completedAt) <= 8_640_000_000_000_000 &&
    Number.isSafeInteger(value.minutes) && Number(value.minutes) >= 1 && Number(value.minutes) <= 180;
}

export function parseActivity(raw: string | null): StudyActivity {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(value) || value.version !== 1 || !isRecord(value.entries)) return emptyActivity();
    const entries: [string, FocusCompletion][] = [];
    for (const [id, completion] of Object.entries(value.entries)) {
      if (validCompletion(id, completion)) {
        entries.push([id, { id, completedAt: completion.completedAt, minutes: completion.minutes }]);
      }
    }
    return { version: 1, entries: Object.fromEntries(entries) };
  } catch {
    return emptyActivity();
  }
}

/** Merge browser tabs by the unique completion ID, keeping concurrent sessions. */
export function mergeActivity(left: StudyActivity, right: StudyActivity): StudyActivity {
  let entries: Record<string, FocusCompletion> | null = null;
  for (const [id, completion] of Object.entries(right.entries)) {
    const previous = Object.hasOwn(left.entries, id) ? left.entries[id] : undefined;
    // Conflicting copies of an ID converge deterministically instead of ping-ponging.
    if (previous && (previous.completedAt < completion.completedAt ||
      (previous.completedAt === completion.completedAt && previous.minutes <= completion.minutes))) continue;
    entries ??= { ...left.entries };
    Object.defineProperty(entries, id, { value: completion, enumerable: true, configurable: true, writable: true });
  }
  return entries ? { version: 1, entries } : left;
}

export function recordCompletion(
  activity: StudyActivity,
  completion: FocusCompletion,
): StudyActivity {
  return mergeActivity(activity, {
    version: 1,
    entries: { [completion.id]: completion },
  });
}

export function activityDays(activity: StudyActivity): Record<string, ActivityDay> {
  const days: Record<string, ActivityDay> = {};
  for (const completion of Object.values(activity.entries)) {
    const date = new Date(completion.completedAt);
    if (!Number.isFinite(date.getTime())) continue;
    const key = localDayKey(date);
    const day = days[key] ??= { sessions: 0, minutes: 0 };
    day.sessions += 1;
    day.minutes += completion.minutes;
  }
  return days;
}

export function currentStudyStreak(days: Record<string, ActivityDay>, today: string): number {
  // The keys already represent local days. Advance the date labels in UTC to avoid clock changes.
  const date = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return 0;
  // Yesterday's streak stays active until the current day ends.
  if (!days[today]?.sessions) date.setUTCDate(date.getUTCDate() - 1);
  let count = 0;
  while ((days[date.toISOString().slice(0, 10)]?.sessions ?? 0) > 0) {
    count++;
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return count;
}

function hasElapsedDay(day: string, today: string): boolean {
  return day.length < today.length || (day.length === today.length && day <= today);
}

export function longestStudyStreak(days: Record<string, ActivityDay>, today: string): StudyStreak | null {
  const studied = Object.keys(days)
    .filter((day) => days[day].sessions > 0 && hasElapsedDay(day, today))
    .map((date) => ({ date, midnight: Date.parse(`${date}T00:00:00Z`) }))
    .filter(({ midnight }) => Number.isFinite(midnight))
    .sort((a, b) => a.midnight - b.midnight);
  let previous = -Infinity;
  let start = "";
  let count = 0;
  let longest: StudyStreak | null = null;
  for (const { date, midnight } of studied) {
    // Compare local calendar labels at UTC midnight so changes of clock cannot break a streak.
    if (midnight - previous !== 86_400_000) {
      start = date;
      count = 0;
    }
    count++;
    if (!longest || count >= longest.days) longest = { days: count, start, end: date };
    previous = midnight;
  }
  return longest;
}

export function bestStudyDay(days: Record<string, ActivityDay>, today: string, year?: number) {
  const yearPrefix = year === undefined ? "" : `${year}-`;
  let best: { date: string; minutes: number } | null = null;
  for (const [date, { minutes }] of Object.entries(days)) {
    if (minutes <= 0 || !date.startsWith(yearPrefix) || !hasElapsedDay(date, today)) continue;
    if (!best || minutes > best.minutes || (minutes === best.minutes && hasElapsedDay(best.date, date))) {
      best = { date, minutes };
    }
  }
  return best;
}

export function calendarMonths(year: number) {
  return Array.from({ length: 12 }, (_, month) => {
    const first = new Date(year, month, 1, 12);
    const length = new Date(year, month + 1, 0, 12).getDate();
    const startRow = (first.getDay() + 6) % 7;
    const dates = Array.from({ length }, (_, index) => new Date(year, month, index + 1, 12));
    return { first, startRow, dates };
  });
}

export function activityCalendarYears(days: Record<string, ActivityDay>, currentYear: number, preferredYear: number | null): number[] {
  const years = new Set([Math.max(FIRST_ACTIVITY_YEAR, currentYear)]);
  if (isActivityYear(currentYear - 1)) years.add(currentYear - 1);
  if (isActivityYear(preferredYear)) years.add(preferredYear);
  for (const day of Object.keys(days)) {
    const year = Number(day.split("-", 1)[0]);
    if (isActivityYear(year) && year <= currentYear) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

function monthActivity(days: Record<string, ActivityDay>, today: string, period?: { year: number; month: number }) {
  const [currentYear, currentMonth, dayOfMonth] = today.split("-").map(Number);
  const { year, month } = period ?? { year: currentYear, month: currentMonth };
  const first = new Date(year, month - 1, 1, 12);
  const daysInMonth = new Date(year, month, 0, 12).getDate();
  const monthKey = localDayKey(first).slice(0, -3);
  const currentMonthKey = today.slice(0, -3);
  const elapsed = monthKey < currentMonthKey ? daysInMonth : monthKey === currentMonthKey ? dayOfMonth : 0;
  const elapsedDays = Array.from({ length: elapsed }, (_, index): ActivityDay | undefined =>
    days[`${monthKey}-${String(index + 1).padStart(2, "0")}`]);
  return { first, monthKey, daysInMonth, elapsedDays };
}

export function monthlyStudyStats(days: Record<string, ActivityDay>, today: string) {
  const current = monthActivity(days, today);
  const previousMonth = new Date(current.first.getFullYear(), current.first.getMonth() - 1, 1, 12);
  const previous = monthActivity(days, today, { year: previousMonth.getFullYear(), month: previousMonth.getMonth() + 1 });
  // Compare equal spans even when the previous month had fewer days.
  const comparedDays = Math.min(current.elapsedDays.length, previous.daysInMonth);
  let focusMinutes = 0;
  let studyDays = 0;
  let comparedMinutes = 0;
  let previousMinutes = 0;
  let comparedStudyDays = 0;
  let previousStudyDays = 0;
  for (const [index, day] of current.elapsedDays.entries()) {
    const minutes = day?.minutes ?? 0;
    const studied = (day?.sessions ?? 0) > 0;
    focusMinutes += minutes;
    if (studied) studyDays++;
    if (index < comparedDays) {
      const previousDay = previous.elapsedDays[index];
      comparedMinutes += minutes;
      previousMinutes += previousDay?.minutes ?? 0;
      if (studied) comparedStudyDays++;
      if ((previousDay?.sessions ?? 0) > 0) previousStudyDays++;
    }
  }
  return {
    focusMinutes, studyDays, elapsedDays: current.elapsedDays.length,
    focusChange: previousMinutes > 0 ? (comparedMinutes - previousMinutes) / previousMinutes : null,
    studyDaysChange: previousStudyDays > 0 ? (comparedStudyDays - previousStudyDays) / previousStudyDays : null,
  };
}

export function monthlyFocus(days: Record<string, ActivityDay>, today: string, period?: { year: number; month: number }) {
  const { first, monthKey, daysInMonth, elapsedDays } = monthActivity(days, today, period);
  const minutes = elapsedDays.map((day) => day?.minutes ?? 0);
  let windowTotal = 0;
  const averages = minutes.map((value, index) => {
    windowTotal += value - (minutes[index - 7] ?? 0);
    return windowTotal / Math.min(index + 1, 7);
  });
  const record = bestStudyDay(days, today)?.minutes ?? 0;
  return { first, monthKey, daysInMonth, minutes, averages, record };
}

export interface FocusInterval {
  startMinute: number;
  endMinute: number;
}

export interface StudyTimeRange {
  startAt: number;
  endAt: number;
}

function focusTimePercentile(minuteWeights: readonly number[], target: number): number {
  let total = 0;
  for (const [minute, weight] of minuteWeights.entries()) {
    total += weight;
    if (weight > 0 && total >= target) return minute + 1 - (total - target) / weight;
  }
  return minuteWeights.length;
}

export function monthlyFocusTimeline(activity: StudyActivity, today: string, period: { year: number; month: number },
  { cycleBreaks, maxBreakMinutes }: { cycleBreaks: readonly StudyTimeRange[]; maxBreakMinutes: number }) {
  const { first, elapsedDays } = monthActivity({}, today, period);
  const days: FocusInterval[][] = Array.from(elapsedDays, () => []);
  const minuteMs = 60_000;
  const maxGap = (maxBreakMinutes + 1) * minuteMs;
  const hourlyMs = Array<number>(24).fill(0);
  const dailyMs = Array<number>(days.length).fill(0);
  const minuteWeights = Array<number>(24 * 60).fill(0);
  const year = first.getFullYear();
  const month = first.getMonth();
  const startAt = new Date(year, month, 1).getTime();
  const endAt = new Date(year, month, days.length + 1).getTime();
  const nearMonth = (start: number, end: number) => start < endAt + maxGap && end > startAt - maxGap &&
    localDayKey(new Date(end)) <= today;

  // Clip to the displayed month and split at midnight and local clock changes.
  const forEachMinute = (range: StudyTimeRange, visit: (day: number, hour: number, startMinute: number,
    endMinute: number, elapsedMs: number) => void) => {
    const limit = Math.min(range.endAt, endAt);
    let cursor = Math.max(range.startAt, startAt);
    while (cursor < limit) {
      const date = new Date(cursor);
      const day = date.getDate() - 1;
      const hour = date.getHours();
      const wallMinute = hour * 60 + date.getMinutes();
      const startMinute = wallMinute + (cursor % minuteMs) / minuteMs;
      const boundary = (Math.floor(cursor / minuteMs) + 1) * minuteMs;
      const end = Math.min(limit, boundary);
      const endMinute = wallMinute + (end === boundary ? 1 : (end % minuteMs) / minuteMs);
      visit(day, hour, startMinute, endMinute, end - cursor);
      cursor = end;
    }
  };

  const ranges = cycleBreaks.filter((range) => nearMonth(range.startAt, range.endAt))
    .map((range) => ({ ...range, isBreak: true }));
  for (const { completedAt, minutes } of Object.values(activity.entries)) {
    const range = { startAt: completedAt - minutes * minuteMs, endAt: completedAt };
    if (!nearMonth(range.startAt, range.endAt)) continue;
    ranges.push({ ...range, isBreak: false });
    forEachMinute(range, (day, hour, startMinute, _end, elapsedMs) => {
      hourlyMs[hour] += elapsedMs;
      dailyMs[day] += elapsedMs;
      minuteWeights[Math.floor(startMinute)] += elapsedMs;
    });
  }

  // History recorded before break tracking only has focus times. Join nearby
  // intervals using the configured break lengths and a minute to start the timer.
  ranges.sort((a, b) => a.startAt - b.startAt);
  const blocks: typeof ranges = [];
  for (const range of ranges) {
    const block = blocks.at(-1);
    const gap = block?.isBreak || range.isBreak ? minuteMs : maxGap;
    if (!block || range.startAt > block.endAt + gap) {
      blocks.push({ ...range });
    } else if (range.endAt > block.endAt) {
      block.endAt = range.endAt;
      block.isBreak = range.isBreak;
    }
  }

  for (const block of blocks) {
    let fragment: FocusInterval | undefined;
    let fragmentDay = -1;
    forEachMinute(block, (day, _hour, startMinute, endMinute) => {
      if (fragment && fragmentDay === day && fragment.endMinute === startMinute) {
        fragment.endMinute = endMinute;
      } else {
        fragment = { startMinute, endMinute };
        fragmentDay = day;
        days[day].push(fragment);
      }
    });
  }

  for (const intervals of days) intervals.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const totalFocusMs = dailyMs.reduce((total, milliseconds) => total + milliseconds, 0);
  const typicalHours = totalFocusMs ? {
    startMinute: focusTimePercentile(minuteWeights, totalFocusMs / 4),
    endMinute: focusTimePercentile(minuteWeights, totalFocusMs * 3 / 4),
  } : null;
  return { days, typicalHours, hourlyMinutes: hourlyMs.map((ms) => ms / minuteMs), dailyFocusMinutes: dailyMs.map((ms) => ms / minuteMs) };
}

export function focusAveragePath(values: readonly number[], axisMax: number): string {
  if (values.length === 0) return "";
  const levels = values.map((value) => 100 * (1 - value / axisMax));
  if (levels.length === 1) return `M 0.28 ${levels[0]} H 0.72`;

  const slopes = levels.map((level, index) => {
    const before = level - (levels[index - 1] ?? level);
    const after = (levels[index + 1] ?? level) - level;
    // Share a tangent across each point and flatten it at changes in direction.
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  });
  const segments = levels.slice(1).map((end, index) => {
    const x = index + 0.5;
    const startControl = levels[index] + slopes[index] / 3;
    const endControl = end - slopes[index + 1] / 3;
    return `C ${x + 1 / 3} ${startControl} ${x + 2 / 3} ${endControl} ${x + 1} ${end}`;
  });
  return [`M 0.5 ${levels[0]}`, ...segments].join(" ");
}

export function sameActivity(left: StudyActivity, right: StudyActivity): boolean {
  const leftIds = Object.keys(left.entries);
  const rightIds = Object.keys(right.entries);
  return leftIds.length === rightIds.length && leftIds.every((id) => {
    const a = left.entries[id];
    const b = Object.hasOwn(right.entries, id) ? right.entries[id] : undefined;
    return b !== undefined && a.completedAt === b.completedAt && a.minutes === b.minutes;
  });
}

/** Canonical ordering avoids storage events caused only by different merge order. */
export function serializeActivity(activity: StudyActivity): string {
  const entries = Object.fromEntries(Object.keys(activity.entries).sort().map((id) => {
    const completion = activity.entries[id];
    return [id, { id, completedAt: completion.completedAt, minutes: completion.minutes }];
  }));
  return JSON.stringify({ version: 1, entries });
}

/** Read before writing so a tab never knowingly overwrites another tab's sessions. */
export function persistActivity(
  activity: StudyActivity,
  storage: StorageLike | null,
): { activity: StudyActivity; persisted: boolean } {
  const raw = readStorage(storage, ACTIVITY_KEY);
  const merged = mergeActivity(activity, parseActivity(raw));
  const serialized = serializeActivity(merged);
  if (raw === serialized) return { activity: merged, persisted: true };
  try {
    if (!storage) return { activity: merged, persisted: false };
    storage.setItem(ACTIVITY_KEY, serialized);
    return { activity: merged, persisted: true };
  } catch {
    return { activity: merged, persisted: false };
  }
}
