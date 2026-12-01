import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ACTIVITY_MINUTE_LEVELS, activityLevel, calendarMonths, currentStudyStreak, localDayKey, longestStudyStreak, type ActivityDay, type StudyActivity, type StudyTimeRange } from "./activity.ts";
import type { Messages } from "./i18n.ts";
import { Icon } from "./Icons.tsx";
import type { DateFormat } from "./planning.ts";
import { SelectMenu } from "./SelectMenu.tsx";
import { StreakCard } from "./StreakCard.tsx";
import { StudyStats } from "./StudyStats.tsx";
import { TimeTracking } from "./TimeTracking.tsx";
import { FIRST_ACTIVITY_YEAR, isActivityYear, type HourFormat } from "./timer.ts";

export function weekFocusMinutes(days: Record<string, ActivityDay>, now: Date): number {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  let total = 0;
  for (let index = 0; index < 7; index++) {
    total += days[localDayKey(monday)]?.minutes ?? 0;
    monday.setDate(monday.getDate() + 1);
  }
  return total;
}

export function ActivityHistory({ active, activity, days, today, preferredYear, yearChoices, dateFormat, hourFormat,
  cycleBreaks, maxBreakMinutes, copy }: {
  active: boolean;
  activity: StudyActivity;
  days: Record<string, ActivityDay>;
  today: string;
  preferredYear: number | null;
  yearChoices: readonly number[];
  dateFormat: DateFormat;
  hourFormat: HourFormat;
  cycleBreaks: readonly StudyTimeRange[];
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
  const calendar = useRef<HTMLDivElement>(null);
  const months = useMemo(() => calendarMonths(year), [year]);
  const streak = useMemo(() => currentStudyStreak(days, today), [days, today]);
  const longestStreak = useMemo(() => longestStudyStreak(days, today), [days, today]);
  const streakEarnedToday = (days[today]?.sessions ?? 0) > 0;
  const years = useMemo(() => Array.from(new Set([
    currentYear + 1,
    year,
    ...yearChoices,
  ].filter(isActivityYear))).sort((a, b) => b - a), [yearChoices, currentYear, year]);
  const futureYear = year > currentYear;
  const yearDays = Object.entries(days).filter(([key]) => key.startsWith(`${year}-`) && key <= today);
  const sessions = yearDays.reduce((count, [, day]) => count + day.sessions, 0);
  const selectedDate = new Date(`${selected}T12:00:00`);
  const day = days[selected] ?? { sessions: 0, minutes: 0 };
  const records = Object.values(activity.entries).filter((entry) => localDayKey(new Date(entry.completedAt)) === selected)
    .sort((a, b) => a.completedAt - b.completedAt);
  const { fullDateFormat, monthFormat } = useMemo(() => ({
    fullDateFormat: new Intl.DateTimeFormat(copy.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    monthFormat: new Intl.DateTimeFormat(copy.locale, { month: "short" }),
  }), [copy.locale]);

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

  return <>
    <section id="study-activity" className="activity-panel" aria-labelledby="activity-heading">
      <header className="activity-heading">
        <h2 id="activity-heading">{copy.activityTitle}</h2>
        <SelectMenu label={copy.activityYear} icon="calendar" className="activity-year" value={String(year)}
          options={years.map((year) => ({ value: String(year), label: String(year) }))}
          onChange={(value) => { if (value !== null) chooseYear(Number(value)); }} />
      </header>
      <div className="activity-overview"><strong>{copy.activitySummary(sessions)}</strong><span>{year}</span></div>
      {!futureYear && <p className="sr-only" id="activity-navigation">{copy.activityNavigation}</p>}
      <div ref={calendar} className="calendar-layout" data-testid="activity-calendar" role="group" aria-label={copy.activityTitle}
        aria-describedby={futureYear ? undefined : "activity-navigation"}>
        <div className="calendar-months">
          {months.map(({ first, startRow, dates }) => <Fragment key={first.getMonth()}>
            <div className="weekday-labels" aria-hidden="true">
              {copy.activityWeekdays.map((label, index) => <span key={index}>{label}</span>)}
            </div>
            <div className="calendar-month">
              <span className="calendar-month-label" aria-hidden="true">{monthFormat.format(first)}</span>
              <div className="calendar-month-days">
                {Array.from({ length: startRow }, (_, row) => <span key={row} aria-hidden="true" />)}
                {dates.map((date) => {
                  const key = localDayKey(date);
                  if (key > today) return <span className="activity-cell future" key={key} aria-hidden="true" />;
                  const data = days[key] ?? { sessions: 0, minutes: 0 };
                  const label = copy.activityDay(fullDateFormat.format(date), data.sessions, data.minutes);
                  return <button type="button" key={key} className="activity-cell" data-day={key} data-count={data.sessions}
                    data-level={activityLevel(data.minutes)} data-today={key === today || undefined}
                    aria-label={label} title={label} aria-pressed={key === selected} tabIndex={key === selected ? 0 : -1}
                    onClick={() => setSelected(key)} onKeyDown={(event) => {
                      const shift = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
                      if (shift === undefined) return;
                      event.preventDefault();
                      const next = new Date(date);
                      next.setDate(next.getDate() + shift);
                      const nextKey = localDayKey(next);
                      if (next.getFullYear() !== year || nextKey > today) return;
                      setSelected(nextKey);
                      calendar.current?.querySelector<HTMLButtonElement>(`[data-day="${nextKey}"]`)?.focus({ preventScroll: false });
                    }} />;
                })}
              </div>
            </div>
          </Fragment>)}
        </div>
      </div>
      <div className="calendar-footer">
        <p>{sessions === 0 ? copy.historyEmpty : copy.studyDays(yearDays.length)}</p>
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
          <div className="day-summary">
            <h4>{fullDateFormat.format(selectedDate)}</h4>
            <p>{copy.sessionsCount(day.sessions)}<span>·</span>{day.minutes} min</p>
          </div>
          {records.length === 0 ? <p className="day-empty">{copy.dayEmpty}</p> : <ol key={selected} className="day-records" role="list">
            {records.map((entry) => <li key={entry.id}>
              <span className="day-record-dot" aria-hidden="true" />
              <span className="day-record-label">{copy.activityFocusSession}</span>
              <span className="day-record-divider" aria-hidden="true" />
              <strong>{entry.minutes} min</strong>
            </li>)}
          </ol>}
        </div>
      </section>}
      <p className="activity-card-note"><Icon name="info" width="14" height="14" />{copy.historyLocal}</p>
    </section>
    <div className="activity-summary-cards">
      <StudyStats days={days} today={today} year={year} dateFormat={dateFormat} longestStreak={longestStreak} copy={copy} />
      <StreakCard active={active} streak={streak} longestStreak={longestStreak?.days ?? 0} earnedToday={streakEarnedToday} copy={copy.streak} />
    </div>
    <TimeTracking key={year} active={active} year={year} days={days} activity={activity} today={today} hourFormat={hourFormat}
      cycleBreaks={cycleBreaks} maxBreakMinutes={maxBreakMinutes} copy={copy} />
  </>;
}
