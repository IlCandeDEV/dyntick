import { test } from "bun:test";
import { deepEqual, equal, notDeepEqual, notEqual, ok, strictEqual } from "node:assert/strict";
import {
  activityCalendarYears, activityDays, activityLevel, bestStudyDay, calendarMonths, currentStudyStreak, emptyActivity,
  focusAveragePath, localDayKey, longestStudyStreak, mergeActivity, monthlyFocus, monthlyFocusTimeline, monthlyStudyStats, parseActivity,
  recordCompletion, studyStreakMilestones, weekFocusMinutes,
} from "../src/activity.ts";
import { interpolateFocusChart, interpolateGradeChart, smoothTrendPath, trendStroke } from "../src/chart.ts";
import { sampleActivityHistory } from "../src/sampleActivity.ts";
import { parseTimer } from "../src/storage.ts";
import {
  createTimer, DEFAULT_PREFERENCES, type FocusCompletion, pauseTimer,
  resetTimer, selectMode, settleTimer, startTimer, updateDurations,
} from "../src/timer.ts";

const preferences = { ...DEFAULT_PREFERENCES };
const start = new Date(2026, 10, 12, 23, 30).getTime();
const completion = (id: string, completedAt = start, minutes = 25): FocusCompletion =>
  ({ id, completedAt, minutes });

