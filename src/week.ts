export const WEEK_STARTS = ["monday", "sunday"] as const;
export type WeekStart = typeof WEEK_STARTS[number];
export const DEFAULT_WEEK_START: WeekStart = "monday";

export function isWeekStart(value: unknown): value is WeekStart {
  return value === "monday" || value === "sunday";
}

export function weekdayIndex(day: number, weekStart: WeekStart): number {
  return (day + (weekStart === "monday" ? 6 : 0)) % 7;
}

export function orderedWeekdays(labels: readonly string[], weekStart: WeekStart): readonly string[] {
  return weekStart === "sunday" ? [labels[6], ...labels.slice(0, 6)] : labels;
}
