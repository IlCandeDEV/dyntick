import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { focusAveragePath, monthlyFocus, monthlyFocusTimeline, type ActivityDay, type StudyActivity, type StudyTimeRange } from "./activity.ts";
import type { Messages } from "./i18n.ts";
import { FocusHours } from "./FocusHours.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { HourFormat } from "./timer.ts";

type ChartHover = {
  chart: "daily" | "hours";
  day: number;
  x: number;
  y: number;
  column: HTMLButtonElement;
};

export function TimeTracking({ active, days, activity, today, year, hourFormat, cycleBreaks, maxBreakMinutes, copy }: {
  active: boolean;
  days: Record<string, ActivityDay>;
  activity: StudyActivity;
  today: string;
  year: number;
  hourFormat: HourFormat;
  cycleBreaks: readonly StudyTimeRange[];
  maxBreakMinutes: number;
  copy: Messages;
}) {
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [currentYear, currentMonth] = today.split("-").map(Number);
  const month = selectedMonth ?? (year === currentYear ? currentMonth : 1);
  const { first, monthKey, daysInMonth, minutes, averages, record } = useMemo(() => monthlyFocus(days, today, { year, month }), [days, today, year, month]);
  const timeline = useMemo(() => monthlyFocusTimeline(activity, today, { year, month }, { cycleBreaks, maxBreakMinutes }),
    [activity, today, year, month, cycleBreaks, maxBreakMinutes]);
  const [selection, setSelection] = useState<{ month: string; day: number } | null>(null);
  const [hover, setHover] = useState<ChartHover | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const hoveredDay = active ? hover?.day ?? null : null;
  const selected = selection?.month === monthKey ? Math.min(selection.day, minutes.length) : minutes.length;
  const highlighted = hoveredDay ?? selected;
  const monthOptions = useMemo(() => {
    const format = new Intl.DateTimeFormat(copy.locale, { month: "long" });
    return Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: format.format(new Date(year, index, 1, 12)) }));
  }, [copy.locale, year]);
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(copy.locale, { day: "numeric", month: "short" }), [copy.locale]);
  const numberFormat = useMemo(() => new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 1 }), [copy.locale]);
  const chartCopy = copy.timeTracking;
  const targetStep = Math.max(60, record * 1.08) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= targetStep)!;
  const axisMax = 4 * step;
  const scaleLabels = [4, 3, 2, 1, 0].map((tick) => numberFormat.format(tick * step));
  const scaleWidth = Math.max(hourFormat === "12h" ? 12 : 5, ...scaleLabels.map((label) => label.length));
  const recordLevel = 100 * (1 - record / axisMax);
  const curve = focusAveragePath(averages, axisMax);
  const tickDays = [1, 5, 10, 15, 20, 25, daysInMonth];
  const dateAt = (day: number) => new Date(first.getFullYear(), first.getMonth(), day, 12);
  const hoverDate = hoveredDay === null ? null : dayFormat.format(dateAt(hoveredDay));
  const hoverMinutes = hover?.chart === "daily" ? minutes[hover.day - 1] : undefined;
  const clearHover = useCallback(() => setHover(null), []);

  useEffect(() => {
    if (!active) {
      clearHover();
      return;
    }
    window.addEventListener("scroll", clearHover, { capture: true, passive: true });
    window.addEventListener("resize", clearHover);
    return () => {
      window.removeEventListener("scroll", clearHover, true);
      window.removeEventListener("resize", clearHover);
    };
  }, [active, clearHover]);

  useLayoutEffect(() => {
    const element = tooltip.current;
    if (!hover || !element) return;
    const column = hover.column.getBoundingClientRect();
    const { width, height } = element.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const edge = 8;
    const right = Math.max(hover.x + 12, column.right + 6);
    const left = Math.min(hover.x - 12, column.left - 6) - width;
    element.style.left = `${right + width <= clientWidth - edge ? right : Math.max(edge, left)}px`;
    element.style.top = `${Math.max(edge, Math.min(hover.y - height / 2, clientHeight - height - edge))}px`;
  }, [hover, hoverDate, hoverMinutes]);

  const showHover = (chart: ChartHover["chart"], day: number, event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse") {
      setHover({ chart, day, x: event.clientX, y: event.clientY, column: event.currentTarget });
    }
  };

  return (
    <section className="time-tracking-card" aria-labelledby="time-tracking-title" data-month={monthKey}
      data-hovering-day={hoveredDay !== null}
      style={{ "--tracking-days": daysInMonth, "--tracking-scale-width": `${scaleWidth}ch` } as CSSProperties}>
      <header className="time-tracking-heading">
        <h2 id="time-tracking-title">{chartCopy.title}</h2>
        <SelectMenu label={chartCopy.month} icon="calendar" className="tracking-month-picker" value={String(month)}
          options={monthOptions} onChange={(value) => {
            if (value === null) return;
            clearHover();
            setSelectedMonth(Number(value));
          }} />
      </header>
      {minutes.length > 0 && <p className="sr-only" id="time-tracking-navigation">{chartCopy.navigation}</p>}
      <div className="time-tracking-plot">
        <div className="time-tracking-scale" aria-hidden="true">
          {scaleLabels.map((label) => <span key={label}>{label}</span>)}
        </div>
        <div className="time-tracking-area" role="group" aria-label={chartCopy.daily} aria-describedby={minutes.length > 0 ? "time-tracking-navigation" : undefined}>
          <div className="time-tracking-columns">
            {Array.from({ length: daysInMonth }, (_, index) => {
              const day = index + 1;
              const value = minutes[index];
              if (value === undefined) return <span key={day} className="time-tracking-future" aria-hidden="true" />;
              const label = chartCopy.dayLabel(dayFormat.format(dateAt(day)), numberFormat.format(value));
              return <button type="button" key={day} className="time-tracking-day" data-tracking-day={day} data-minutes={value}
                data-highlighted={day === highlighted}
                tabIndex={day === selected ? 0 : -1} aria-pressed={day === selected} aria-label={label}
                onPointerEnter={(event) => showHover("daily", day, event)}
                onPointerMove={(event) => showHover("daily", day, event)}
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
                {value > 0 && <span className="time-tracking-bar" aria-hidden="true" style={{ height: `${100 * value / axisMax}%` }} />}
              </button>;
            })}
          </div>
          <svg className="time-tracking-lines" viewBox={`0 0 ${daysInMonth} 100`} preserveAspectRatio="none" aria-hidden="true">
            {record > 0 && <line className="time-tracking-record" x1="0" x2={daysInMonth} y1={recordLevel} y2={recordLevel} />}
            {curve && <>
              <path className="time-tracking-average-outline" d={curve} />
              <path className="time-tracking-average" d={curve} />
            </>}
          </svg>
        </div>
        <div className="time-tracking-dates" aria-hidden="true">
          {tickDays.map((day) => <span key={day} style={{ gridColumn: day }}>{day}</span>)}
        </div>
      </div>
      <ul className="time-tracking-legend" role="list">
        <li><i className="time-tracking-key-bars" aria-hidden="true" />{chartCopy.daily}</li>
        <li><i className="time-tracking-key-average" aria-hidden="true" />{chartCopy.average} <strong>{selected > 0 ? `${numberFormat.format(averages[selected - 1])} min` : "—"}</strong></li>
        <li><i className="time-tracking-key-record" aria-hidden="true" />{chartCopy.record} <strong>{numberFormat.format(record)} min</strong></li>
      </ul>
      <FocusHours key={monthKey} timeline={timeline} first={first} daysInMonth={daysInMonth} tickDays={tickDays}
        hoveredDay={hoveredDay} onHoverDay={(day, event) => showHover("hours", day, event)} onHoverEnd={clearHover}
        locale={copy.locale} hourFormat={hourFormat} copy={chartCopy} />
      {hoverDate && createPortal(
        <div ref={tooltip} className="chart-day-tooltip chart-pointer-tooltip" aria-hidden="true">
          <strong>{hoverDate}</strong>
          {hoverMinutes !== undefined && <span>{numberFormat.format(hoverMinutes)} min</span>}
        </div>,
        document.body,
      )}
    </section>
  );
}
