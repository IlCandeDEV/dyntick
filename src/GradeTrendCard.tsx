import { useCallback, useEffect, useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { GOLDEN_RATIO, interpolateGradeChart, smoothTrendPath, type GradeChartValues } from "./chart.ts";
import { ChartPointerTooltip, type ChartPointer } from "./ChartPointerTooltip.tsx";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import { formatExamDate, formatGradeAverage, GRADE_RANGE_MAXIMUM, LETTER_GRADES, type DateFormat, type GradeSystem, type GradeTrendPoint } from "./planning.ts";
import { useAnimatedValue } from "./useAnimatedValue.ts";
import { useTrendStroke } from "./useTrendStroke.ts";

const letterTicks = LETTER_GRADES.flatMap((grade, index) => grade.length === 1 ? [index] : []).reverse();

function gradeTrendRange(system: GradeSystem, points: readonly GradeTrendPoint[]) {
  if (system === "outOf30") {
    const minimum = points.reduce((lowest, point) => Math.min(lowest, point.value), 18);
    return { floor: minimum >= 18 ? 18 : minimum >= 10 ? 10 : 0, ceiling: GRADE_RANGE_MAXIMUM.outOf30 };
  }
  if (system !== "free") return { floor: 0, ceiling: GRADE_RANGE_MAXIMUM[system] };
  if (!points.length) return { floor: 0, ceiling: 1 };

  let minimum = points[0].value;
  let maximum = minimum;
  for (const { value } of points) {
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  const padding = (maximum - minimum || Math.max(Math.abs(minimum) * 0.1, 1)) * 0.1;
  return { floor: minimum - padding, ceiling: maximum + padding };
}

export function GradeTrendCard({ active, points, system, dateFormat, messages }: {
  active: boolean;
  points: readonly GradeTrendPoint[];
  system: GradeSystem;
  dateFormat: DateFormat;
  messages: Messages;
}) {
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [details, setDetails] = useState<(ChartPointer & { date: string; fading?: boolean }) | null>(null);
  // Use a thirtieth of the plot width as the reference for the stroke.
  const { plotRef, strokeStyle } = useTrendStroke(30, 5);
  const copy = messages.gradeTrend;
  const weightedAverage = messages.dashboard.weightedAverage;
  const { number, percent, numericAxis } = useMemo(() => ({
    number: new Intl.NumberFormat(messages.locale, { maximumFractionDigits: 2 }),
    percent: new Intl.NumberFormat(messages.locale, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 }),
    numericAxis: new Intl.NumberFormat(messages.locale, { notation: "compact", maximumSignificantDigits: 5 }),
  }), [messages.locale]);
  const first = points[0];
  const latest = points.at(-1);
  const previous = points.at(-2);
  const tabStop = points.find(({ date }) => date === focusedDate) ?? latest;
  const detailPoint = active && details ? points.find(({ date }) => date === details.date) : undefined;
  const clearDetails = useCallback(() => setDetails(null), []);
  const fadeDetails = () => setDetails((current) => current && { ...current, fading: true });
  useEffect(() => {
    if (!active) clearDetails();
  }, [active, clearDetails]);
  const showHover = (date: string, event: PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === "mouse") {
      setDetails({ date, x: event.clientX, y: event.clientY, anchor: event.currentTarget });
    }
  };
  const showPointDetails = (date: string, anchor: HTMLSpanElement) => {
    const bounds = anchor.getBoundingClientRect();
    setDetails({ date, x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2, anchor });
  };
  const change = system !== "letter" && system !== "free" && latest && previous && previous.value > 0
    ? (latest.value - previous.value) / previous.value : null;
  const percentage = change === null ? null : percent.format(change);
  const comparison = percentage === null ? null : copy.change(percentage);
  const direction = change === null || percentage === percent.format(0) ? "steady" : change > 0 ? "rising" : "falling";
  const emptyMessage = system === "free" ? copy.emptyNumeric : copy.empty;
  const scaleNote = system === "letter" || system === "free" ? copy.scaleNotes[system] : "";
  const target = useMemo<GradeChartValues>(() => {
    const start = first ? Date.parse(first.date) : 0;
    const duration = latest ? Date.parse(latest.date) - start : 0;
    const gradePoints = points.map(({ date, value }) => {
      const time = Date.parse(date);
      return { time, value, x: duration > 0 ? (time - start) / duration * 100 : 50, opacity: 1 };
    });
    return { ...gradeTrendRange(system, points), lineOpacity: points.length > 1 ? 1 : 0, points: gradePoints };
  }, [points, first, latest, system]);
  const frame = useAnimatedValue(target, active, interpolateGradeChart);
  const { scale, positions, line } = useMemo(() => {
    const span = frame.ceiling - frame.floor;
    const y = (value: number) => (frame.ceiling - value) / span * 100;
    const ticks = system === "letter" ? letterTicks : Array.from({ length: 5 }, (_, index) => frame.ceiling - index * span / 4);
    const formatTick = (value: number) => {
      if (system === "free") return numericAxis.format(value);
      if (system === "letter" || system === "percentage") return formatGradeAverage(system, value, number);
      return number.format(value);
    };
    const scale = ticks.map((value) => ({ y: y(value), label: formatTick(value) }));
    const projected = frame.points.map((point) => ({ ...point, y: y(point.value) }));
    return { scale, positions: new Map(projected.map((point) => [point.time, point])), line: smoothTrendPath(projected) };
  }, [frame, numericAxis, number, system]);

  return <section className="grade-trend-card" aria-labelledby="grade-trend-title" data-transitioning={frame !== target || undefined}>
    <header className="grade-trend-header">
      <h2 id="grade-trend-title">{copy.title}</h2>
      {comparison !== null && <p className="grade-trend-summary" data-direction={direction} data-testid="grade-trend-summary" title={comparison}>
        <Icon name={direction === "steady" ? "minus" : "arrow"} width="14" height="14" />
        <span aria-hidden="true">{percentage}</span>
        <span className="sr-only">{comparison}</span>
      </p>}
    </header>
    <div className="grade-trend-chart" role="group" aria-labelledby="grade-trend-title" aria-describedby="grade-trend-description">
      <div className="grade-trend-scale" aria-hidden="true">
        {scale.map(({ y, label }, index) => <span key={index} style={{ top: `${y}%` }}>{label}</span>)}
      </div>
      <div ref={plotRef} className="grade-trend-plot" style={{ ...strokeStyle, "--grade-trend-ratio": GOLDEN_RATIO } as CSSProperties}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {scale.map(({ y }, index) =>
            <line key={index} x1={0} x2={100} y1={y} y2={y} vectorEffect="non-scaling-stroke" />)}
          {frame.lineOpacity > 0 && <g opacity={frame.lineOpacity}>
            <path className="grade-trend-area" d={`${line} V 100 H ${frame.points[0].x} Z`} />
            <path className="grade-trend-line-outline" d={line} vectorEffect="non-scaling-stroke" />
            <path className="grade-trend-line" d={line} vectorEffect="non-scaling-stroke" />
          </g>}
        </svg>
        {points.map(({ date, value, exams }) => {
          const position = positions.get(Date.parse(date));
          const label = [formatExamDate(date, dateFormat), ...exams.map(({ name, grade }) => `${name} ${grade}`),
            `${weightedAverage} ${formatGradeAverage(system, value, number)}`].join(" · ");
          return (
            <span key={date} role="img" className="grade-trend-point"
              style={{ left: `${position?.x ?? 50}%`, top: `${position?.y ?? 0}%`, opacity: position?.opacity ?? 0 }}
              aria-label={label} aria-keyshortcuts="ArrowLeft ArrowRight"
              data-latest={date === latest?.date || undefined} tabIndex={date === tabStop?.date ? 0 : -1}
              onPointerEnter={(event) => showHover(date, event)}
              onPointerMove={detailPoint?.date !== date || details?.fading ? (event) => showHover(date, event) : undefined}
              onPointerLeave={(event) => { if (event.pointerType === "mouse") fadeDetails(); }}
              onFocus={(event) => {
                if (!event.currentTarget.matches(":focus-visible")) return;
                setFocusedDate(date);
                showPointDetails(date, event.currentTarget);
              }}
              onBlur={fadeDetails}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (event.key === "Escape") fadeDetails();
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const target = event.key === "ArrowLeft" ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
                if (target instanceof HTMLSpanElement) target.focus();
              }} />
          );
        })}
      </div>
      <div className="grade-trend-axis" data-single-date={first === latest} aria-hidden="true">
        {first && <time dateTime={first.date}>{formatExamDate(first.date, dateFormat)}</time>}
        {latest && first !== latest && <time dateTime={latest.date}>{formatExamDate(latest.date, dateFormat)}</time>}
      </div>
      {!latest && <p className="chart-empty"><span>{emptyMessage}</span></p>}
    </div>
    <p id="grade-trend-description" className="study-card-note">
      <Icon name="info" width="16" height="16" />
      <span>{[copy.description, scaleNote, latest && !previous && copy.needComparison].filter(Boolean).join(" ")}</span>
    </p>
    {detailPoint && details && <ChartPointerTooltip key={detailPoint.date} pointer={details} onDismiss={clearDetails}
      className="grade-trend-tooltip" animateSize fading={details.fading}
      summary={<time dateTime={detailPoint.date}>{formatExamDate(detailPoint.date, dateFormat)}</time>}>
      <div className="grade-trend-tooltip-details">
        <ul className="grade-trend-tooltip-exams" role="list">
          {detailPoint.exams.map(({ id, name, grade }) => <li key={id}><span>{name}</span><strong>{grade}</strong></li>)}
        </ul>
        <div className="grade-trend-tooltip-average">
          <span>{weightedAverage}</span><strong>{formatGradeAverage(system, detailPoint.value, number)}</strong>
        </div>
      </div>
    </ChartPointerTooltip>}
  </section>;
}
