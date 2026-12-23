import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ACTIVITY_MINUTE_LEVELS, activityLevel, calendarMonths, currentStudyStreak, localDayKey, longestStudyStreak, type ActivityDay, type RecordedBreak, type StudyActivity } from "./activity.ts";
import { CalendarNavigation } from "./CalendarNavigation.tsx";
import type { Messages } from "./i18n.ts";
import { Icon } from "./Icons.tsx";
import type { DateFormat } from "./planning.ts";
import { StreakCard } from "./StreakCard.tsx";
import { StudyStats } from "./StudyStats.tsx";
import { STREAK_CARD_ID } from "./StudyPages.tsx";
import { TimeTracking } from "./TimeTracking.tsx";
import { orderedWeekdays, type WeekStart } from "./week.ts";
import { FIRST_ACTIVITY_YEAR, isActivityYear, type HourFormat } from "./timer.ts";
import { useAnimatedNumbers } from "./useAnimatedValue.ts";

function calendarDay(target: EventTarget): string | undefined {
  return target instanceof Element ? target.closest<HTMLElement>("button[data-day]")?.dataset.day : undefined;
}

function groupByDay<T>(entries: readonly T[], timestamp: (entry: T) => number) {
  const records = new Map<string, T[]>();
  for (const entry of entries) {
    const key = localDayKey(new Date(timestamp(entry)));
    const day = records.get(key);
    if (day) day.push(entry);
    else records.set(key, [entry]);
  }
  return records;
}

type CalendarCell = { key: string; sessions?: number; level?: number; label?: string };

const CalendarMonth = memo(function CalendarMonth({ label, startRow, cells, today, selected }: {
  label: string;
  startRow: number;
  cells: readonly CalendarCell[];
  today: string;
  selected: string | null;
}) {
  return <div className="calendar-month">
    <span className="calendar-month-label" aria-hidden="true">{label}</span>
    <div className="calendar-month-days">
      {Array.from({ length: startRow }, (_, row) => <span key={row} aria-hidden="true" />)}
      {cells.map(({ key, sessions, level, label }) => label === undefined
        ? <span className="activity-cell future" key={key} aria-hidden="true" />
        : <button type="button" key={key} className="activity-cell" data-day={key} data-count={sessions}
          data-level={level} data-today={key === today || undefined}
          aria-label={label} title={label} aria-pressed={key === selected} tabIndex={key === selected ? 0 : -1} />)}
    </div>
  </div>;
});

function DaySummary({ date, minutes, sessions, shortBreaks, longBreaks, active, copy }: {
  date: string;
  minutes: number;
  sessions: number;
  shortBreaks: number;
  longBreaks: number;
  active: boolean;
  copy: Messages;
}) {
  const target = useMemo(() => [minutes, sessions, shortBreaks, longBreaks], [minutes, sessions, shortBreaks, longBreaks]);
  const displayed = useAnimatedNumbers(target, active);

  const labels = ([focusMinutes, focusSessions, short, long]: readonly number[]) => [
    `${focusMinutes} min`, copy.sessionsCount(focusSessions),
    copy.historyColumns.shortBreakCount(short), copy.historyColumns.longBreakCount(long),
  ];
  return <div className="day-summary">
    <h4>{date}</h4>
    <p className="sr-only">{labels(target).join(", ")}</p>
    <ul className="day-summary-metrics" aria-hidden="true">
      {labels(displayed.map(Math.round)).map((label, index) => <li key={index}>{label}</li>)}
    </ul>
  </div>;
}

function HistoryColumn({ kind, title, label, durations, empty }: {
  kind: "focus" | "shortBreak" | "longBreak" | "unclassified";
  title: string;
  label: string;
  durations: readonly number[];
  empty?: string;
}) {
  return <section className="day-history-column" data-history-kind={kind} aria-labelledby={`day-history-${kind}`}>
    <h5 id={`day-history-${kind}`}>{title}</h5>
    {durations.length ? <ol className="day-records" role="list">
      {durations.map((minutes, index) => <li key={index}>
        <span className="day-record-dot" aria-hidden="true" />
        <span className="day-record-label">{label}</span>
        <span className="day-record-divider" aria-hidden="true" />
        <strong>{minutes} min</strong>
      </li>)}
    </ol> : <p className="day-empty">{empty}</p>}
  </section>;
}

