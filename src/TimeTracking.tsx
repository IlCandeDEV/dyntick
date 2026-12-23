import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { focusAveragePath, monthlyFocus, monthlyFocusTimeline, type ActivityDay, type StudyActivity, type StudyTimeRange } from "./activity.ts";
import { interpolateFocusChart, type FocusChartValues } from "./chart.ts";
import { ChartPointerTooltip, type ChartPointer } from "./ChartPointerTooltip.tsx";
import type { Messages } from "./i18n.ts";
import { FocusHours, type FocusBlockDetails } from "./FocusHours.tsx";
import { CalendarNavigation } from "./CalendarNavigation.tsx";
import { isActivityYear, type HourFormat } from "./timer.ts";
import { useAnimatedValue } from "./useAnimatedValue.ts";
import { useTrendStroke } from "./useTrendStroke.ts";

type ChartHover = ChartPointer & {
  month: string;
  chart: "daily" | "hours";
  day: number;
  block?: FocusBlockDetails;
  exitingBlock?: FocusBlockDetails;
};

export const TimeTracking = memo(function TimeTracking({ active, days, activity, today, year, hourFormat, cycleBreaks, maxBreakMinutes, onShowThisYear, copy }: {
  active: boolean;
  days: Record<string, ActivityDay>;
  activity: StudyActivity;
  today: string;
  year: number;
  hourFormat: HourFormat;
  cycleBreaks: readonly StudyTimeRange[];
  maxBreakMinutes: number;
  onShowThisYear: () => void;
  copy: Messages;
}) {
  const [monthChoice, setMonthChoice] = useState<{ year: number; month: number | null }>({ year, month: null });
  if (monthChoice.year !== year) setMonthChoice({ year, month: null });
  const [currentYear, currentMonth] = today.split("-").map(Number);
  const month = (monthChoice.year === year ? monthChoice.month : null) ?? (year === currentYear ? currentMonth : 1);
  const { first, monthKey, daysInMonth, minutes, averages, record } = useMemo(() => monthlyFocus(days, today, { year, month }), [days, today, year, month]);
  const timeline = useMemo(() => monthlyFocusTimeline(activity, today, { year, month }, { cycleBreaks, maxBreakMinutes }),
    [activity, today, year, month, cycleBreaks, maxBreakMinutes]);
  const { plotRef, strokeStyle } = useTrendStroke(daysInMonth, 6);
  const [selection, setSelection] = useState<{ month: string; day: number } | null>(null);
  const [hoverState, setHover] = useState<ChartHover | null>(null);
  const hover = active && hoverState?.month === monthKey ? hoverState : null;
  const hoveredDay = hover?.day ?? null;
  const selected = selection?.month === monthKey ? Math.min(selection.day, minutes.length) : minutes.length;
  const highlighted = hoveredDay ?? selected;
  const { monthFormat, dayFormat } = useMemo(() => ({
    monthFormat: new Intl.DateTimeFormat(copy.locale, { month: "long" }),
    dayFormat: new Intl.DateTimeFormat(copy.locale, { day: "numeric", month: "short" }),
  }), [copy.locale]);
  const { numberFormat, axisFormat } = useMemo(() => ({
    numberFormat: new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 1 }),
    axisFormat: new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 0 }),
  }), [copy.locale]);
  const chartCopy = copy.timeTracking;
  const targetStep = Math.max(60, record * 1.08) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= targetStep)!;
  const targetAxis = 4 * step;
  const target = useMemo<FocusChartValues>(() => ({ minutes, averages, record, axisMax: targetAxis }), [minutes, averages, record, targetAxis]);
  const frame = useAnimatedValue(target, active, interpolateFocusChart);
  const scaleLabels = [4, 3, 2, 1, 0].map((tick) => axisFormat.format(tick * frame.axisMax / 4));
  const scaleWidth = Math.max(hourFormat === "12h" ? 12 : 5, axisFormat.format(Math.max(frame.axisMax, targetAxis)).length);
  const recordLevel = 100 * (1 - frame.record / frame.axisMax);
  const curve = useMemo(() => focusAveragePath(frame.averages.slice(0, daysInMonth), frame.axisMax), [frame, daysInMonth]);
  const tickDays = useMemo(() => [1, 5, 10, 15, 20, 25, daysInMonth], [daysInMonth]);
  const dateAt = (day: number) => new Date(first.getFullYear(), first.getMonth(), day, 12);
  const hoverDate = hoveredDay === null ? null : dayFormat.format(dateAt(hoveredDay));
  const hoverMinutes = hover?.chart === "daily" ? minutes[hover.day - 1] : undefined;
  const hoverBlock = hover?.block;
  const blockDetails = hoverBlock ?? hover?.exitingBlock;
  const clearHover = useCallback(() => setHover(null), []);
  const moveMonth = (offset: -1 | 1) => {
    clearHover();
    setMonthChoice((choice) => {
      const previousMonth = choice.year === year ? choice.month ?? month : month;
      return { year, month: Math.min(12, Math.max(1, previousMonth + offset)) };
    });
  };
  const showThisMonth = () => {
    clearHover();
    if (year !== currentYear) onShowThisYear();
    setMonthChoice({ year: currentYear, month: null });
  };

  useEffect(() => {
    if (hoverState && (!active || hoverState.month !== monthKey)) clearHover();
  }, [active, clearHover, hoverState, monthKey]);

  const showHover = useCallback((chart: ChartHover["chart"], day: number, event: PointerEvent<HTMLButtonElement>, block?: FocusBlockDetails) => {
    if (event.pointerType !== "mouse") return;
    const { clientX: x, clientY: y, currentTarget: anchor } = event;
    setHover((previous) => ({
      month: monthKey, chart, day, block, x, y, anchor,
      exitingBlock: !block && chart === "hours" && previous?.chart === chart &&
        previous.month === monthKey && previous.day === day
        ? previous.block ?? previous.exitingBlock : undefined,
    }));
  }, [monthKey]);
  const showHoursHover = useCallback((day: number, event: PointerEvent<HTMLButtonElement>, block?: FocusBlockDetails) =>
    showHover("hours", day, event, block), [showHover]);

  return (
    <section className="time-tracking-card" aria-labelledby="time-tracking-title" data-month={monthKey}
      data-transitioning={frame !== target || undefined}
      data-hovering-day={hoveredDay !== null}
      style={{
        ...strokeStyle,
        "--tracking-days": daysInMonth,
        "--tracking-scale-width": `${scaleWidth}ch`,
      } as CSSProperties}>
      <header className="time-tracking-heading">
        <h2 id="time-tracking-title">{chartCopy.title}</h2>
        <Button type="button" label={copy.monthNavigation.current} variant="secondary"
          className="secondary-icon-button calendar-reset-button"
          isDisabled={!isActivityYear(currentYear)} onClick={showThisMonth} />
        <CalendarNavigation dateParts={monthFormat.formatToParts(first)} periodKey={monthKey} copy={copy.monthNavigation}
          onPrevious={month > 1 ? () => moveMonth(-1) : undefined}
          onNext={month < 12 ? () => moveMonth(1) : undefined} />
      </header>
      {minutes.length > 0 && <p className="sr-only" id="time-tracking-navigation">{chartCopy.navigation}</p>}
      <div className="time-tracking-plot">
        <div className="time-tracking-scale" aria-hidden="true">
          {scaleLabels.map((label, index) => <span key={index}>{label}</span>)}
        </div>
        <div ref={plotRef} className="time-tracking-area" role="group" aria-label={chartCopy.daily} aria-describedby={minutes.length > 0 ? "time-tracking-navigation" : undefined}>
          <div className="time-tracking-columns">
            {Array.from({ length: daysInMonth }, (_, index) => {
              const day = index + 1;
              const value = minutes[index];
              const height = 100 * (frame.minutes[index] ?? 0) / frame.axisMax;
              const bar = height > 0 && <span className="time-tracking-bar" aria-hidden="true" style={{ height: `${height}%` }} />;
              if (value === undefined) return <span key={day} className="time-tracking-future" aria-hidden="true">{bar}</span>;
              const label = chartCopy.dayLabel(dayFormat.format(dateAt(day)), numberFormat.format(value));
              return <button type="button" key={day} className="time-tracking-day" data-tracking-day={day} data-minutes={value}
                data-highlighted={day === highlighted}
                tabIndex={day === selected ? 0 : -1} aria-pressed={day === selected} aria-label={label}
                onPointerEnter={(event) => showHover("daily", day, event)}
                onPointerMove={hoveredDay === null ? (event) => showHover("daily", day, event) : undefined}
                onPointerLeave={clearHover}
                onClick={() => setSelection({ month: monthKey, day })} onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  clearHover();
                  const next = day + (event.key === "ArrowLeft" ? -1 : 1);
                  if (next < 1 || next > minutes.length) return;
                  setSelection({ month: monthKey, day: next });
                  event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-tracking-day="${next}"]`)?.focus();
                }}>
                {bar}
              </button>;
            })}
          </div>
          <svg className="time-tracking-lines" viewBox={`0 0 ${daysInMonth} 100`} preserveAspectRatio="none" aria-hidden="true">
            {frame.record > 0 && <line className="time-tracking-record" x1="0" x2={daysInMonth} y1={recordLevel} y2={recordLevel} />}
            {curve && <>
              <path className="time-tracking-average-outline" d={curve} />
              <path className="time-tracking-average" d={curve} />
            </>}
          </svg>
        </div>
        <div className="time-tracking-dates" aria-hidden="true">
          {tickDays.map((day) => <span key={day} style={{ gridColumn: day }}>{day}</span>)}
        </div>
        {record === 0 && frame.record === 0 && <p className="chart-empty"><span>{chartCopy.noHours}</span></p>}
      </div>
      {selected > 0 && record > 0 && <p className="time-tracking-selection">
        {chartCopy.dayLabel(dayFormat.format(dateAt(selected)), numberFormat.format(minutes[selected - 1]))}
      </p>}
      <ul className="time-tracking-legend" role="list">
        <li><i className="time-tracking-key-bars" aria-hidden="true" />{chartCopy.daily}</li>
        <li><i className="time-tracking-key-average" aria-hidden="true" />{chartCopy.average} <strong>{selected > 0 ? `${numberFormat.format(averages[selected - 1])} min` : "—"}</strong></li>
        <li><i className="time-tracking-key-record" aria-hidden="true" />{chartCopy.record} <strong>{numberFormat.format(record)} min</strong></li>
      </ul>
      <FocusHours monthKey={monthKey} timeline={timeline} first={first} daysInMonth={daysInMonth} tickDays={tickDays}
        hoveredDay={hoveredDay} onHoverDay={showHoursHover} onHoverEnd={clearHover}
        locale={copy.locale} hourFormat={hourFormat} copy={chartCopy} />
      {hoverDate && hover && (
        <ChartPointerTooltip pointer={hover} onDismiss={clearHover} animateSize={hover.chart === "hours"}>
          {!hoverBlock && <strong>{hoverDate}</strong>}
          {hoverMinutes !== undefined && <span>{numberFormat.format(hoverMinutes)} min</span>}
          {blockDetails && <div className="focus-block-tooltip-panel" data-exiting={!hoverBlock || undefined}>
            <strong><span className="focus-block-tooltip-date">{hoverDate}</span><span className="focus-block-tooltip-range"> · {blockDetails.range}</span></strong>
            <dl className="focus-block-tooltip-details">
              <dt>{chartCopy.blockSessions}</dt><dd>{numberFormat.format(blockDetails.sessions)}</dd>
              <dt>{chartCopy.blockFocus}</dt><dd>{numberFormat.format(blockDetails.focusMinutes)} min</dd>
              <dt>{chartCopy.blockBreaks}</dt><dd>{numberFormat.format(blockDetails.breakMinutes)} min</dd>
            </dl>
          </div>}
        </ChartPointerTooltip>
      )}
    </section>
  );
});
