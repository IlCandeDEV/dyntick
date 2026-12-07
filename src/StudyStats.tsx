import { useMemo } from "react";
import { bestStudyDay, monthlyStudyStats, type ActivityDay, type StudyStreak } from "./activity.ts";
import type { Messages } from "./i18n.ts";
import { formatExamDate as formatCalendarDate, type DateFormat } from "./planning.ts";
import { useAnimatedNumbers } from "./useAnimatedValue.ts";

function formatFocusTime(minutes: number, hour: Intl.NumberFormat, minute: Intl.NumberFormat): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return minute.format(minutes);
  return remainder ? `${hour.format(hours)} ${minute.format(remainder)}` : hour.format(hours);
}

export function StudyStats({ active, days, today, year, dateFormat, longestStreak, copy }: {
  active: boolean; days: Record<string, ActivityDay>; today: string; year: number; dateFormat: DateFormat;
  longestStreak: StudyStreak | null; copy: Messages;
}) {
  const { focusMinutes, studyDays, elapsedDays, focusChange, studyDaysChange } =
    useMemo(() => monthlyStudyStats(days, today), [days, today]);
  const bestDay = useMemo(() => bestStudyDay(days, today, year), [days, today, year]);
  const longestDays = longestStreak?.days ?? 0;
  const bestMinutes = bestDay?.minutes ?? 0;
  const target = useMemo(() => [focusMinutes, studyDays, elapsedDays, longestDays, bestMinutes, focusChange ?? 0, studyDaysChange ?? 0],
    [focusMinutes, studyDays, elapsedDays, longestDays, bestMinutes, focusChange, studyDaysChange]);
  const [minutes, studied, elapsed, longest, best, focusTrend, daysTrend] = useAnimatedNumbers(target, active);
  const { number, date, percent, hour, minute } = useMemo(() => ({
    number: new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 0 }),
    date: new Intl.DateTimeFormat(copy.locale, { day: "numeric", month: "short", timeZone: "UTC" }),
    percent: new Intl.NumberFormat(copy.locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 }),
    hour: new Intl.NumberFormat(copy.locale, { style: "unit", unit: "hour", unitDisplay: "short" }),
    minute: new Intl.NumberFormat(copy.locale, { style: "unit", unit: "minute", unitDisplay: "short" }),
  }), [copy.locale]);
  const focusComparison = focusChange === null ? copy.stats.noComparison : copy.stats.comparison(percent.format(focusTrend));
  const studyDaysComparison = studyDaysChange === null ? copy.stats.noStudyDaysComparison : copy.stats.comparison(percent.format(daysTrend));

  return (
    <section className="study-stats-card secondary-card" aria-labelledby="study-stats-title">
      <h2 id="study-stats-title">{copy.stats.title}</h2>
      <dl className="study-stats-metrics">
        <div>
          <dt>{copy.stats.focusTime}</dt>
          <dd><strong>{formatFocusTime(Math.round(minutes), hour, minute)}</strong><span>{focusComparison}</span></dd>
        </div>
        <div>
          <dt>{copy.stats.studyDays}</dt>
          <dd><strong>{copy.stats.daysCount(number.format(studied), number.format(elapsed))}</strong><span>{studyDaysComparison}</span></dd>
        </div>
        <div>
          <dt>{copy.stats.longestStreak}</dt>
          <dd>
            <strong>{copy.streak.days(Math.round(longest))}</strong>
            {longestStreak && <span>
              <time dateTime={longestStreak.start}>{formatCalendarDate(longestStreak.start, dateFormat)}</time>
              {longestStreak.start !== longestStreak.end && <>{" – "}<time dateTime={longestStreak.end}>{formatCalendarDate(longestStreak.end, dateFormat)}</time></>}
            </span>}
          </dd>
        </div>
        <div>
          <dt>{copy.stats.bestDay(year)}</dt>
          <dd>
            <strong>{bestDay ? formatFocusTime(Math.round(best), hour, minute) : "—"}</strong>
            {bestDay && <span><time dateTime={bestDay.date}>{date.format(new Date(`${bestDay.date}T00:00:00Z`))}</time></span>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
