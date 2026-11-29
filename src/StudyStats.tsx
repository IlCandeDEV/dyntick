import { useMemo } from "react";
import { bestStudyDay, monthlyStudyStats, type ActivityDay, type StudyStreak } from "./activity.ts";
import type { Messages } from "./i18n.ts";
import { formatExamDate as formatCalendarDate, type DateFormat } from "./planning.ts";

function formatFocusTime(minutes: number, locale: string): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const format = (value: number, unit: "hour" | "minute") =>
    new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(value);
  if (!hours) return format(minutes, "minute");
  return remainder ? `${format(hours, "hour")} ${format(remainder, "minute")}` : format(hours, "hour");
}

export function StudyStats({ days, today, year, dateFormat, longestStreak, copy }: {
  days: Record<string, ActivityDay>; today: string; year: number; dateFormat: DateFormat; longestStreak: StudyStreak | null; copy: Messages;
}) {
  const { focusMinutes, studyDays, elapsedDays, focusChange, studyDaysChange } =
    useMemo(() => monthlyStudyStats(days, today), [days, today]);
  const bestDay = useMemo(() => bestStudyDay(days, today, year), [days, today, year]);
  const number = new Intl.NumberFormat(copy.locale);
  const date = new Intl.DateTimeFormat(copy.locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const percent = new Intl.NumberFormat(copy.locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
  const focusComparison = focusChange === null ? copy.stats.noComparison : copy.stats.comparison(percent.format(focusChange));
  const studyDaysComparison = studyDaysChange === null ? copy.stats.noStudyDaysComparison : copy.stats.comparison(percent.format(studyDaysChange));

  return (
    <section className="study-stats-card secondary-card" aria-labelledby="study-stats-title">
      <h2 id="study-stats-title">{copy.stats.title}</h2>
      <dl className="study-stats-metrics">
        <div>
          <dt>{copy.stats.focusTime}</dt>
          <dd><strong>{formatFocusTime(focusMinutes, copy.locale)}</strong><span>{focusComparison}</span></dd>
        </div>
        <div>
          <dt>{copy.stats.studyDays}</dt>
          <dd><strong>{copy.stats.daysCount(number.format(studyDays), number.format(elapsedDays))}</strong><span>{studyDaysComparison}</span></dd>
        </div>
        <div>
          <dt>{copy.stats.longestStreak}</dt>
          <dd>
            <strong>{copy.streak.days(longestStreak?.days ?? 0)}</strong>
            {longestStreak && <span>
              <time dateTime={longestStreak.start}>{formatCalendarDate(longestStreak.start, dateFormat)}</time>
              {longestStreak.start !== longestStreak.end && <>{" – "}<time dateTime={longestStreak.end}>{formatCalendarDate(longestStreak.end, dateFormat)}</time></>}
            </span>}
          </dd>
        </div>
        <div>
          <dt>{copy.stats.bestDay(year)}</dt>
          <dd>
            <strong>{bestDay ? formatFocusTime(bestDay.minutes, copy.locale) : "—"}</strong>
            {bestDay && <span><time dateTime={bestDay.date}>{date.format(new Date(`${bestDay.date}T00:00:00Z`))}</time></span>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