export function ActivityHistory({ active, activity, days, today, preferredYear, yearChoices, dateFormat, hourFormat, weekStart,
  cycleBreaks, maxBreakMinutes, copy }: {
  active: boolean;
  activity: StudyActivity;
  days: Record<string, ActivityDay>;
  today: string;
  preferredYear: number | null;
  yearChoices: readonly number[];
  dateFormat: DateFormat;
  hourFormat: HourFormat;
  weekStart: WeekStart;
  cycleBreaks: readonly RecordedBreak[];
  maxBreakMinutes: number;
  copy: Messages;
}) {
  const currentYear = Number(today.split("-")[0]);
  const openingYear = isActivityYear(preferredYear) ? preferredYear : Math.max(FIRST_ACTIVITY_YEAR, currentYear);
  const openingDay = openingYear === currentYear ? today : `${openingYear}-01-01`;
  const [year, setYear] = useState(openingYear);
  const [selected, setSelected] = useState(openingDay);
  const previousToday = useRef(today);
  const previousPreference = useRef(preferredYear);
  const months = useMemo(() => calendarMonths(year, weekStart), [year, weekStart]);
  const weekdays = orderedWeekdays(copy.activityWeekdays, weekStart);
  const streak = useMemo(() => currentStudyStreak(days, today), [days, today]);
  const longestStreak = useMemo(() => longestStudyStreak(days, today), [days, today]);
  const streakEarnedToday = (days[today]?.sessions ?? 0) > 0;
  const years = useMemo(() => Array.from(new Set([
    ...(isActivityYear(currentYear + 1) ? [currentYear + 1] : []),
    year,
    ...yearChoices,
  ])).sort((a, b) => b - a), [yearChoices, currentYear, year]);
  const yearIndex = years.indexOf(year);
  const previousYear = years[yearIndex + 1];
  const nextYear = years[yearIndex - 1];
  const futureYear = year > currentYear;
  const { sessions, studiedDays } = useMemo(() => {
    let sessions = 0, studiedDays = 0;
    for (const [key, day] of Object.entries(days)) {
      if (!key.startsWith(`${year}-`) || key > today) continue;
      studiedDays++;
      sessions += day.sessions;
    }
    return { sessions, studiedDays };
  }, [days, year, today]);
  const selectedDate = new Date(`${selected}T12:00:00`);
  const day = days[selected] ?? { sessions: 0, minutes: 0 };
  const recordsByDay = useMemo(() => groupByDay(Object.values(activity.entries), entry => entry.completedAt), [activity]);
  const breaksByDay = useMemo(() => groupByDay(cycleBreaks, entry => entry.endAt), [cycleBreaks]);
  const focusDurations = useMemo(() => (recordsByDay.get(selected) ?? []).slice()
    .sort((a, b) => a.completedAt - b.completedAt).map(({ minutes }) => minutes), [recordsByDay, selected]);
  const breaks = useMemo(() => {
    const groups: Record<"shortBreak" | "longBreak" | "unclassified", number[]> = { shortBreak: [], longBreak: [], unclassified: [] };
    const selectedBreaks = (breaksByDay.get(selected) ?? []).slice()
      .sort((a, b) => a.endAt - b.endAt);
    for (const { startAt, endAt, mode } of selectedBreaks) {
      groups[mode ?? "unclassified"].push(Math.round((endAt - startAt) / 60_000));
    }
    return groups;
  }, [breaksByDay, selected]);
  const { fullDateFormat, monthFormat } = useMemo(() => ({
    fullDateFormat: new Intl.DateTimeFormat(copy.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    monthFormat: new Intl.DateTimeFormat(copy.locale, { month: "short" }),
  }), [copy.locale]);
  const heatmap = useMemo(() => months.map(({ first, startRow, dates }) => ({
    month: first.getMonth(), label: monthFormat.format(first), startRow,
    cells: dates.map((date) => {
      const key = localDayKey(date);
      if (key > today) return { key };
      const { minutes, sessions } = days[key] ?? { sessions: 0, minutes: 0 };
      return { key, sessions, level: activityLevel(minutes), label: copy.activityDay(fullDateFormat.format(date), sessions, minutes) };
    }),
  })), [months, monthFormat, today, days, copy, fullDateFormat]);

  useLayoutEffect(() => {
    if (!active || location.hash !== `#${STREAK_CARD_ID}`) return;
    const card = document.getElementById(STREAK_CARD_ID);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "start" });
  }, [active]);

  useEffect(() => {
    // Apply a saved default on change. Otherwise, follow midnight only when viewing today.
    if (previousPreference.current !== preferredYear) {
      setYear(openingYear);
      setSelected(openingDay);
    } else if (previousToday.current !== today && selected === previousToday.current) {
      setSelected(today);
      setYear(currentYear);
    }
    previousPreference.current = preferredYear;
    previousToday.current = today;
  }, [today, currentYear, selected, preferredYear, openingYear, openingDay]);

  const chooseYear = (next: number) => {
    setYear(next);
    setSelected(next === currentYear ? today : `${next}-01-01`);
  };
  const showThisYear = useCallback(() => {
    setYear(currentYear);
    setSelected(today);
  }, [currentYear, today]);

  return <>
    <section id="study-activity" className="activity-panel" aria-labelledby="activity-heading">
      <header className="activity-heading">
        <h2 id="activity-heading">{copy.activityTitle}</h2>
        <Button type="button" label={copy.yearNavigation.current} variant="secondary"
          className="secondary-icon-button calendar-reset-button activity-this-year"
          isDisabled={!isActivityYear(currentYear)} onClick={showThisYear} />
        <CalendarNavigation dateParts={[{ type: "year", value: String(year) }]} periodKey={String(year)} copy={copy.yearNavigation}
          onPrevious={previousYear === undefined ? undefined : () => chooseYear(previousYear)}
          onNext={nextYear === undefined ? undefined : () => chooseYear(nextYear)} />
      </header>
      <div className="activity-overview"><strong>{copy.activitySummary(sessions)}</strong><span>{year}</span></div>
      {!futureYear && <p className="sr-only" id="activity-navigation">{copy.activityNavigation}</p>}
      <div className="calendar-layout" data-testid="activity-calendar" role="group" aria-label={copy.activityTitle}
        aria-describedby={futureYear ? undefined : "activity-navigation"}
        onClick={(event) => {
          const key = calendarDay(event.target);
          if (key) setSelected(key);
        }}
        onKeyDown={(event) => {
          const shift = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
          const key = calendarDay(event.target);
          if (shift === undefined || !key) return;
          event.preventDefault();
          const next = new Date(`${key}T12:00:00`);
          next.setDate(next.getDate() + shift);
          const nextKey = localDayKey(next);
          if (next.getFullYear() !== year || nextKey > today) return;
          setSelected(nextKey);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-day="${nextKey}"]`)?.focus();
        }}>
        <div className="calendar-months">
          {heatmap.map(({ month, label: monthLabel, startRow, cells }) => <Fragment key={month}>
            <div className="weekday-labels" aria-hidden="true">
              {weekdays.map((label, index) => <span key={index}>{label}</span>)}
            </div>
            <CalendarMonth label={monthLabel} startRow={startRow} cells={cells} today={today}
              selected={month === selectedDate.getMonth() ? selected : null} />
          </Fragment>)}
        </div>
      </div>
      <div className="calendar-footer">
        <p>{sessions === 0 ? copy.historyEmpty : copy.studyDays(studiedDays)}</p>
        <details className="activity-legend range-legend">
          <summary className="range-legend-trigger" aria-label={copy.activityLegend}>
            <span className="button-label">{copy.activityLess}</span>
            {ACTIVITY_MINUTE_LEVELS.map((minimum, level) =>
              <i key={minimum} className="activity-cell" data-level={level} aria-hidden="true" />)}
            <span className="button-label">{copy.activityMore}</span>
          </summary>
          <div className="range-legend-panel">
            <p>{copy.activityLegend}</p>
            <ul role="list">
              {ACTIVITY_MINUTE_LEVELS.map((minimum, level) => {
                const next = ACTIVITY_MINUTE_LEVELS[level + 1];
                const range = next === undefined ? `${minimum}+` : next === minimum + 1 ? minimum : `${minimum}–${next - 1}`;
                return <li key={minimum}><i className="activity-cell" data-level={level} aria-hidden="true" />{range} min</li>;
              })}
            </ul>
          </div>
        </details>
      </div>
      {!futureYear && <section aria-labelledby="activity-history-title">
        <h3 id="activity-history-title" className="activity-history-title">{copy.historyTitle}</h3>
        <div className="activity-day-details" data-testid="activity-day-details" aria-live="polite" aria-atomic="true">
          <DaySummary date={fullDateFormat.format(selectedDate)} minutes={day.minutes} sessions={day.sessions}
            shortBreaks={breaks.shortBreak.length} longBreaks={breaks.longBreak.length} active={active} copy={copy} />
          <div className="day-history-columns">
            <HistoryColumn kind="focus" title={copy.historyColumns.focus} label={copy.activityFocusSession}
              durations={focusDurations} empty={copy.dayEmpty} />
            <HistoryColumn kind="shortBreak" title={copy.historyColumns.shortBreak} label={copy.modeLabels.shortBreak}
              durations={breaks.shortBreak} empty={copy.historyColumns.emptyBreaks} />
            <HistoryColumn kind="longBreak" title={copy.historyColumns.longBreak} label={copy.modeLabels.longBreak}
              durations={breaks.longBreak} empty={copy.historyColumns.emptyBreaks} />
            {breaks.unclassified.length > 0 && <HistoryColumn kind="unclassified" title={copy.historyColumns.unclassified}
              label={copy.historyColumns.break} durations={breaks.unclassified} />}
          </div>
        </div>
      </section>}
      <p className="activity-card-note"><Icon name="info" width="14" height="14" />{copy.historyStorage}</p>
    </section>
    <div className="activity-summary-cards">
      <StudyStats active={active} days={days} today={today} year={year} dateFormat={dateFormat} longestStreak={longestStreak} copy={copy} />
      <StreakCard active={active} streak={streak} longestStreak={longestStreak?.days ?? 0} earnedToday={streakEarnedToday} copy={copy.streak} />
    </div>
    <TimeTracking active={active} year={year} days={days} activity={activity} today={today} hourFormat={hourFormat}
      cycleBreaks={cycleBreaks} maxBreakMinutes={maxBreakMinutes} onShowThisYear={showThisYear} copy={copy} />
  </>;
}