test("activity colors use the displayed thresholds for focus minutes", () => {
  deepEqual([0, 1, 24, 25, 49, 50, 99, 100, 180].map(activityLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test("streaks count focus days once across years and keep the record after a missed day", () => {
  const activity = emptyActivity();
  for (const [id, date] of [
    ["first-day", new Date(2024, 11, 30, 12)],
    ["second-day", new Date(2024, 11, 31, 12)],
    ["second-session", new Date(2024, 11, 31, 16)],
    ["third-day", new Date(2025, 0, 1, 12)],
    ["new-streak", new Date(2025, 0, 4, 12)],
  ] as const) activity.entries[id] = completion(id, date.getTime());
  const days = activityDays(activity);
  equal(currentStudyStreak({}, "2025-01-01"), 0);
  equal(currentStudyStreak(days, "2024-12-29"), 0);
  equal(currentStudyStreak(days, "2025-01-01"), 3);
  equal(currentStudyStreak(days, "2025-01-02"), 3);
  equal(currentStudyStreak(days, "2025-01-03"), 0);
  equal(currentStudyStreak(days, "2025-01-04"), 1);
  equal(longestStudyStreak({}, "2025-01-01"), null);
  deepEqual(longestStudyStreak(days, "2024-12-30"), { days: 1, start: "2024-12-30", end: "2024-12-30" });
  deepEqual(longestStudyStreak(days, "2025-01-04"), { days: 3, start: "2024-12-30", end: "2025-01-01" });
  days["2025-01-05"] = { sessions: 1, minutes: 25 };
  days["2025-01-06"] = { sessions: 1, minutes: 25 };
  deepEqual(longestStudyStreak(days, "2025-01-06"), { days: 3, start: "2025-01-04", end: "2025-01-06" });
});

test("the best study day uses the selected year and prefers the latest day with the same total", () => {
  const days = {
    "2024-01-03": { sessions: 3, minutes: 75 },
    "2023-12-31": { sessions: 1, minutes: 180 },
    "2024-01-01": { sessions: 1, minutes: 75 },
    "2024-01-04": { sessions: 2, minutes: 120 },
  };
  deepEqual(bestStudyDay(days, "2024-01-03", 2024), { date: "2024-01-03", minutes: 75 });
  deepEqual(bestStudyDay(days, "2024-01-03", 2023), { date: "2023-12-31", minutes: 180 });
  deepEqual(bestStudyDay(days, "2024-01-04", 2024), { date: "2024-01-04", minutes: 120 });
  equal(bestStudyDay(days, "2024-01-04", 2025), null);
});

test("milestones start at five consecutive focus days and survive the end of that streak", () => {
  const days = Object.fromEntries([1, 2, 3, 4, 5, 10].map((day) => [
    `2026-11-${String(day).padStart(2, "0")}`, { sessions: 2, minutes: 50 },
  ]));
  const milestonesAt = (today: string) => studyStreakMilestones(longestStudyStreak(days, today)?.days ?? 0);
  const locked = milestonesAt("2026-11-04");
  deepEqual(locked.milestones.map(({ days }) => days), [5, 7, 14, 30, 60, 180, 360]);
  ok(locked.milestones.every(({ earned }) => !earned));
  equal(locked.next, 5);
  const earnedFive = milestonesAt("2026-11-05");
  deepEqual(earnedFive.milestones.filter(({ earned }) => earned).map(({ days }) => days), [5]);
  equal(earnedFive.next, 7);
  equal(currentStudyStreak(days, "2026-11-10"), 1);
  deepEqual(milestonesAt("2026-11-10"), earnedFive);
  equal(studyStreakMilestones(90).next, 180);
  const beforeLast = studyStreakMilestones(359);
  deepEqual(beforeLast.milestones.at(-1), { days: 360, earned: false });
  equal(beforeLast.next, 360);
  const all = studyStreakMilestones(360);
  ok(all.milestones.every(({ earned }) => earned));
  equal(all.next, null);
});

test("monthly stats compare the same elapsed days across years and count distinct study days", () => {
  const days = {
    "2024-12-01": { sessions: 1, minutes: 30 },
    "2024-12-03": { sessions: 1, minutes: 30 },
    "2024-12-04": { sessions: 1, minutes: 100 },
    "2025-01-01": { sessions: 2, minutes: 22 },
    "2025-01-02": { sessions: 1, minutes: 22 },
    "2025-01-03": { sessions: 1, minutes: 22 },
    "2025-01-04": { sessions: 1, minutes: 100 },
  };
  deepEqual(monthlyStudyStats(days, "2025-01-03"), {
    focusMinutes: 66, studyDays: 3, elapsedDays: 3, focusChange: 0.1, studyDaysChange: 0.5,
  });
});

test("monthly stats use the shorter month for comparison and omit a percentage with no baseline", () => {
  const days = {
    "2024-02-01": { sessions: 1, minutes: 50 },
    "2024-02-29": { sessions: 1, minutes: 50 },
    "2024-03-01": { sessions: 1, minutes: 110 },
    "2024-03-31": { sessions: 1, minutes: 120 },
  };
  deepEqual(monthlyStudyStats(days, "2024-03-31"), {
    focusMinutes: 230, studyDays: 2, elapsedDays: 31, focusChange: 0.1, studyDaysChange: -0.5,
  });
  deepEqual(monthlyStudyStats(days, "2024-02-01"), {
    focusMinutes: 50, studyDays: 1, elapsedDays: 1, focusChange: null, studyDaysChange: null,
  });
  equal(monthlyStudyStats({}, "2024-01-01").studyDays, 0);
});

test("calendar months begin on their actual weekday and a leap day remains in February", () => {
  const months = calendarMonths(2024);
  equal(months.length, 12);
  equal(months[0].startRow, 0);
  equal(months[1].startRow, 3);
  equal(months[2].startRow, 4);
  equal(localDayKey(months[1].dates.at(-1)!), "2024-02-29");
  equal(localDayKey(months[2].dates[0]), "2024-03-01");
  equal(months.reduce((length, month) => length + month.dates.length, 0), 366);
  equal(calendarMonths(2025)[1].dates.length, 28);
});

test("Sunday-first activity weeks align the heatmap and the current week total", () => {
  equal(calendarMonths(2026, "sunday")[1].startRow, 0);
  equal(calendarMonths(2026)[1].startRow, 6);
  const days = {
    "2026-01-26": { sessions: 1, minutes: 25 },
    "2026-02-01": { sessions: 1, minutes: 45 },
  };
  equal(weekFocusMinutes(days, "2026-02-01", "sunday"), 45);
  equal(weekFocusMinutes(days, "2026-02-01"), 70);
});

test("activity-year settings offer current, previous, recorded and saved years from launch onward", () => {
  const days = {
    "2020-07-01": { sessions: 1, minutes: 25 },
    "2025-07-01": { sessions: 1, minutes: 25 },
    "2026-07-01": { sessions: 1, minutes: 25 },
    "2026-07-02": { sessions: 1, minutes: 25 },
    "2027-01-01": { sessions: 1, minutes: 25 },
  };
  deepEqual(activityCalendarYears(days, 2026, 2025), [2026]);
  deepEqual(activityCalendarYears({}, 2027, null), [2027, 2026]);
  deepEqual(activityCalendarYears(days, 2029, 2030), [2030, 2029, 2028, 2027, 2026]);
});

test("the average curve shares tangents at rising points and never overshoots its daily values", () => {
  equal(focusAveragePath([], 100), "");
  equal(focusAveragePath([25], 100), "M 0.28 75 H 0.72");
  const segments = focusAveragePath([0, 25, 50, 50, 25], 100).split(" C ").slice(1)
    .map((segment) => segment.split(" ").map(Number));
  deepEqual(segments.map((segment) => segment[5]), [75, 50, 50, 75]);
  equal(segments.length, 4);
  const [first, second, flat] = segments;
  ok(first[0] > 0.5 + 1 / 3 && first[2] < 0.5 + 2 / 3, "The longer handles round the bends");
  ok(first[3] > first[5], "The tangent stays sloped across consecutive increases");
  ok(Math.abs((first[5] - first[3]) - (second[1] - first[5])) < 1e-9);
  deepEqual([flat[1], flat[3]], [50, 50]);
  let start = 100;
  for (const [, firstControl, , secondControl, , end] of segments) {
    ok([firstControl, secondControl].every((value) => value >= Math.min(start, end) && value <= Math.max(start, end)));
    start = end;
  }
});

test("the trend curve joins unevenly spaced dates without overshooting their values", () => {
  const [first, second] = smoothTrendPath([{ x: 0, y: 80 }, { x: 8, y: 50 }, { x: 100, y: 24 }])
    .split(" C ").slice(1).map((segment) => segment.split(" ").map(Number));
  deepEqual(first.slice(4), [8, 50]);
  deepEqual(second.slice(4), [100, 24]);
  const incoming = (first[5] - first[3]) / (first[4] - first[2]);
  const outgoing = (second[1] - first[5]) / (second[0] - first[4]);
  ok(Math.abs(incoming - outgoing) < 1e-9);
  ok([first[1], first[3]].every((y) => y >= 50 && y <= 80));
  ok([second[1], second[3]].every((y) => y >= 24 && y <= 50));
});

test("trend strokes use each chart's golden subdivisions and stay at least one pixel wide", () => {
  const grade = trendStroke(900, 30, 5);
  const focus = trendStroke(900, 30, 6);
  equal(grade.line.toFixed(2), "2.71");
  equal(grade.outline.toFixed(2), "4.38");
  equal(focus.line.toFixed(2), "1.67");
  equal(focus.outline.toFixed(2), "2.71");
  equal(trendStroke(240, 31, 6).line, 1);
});

test("focus transitions retain existing heights and use one interpolated scale for bars and lines", () => {
  const before = { minutes: [60, 120, 30], averages: [60, 90, 70], record: 120, axisMax: 160 };
  const after = { minutes: [100, 200], averages: [100, 150], record: 200, axisMax: 240 };
  deepEqual(interpolateFocusChart(before, after, 0), before);
  const midway = interpolateFocusChart(before, after, 0.5);
  deepEqual(midway, { minutes: [80, 160, 15], averages: [80, 120, 35], record: 160, axisMax: 200 });
  equal(focusAveragePath(midway.averages, midway.axisMax).split(" C ")[0], "M 0.5 60");
  equal(100 * (1 - midway.record / midway.axisMax), 100 * (1 - midway.minutes[1] / midway.axisMax));
  deepEqual(interpolateFocusChart(after, before, 0.5), midway);
});

test("grade transitions match retained dates and bring new dates in along neighbouring grades", () => {
  const start = { floor: 18, ceiling: 30, lineOpacity: 1, points: [
    { time: 1, value: 24, x: 0, opacity: 1 }, { time: 3, value: 28, x: 100, opacity: 1 },
  ] };
  const end = { floor: 10, ceiling: 28, lineOpacity: 1, points: [
    { time: 2, value: 16, x: 0, opacity: 1 }, { time: 3, value: 26, x: 100, opacity: 1 },
  ] };
  const midway = interpolateGradeChart(start, end, 0.5);
  equal(midway.floor, 14);
  equal(midway.ceiling, 29);
  deepEqual(midway.points, [
    { time: 1, value: 20, x: 0, opacity: 0.5 },
    { time: 2, value: 21, x: 25, opacity: 0.5 },
    { time: 3, value: 27, x: 100, opacity: 1 },
  ]);
  const empty = { floor: 0, ceiling: 1, lineOpacity: 0, points: [] };
  const appearing = interpolateGradeChart(empty, start, 0.5);
  const disappearing = interpolateGradeChart(start, empty, 0.5);
  deepEqual(appearing, disappearing);
  ok(appearing.points.every(({ value }) => value >= appearing.floor && value <= appearing.ceiling));
});

test("sample history generates each requested month across year boundaries", () => {
  const demo = sampleActivityHistory("2026-01", { preset: "custom", count: 7, previousMonths: 2 });
  equal(demo.today, "2026-01-31");
  deepEqual(demo.years, [2025, 2026]);
  const counts = new Map<string, number>();
  for (const { completedAt } of Object.values(demo.activity.entries)) {
    const month = localDayKey(new Date(completedAt)).slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  deepEqual([...counts], [["2025-11", 7], ["2025-12", 7], ["2026-01", 7]]);
  const currentOnly = sampleActivityHistory("2026-01", { preset: "custom", count: 7, previousMonths: 0 });
  deepEqual(currentOnly.years, [2026]);
  equal(Object.keys(currentOnly.activity.entries).length, 7);
});

test("full sample months have distinct study patterns and keep them when the range grows", () => {
  const settings = { preset: "many", count: 40, previousMonths: 2 } as const;
  const demo = sampleActivityHistory("2026-12", settings);
  const october = Object.values(demo.days).slice(0, 31);
  const december = Object.values(demo.days).slice(-31);
  equal(Object.keys(demo.days).length, 92);
  notEqual(october.reduce((sum, day) => sum + day.minutes, 0), december.reduce((sum, day) => sum + day.minutes, 0));
  const currentOnly = sampleActivityHistory("2026-12", { ...settings, previousMonths: 0 });
  deepEqual(december, Object.values(currentOnly.days));
});

test("regenerating sample activity changes each month while preserving the configured counts", () => {
  const settings = { preset: "custom", count: 7, previousMonths: 1 } as const;
  const original = sampleActivityHistory("2026-01", settings);
  const regeneratedSettings = { ...settings, seed: 0xae12_438f };
  const regenerated = sampleActivityHistory("2026-01", regeneratedSettings);
  for (const month of ["2025-12", "2026-01"]) {
    const sessionsInMonth = (history: typeof regenerated) => Object.values(history.activity.entries)
      .filter(({ completedAt }) => localDayKey(new Date(completedAt)).startsWith(month));
    const sessions = sessionsInMonth(regenerated);
    equal(sessions.length, settings.count);
    notDeepEqual(sessions, sessionsInMonth(original));
  }
  deepEqual(regenerated, sampleActivityHistory("2026-01", regeneratedSettings));
});

test("time tracking sums daily study, includes zero days in the moving average, and finds the monthly high", () => {
  const activity = emptyActivity();
  for (const [id, date, minutes] of [
    ["older", new Date(2023, 11, 31, 12), 180],
    ["first", new Date(2024, 1, 1, 12), 21],
    ["second-a", new Date(2024, 1, 2, 12), 42],
    ["second-b", new Date(2024, 1, 2, 16), 21],
    ["eighth", new Date(2024, 1, 8, 12), 14],
    ["future-a", new Date(2024, 1, 9, 12), 180],
    ["future-b", new Date(2024, 1, 9, 16), 180],
  ] as const) activity.entries[id] = completion(id, date.getTime(), minutes);
  const february = monthlyFocus(activityDays(activity), "2024-02-08");
  equal(february.daysInMonth, 29);
  deepEqual(february.minutes, [21, 63, 0, 0, 0, 0, 0, 14]);
  deepEqual(february.averages, [21, 42, 28, 21, 16.8, 14, 12, 11]);
  equal(february.record, 63);

  const nextMonth = monthlyFocus(activityDays(activity), "2024-03-01");
  deepEqual(nextMonth.minutes, [0]);
  deepEqual(nextMonth.averages, [0]);
  equal(nextMonth.record, 0);
  equal(monthlyFocus({}, "2024-03-01").record, 0);

  const historical = monthlyFocus(activityDays(activity), "2024-03-01", { year: 2024, month: 2 });
  equal(historical.monthKey, "2024-02");
  equal(historical.minutes.length, 29);
  equal(historical.minutes[8], 360);
  equal(historical.record, 360);

  const future = monthlyFocus(activityDays(activity), "2024-02-08", { year: 2025, month: 2 });
  equal(future.monthKey, "2025-02");
  equal(future.daysInMonth, 28);
  deepEqual(future.minutes, []);
  deepEqual(future.averages, []);
  equal(future.record, 0);
});

test("the focus timeline places each session by local time and splits it across displayed days", () => {
  const activity = emptyActivity();
  for (const [id, date, minutes] of [
    ["midnight", new Date(2026, 1, 1, 0, 10), 20],
    ["crossing-hour", new Date(2026, 1, 5, 9, 15, 30), 40],
    ["later-session", new Date(2026, 1, 5, 9, 50), 20],
    ["exact-hour", new Date(2026, 1, 7, 11), 60],
    ["previous-month", new Date(2026, 0, 31, 12), 25],
    ["future-day", new Date(2026, 1, 9, 16), 180],
  ] as const) activity.entries[id] = completion(id, date.getTime(), minutes);

  const today = "2026-02-08";
  const options = { cycleBreaks: [], maxBreakMinutes: 5 };
  const february = monthlyFocusTimeline(activity, today, { year: 2026, month: 2 }, options);
  const january = monthlyFocusTimeline(activity, today, { year: 2026, month: 1 }, options);
  equal(february.days.length, 8);
  deepEqual(february.days[0], [{ startMinute: 0, endMinute: 10, sessions: 1, focusMinutes: 10, breakMinutes: 0 }]);
  deepEqual(february.days[4], [
    { startMinute: 515.5, endMinute: 555.5, sessions: 1, focusMinutes: 40, breakMinutes: 0 },
    { startMinute: 570, endMinute: 590, sessions: 1, focusMinutes: 20, breakMinutes: 0 },
  ]);
  deepEqual(january.days[30].at(-1), { startMinute: 1430, endMinute: 1440, sessions: 1, focusMinutes: 10, breakMinutes: 0 });
  deepEqual(february.hourlyMinutes.flatMap((value, hour) => value ? [[hour, value]] : []),
    [[0, 10], [8, 24.5], [9, 35.5], [10, 60]]);
  deepEqual(february.typicalHours, { startMinute: 538, endMinute: 627.5 });
  const future = monthlyFocusTimeline(activity, today, { year: 2026, month: 3 }, options);
  deepEqual(future.days, []);
  ok(future.hourlyMinutes.every((minutes) => minutes === 0));
});

test("the focus timeline joins study blocks through breaks and hides bars with no focus time", () => {
  const at = (day: number, hour: number, minute: number) => new Date(2026, 1, day, hour, minute).getTime();
  const activity = emptyActivity();
  activity.entries.first = completion("first", at(4, 10, 25), 25);
  activity.entries.second = completion("second", at(4, 10, 56), 25);
  activity.entries.separate = completion("separate", at(4, 11, 45), 25);
  activity.entries.olderFirst = completion("olderFirst", at(3, 9, 25), 25);
  activity.entries.olderSecond = completion("olderSecond", at(3, 10, 6), 25);
  activity.entries.beforeMidnight = completion("beforeMidnight", at(28, 23, 55), 25);
  const cycleBreaks = [
    { startAt: at(4, 9, 46), endAt: at(4, 9, 51) },
    { startAt: at(4, 10, 25), endAt: at(4, 10, 30) },
    { startAt: at(4, 10, 56), endAt: at(4, 11, 11) },
    { startAt: at(28, 23, 55), endAt: new Date(2026, 2, 1, 0, 10).getTime() },
  ];
  const options = { cycleBreaks, maxBreakMinutes: 15 };
  const timeline = monthlyFocusTimeline(activity, "2026-03-01", { year: 2026, month: 2 }, options);
  deepEqual(timeline.days[2], [{ startMinute: 540, endMinute: 606, sessions: 2, focusMinutes: 50, breakMinutes: 16 }]);
  deepEqual(timeline.days[3], [
    { startMinute: 600, endMinute: 671, sessions: 2, focusMinutes: 50, breakMinutes: 21 },
    { startMinute: 680, endMinute: 705, sessions: 1, focusMinutes: 25, breakMinutes: 0 },
  ]);
  equal(timeline.dailyFocusMinutes[3], 75);
  equal(timeline.hourlyMinutes[10], 56);
  deepEqual(timeline.days[27], [{ startMinute: 1410, endMinute: 1440, sessions: 1, focusMinutes: 25, breakMinutes: 5 }]);
  const nextMonth = monthlyFocusTimeline(activity, "2026-03-01", { year: 2026, month: 3 }, options);
  deepEqual(nextMonth.days, [[]]);
  deepEqual(nextMonth.dailyFocusMinutes, [0]);
  equal(nextMonth.typicalHours, null);
});

test("study block details count both overlapping sessions and their shared time once", () => {
  const at = (minute: number) => new Date(2026, 1, 4, 10, minute).getTime();
  const activity = emptyActivity();
  activity.entries.first = completion("first", at(25), 25);
  activity.entries.second = completion("second", at(30), 25);
  const { days } = monthlyFocusTimeline(activity, "2026-02-04", { year: 2026, month: 2 }, {
    cycleBreaks: [{ startAt: at(30), endAt: at(35) }], maxBreakMinutes: 5,
  });
  deepEqual(days[3], [{ startMinute: 600, endMinute: 635, sessions: 2, focusMinutes: 30, breakMinutes: 5 }]);
});

test("activity parsing recovers damaged data and validates each completion independently", () => {
  for (const raw of [null, "broken", "null", "[]", "{}", '{"version":2,"entries":{}}']) {
    deepEqual(parseActivity(raw), emptyActivity());
  }
  const parsed = parseActivity(JSON.stringify({ version: 1, entries: {
    valid: { ...completion("valid"), ignored: "not persisted" },
    mismatched: completion("another-id"),
    negative: completion("negative", -1),
    invalidDate: completion("invalidDate", 8_640_000_000_000_001),
    fractional: completion("fractional", start + 0.5),
    tooShort: completion("tooShort", start, 0),
    tooLong: completion("tooLong", start, 181),
    invalidMinutes: completion("invalidMinutes", start, 2.5),
  } }));
  deepEqual(parsed.entries, { valid: completion("valid") });
});

test("untrusted object-property IDs remain ordinary entries and cannot mutate prototypes", () => {
  const raw = '{"version":1,"entries":{"__proto__":{"id":"__proto__","completedAt":0,"minutes":1},"constructor":{"id":"constructor","completedAt":0,"minutes":1}}}';
  const parsed = parseActivity(raw);
  const merged = mergeActivity(emptyActivity(), parsed);
  equal(Object.keys(merged.entries).length, 2);
  equal(Object.getPrototypeOf(merged.entries), Object.prototype);
  equal(Object.hasOwn(merged.entries, "__proto__"), true);
  equal(activityDays(merged)["1970-01-01"]?.sessions ??
    Object.values(activityDays(merged))[0].sessions, 2);
});

test("concurrent sessions finishing together merge by ID rather than timestamp", () => {
  const first = recordCompletion(emptyActivity(), completion("tab-a"));
  const second = recordCompletion(emptyActivity(), completion("tab-b"));
  const union = mergeActivity(first, second);
  equal(Object.keys(union.entries).length, 2);
  strictEqual(mergeActivity(union, first), union);
  strictEqual(recordCompletion(union, completion("tab-a")), union);
  deepEqual(union, mergeActivity(second, first));
});

test("conflicting duplicate IDs converge to the same value", () => {
  const first = recordCompletion(emptyActivity(), completion("same", start, 25));
  const second = recordCompletion(emptyActivity(), completion("same", start + 1000, 30));
  const a = mergeActivity(first, second);
  const b = mergeActivity(second, first);
  deepEqual(a, b);
  strictEqual(mergeActivity(a, b), a);
  equal(a.entries.same.completedAt, start);
});

test("a persisted session ID makes updater replays and background recovery idempotent", () => {
  const running = startTimer(createTimer(preferences), preferences, start);
  equal(typeof running.focusSessionId, "string");
  const first = settleTimer(running, running.endAt!);
  const recovered = settleTimer(running, start + 7 * 86_400_000);
  equal(first.lastFocusCompletion!.id, running.focusSessionId);
  deepEqual(first.lastFocusCompletion, recovered.lastFocusCompletion);
  equal(recovered.lastFocusCompletion!.completedAt, running.endAt);
  let activity = recordCompletion(emptyActivity(), first.lastFocusCompletion!);
  activity = recordCompletion(activity, recovered.lastFocusCompletion!);
  equal(Object.keys(activity.entries).length, 1);
  const days = activityDays(activity);
  deepEqual(days["2026-11-12"], { sessions: 1, minutes: 25 });
  equal(days["2026-11-19"], undefined);
});

test("pause and resume preserve focus identity and credit only the configured study duration", () => {
  const running = startTimer(createTimer(preferences), preferences, start);
  const paused = pauseTimer(running, start + 10_000);
  const resumed = startTimer(paused, preferences, start + 86_400_000);
  equal(resumed.focusSessionId, running.focusSessionId);
  const updated = updateDurations(resumed, { ...preferences, focusMinutes: 60 });
  const finished = settleTimer(updated, updated.endAt!);
  equal(finished.lastFocusCompletion!.minutes, 25);
  equal(finished.lastFocusCompletion!.completedAt, resumed.endAt);
});

test("cancelling and breaks earn no activity; repeating a completed focus creates a new session", () => {
  const running = startTimer(createTimer(preferences), preferences, start);
  const cancelled = resetTimer(running, preferences);
  equal(cancelled.lastFocusCompletion, null);
  equal(cancelled.focusSessionId, null);
  equal(selectMode(cancelled, "shortBreak", preferences).lastFocusCompletion, null);
  const finished = settleTimer(running, running.endAt!);
  const breakRunning = startTimer(finished, preferences, running.endAt! + 1);
  const breakFinished = settleTimer(breakRunning, breakRunning.endAt!);
  strictEqual(breakFinished.lastFocusCompletion, finished.lastFocusCompletion);
  let activity = recordCompletion(emptyActivity(), finished.lastFocusCompletion!);
  activity = recordCompletion(activity, breakFinished.lastFocusCompletion!);
  equal(Object.keys(activity.entries).length, 1);
  const repeated = startTimer(resetTimer(finished, preferences), preferences, start + 3_000_000);
  notEqual(repeated.focusSessionId, running.focusSessionId);
  const repeatedFinished = settleTimer(repeated, repeated.endAt!);
  activity = recordCompletion(activity, repeatedFinished.lastFocusCompletion!);
  equal(Object.keys(activity.entries).length, 2);
});

test("legacy expired timers recover a stable completion, and completed timers survive refresh", () => {
  const running = startTimer(createTimer(preferences), preferences, start);
  const legacy = JSON.parse(JSON.stringify(running));
  delete legacy.focusSessionId;
  delete legacy.lastFocusCompletion;
  const first = parseTimer(JSON.stringify(legacy), preferences, start + 86_400_000);
  const second = parseTimer(JSON.stringify(legacy), preferences, start + 2 * 86_400_000);
  deepEqual(first.lastFocusCompletion, second.lastFocusCompletion);
  equal(first.lastFocusCompletion!.completedAt, running.endAt);
  const reloaded = parseTimer(JSON.stringify(first), preferences, start + 3 * 86_400_000);
  deepEqual(reloaded.lastFocusCompletion, first.lastFocusCompletion);
  let activity = recordCompletion(emptyActivity(), first.lastFocusCompletion!);
  activity = recordCompletion(activity, second.lastFocusCompletion!);
  activity = recordCompletion(activity, reloaded.lastFocusCompletion!);
  equal(Object.keys(activity.entries).length, 1);
});
