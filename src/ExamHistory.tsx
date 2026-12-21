import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "./Icons.tsx";
import { examTimeline } from "./examTimeline.ts";
import type { Messages } from "./i18n.ts";
import { REDUCED_MOTION_QUERY } from "./motion.ts";
import { formatExamDate, type DateFormat, type Exam } from "./planning.ts";

const columnWidth = 152;
const laneHeight = 108;
const markerLeft = 22;
const markerTop = 17;
const bend = 36;
const mergeGap = 14;
const xAt = (column: number) => column * columnWidth + markerLeft;
const yAt = (lane: number) => lane * laneHeight + markerTop;

export function ExamHistory({ exams, active, today, dateFormat, messages }: {
  exams: readonly Exam[]; active: boolean; today: string; dateFormat: DateFormat; messages: Messages;
}) {
  const { points, branches, laneCount } = useMemo(() => examTimeline(exams), [exams]);
  const copy = messages.examAttempts;
  const viewport = useRef<HTMLDivElement>(null);
  const graph = useRef<HTMLOListElement>(null);
  const positioned = useRef(false);
  const [edges, setEdges] = useState({ earlier: false, later: false });
  const width = points.length * columnWidth;
  const height = laneCount * laneHeight;
  const mainLine = useMemo(() => {
    const stops = points.flatMap(({ phase, column, lane }) => {
      if (phase === "retake-passed") return [{ x: xAt(column) + mergeGap + bend, pending: false }];
      return lane === 0 ? [{ x: xAt(column), pending: phase === "pending" }] : [];
    });
    stops.push({ x: width - 6, pending: stops.at(-1)?.pending ?? false });
    const segments: { start: number; end: number; pending: boolean }[] = [];
    let start = xAt(0);
    for (const { x, pending } of stops) {
      if (x <= start) continue;
      const previous = segments.at(-1);
      if (previous?.pending === pending) previous.end = x;
      else segments.push({ start, end: x, pending });
      start = x;
    }
    return segments;
  }, [points, width]);
  const upcoming = points.findIndex(({ date }) => date !== null && date >= today);
  const undated = points.findIndex(({ date }) => date === null);
  const initialColumn = upcoming >= 0 ? upcoming : (undated >= 0 ? undated : points.length) - 1;

  const readEdges = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const earlier = element.scrollLeft > 1;
    const later = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setEdges((previous) => previous.earlier === earlier && previous.later === later ? previous : { earlier, later });
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    const content = graph.current;
    if (!element || !content) {
      positioned.current = false;
      return;
    }
    if (!active) return;
    if (!positioned.current) {
      element.scrollLeft = initialColumn < 0 ? 0 : Math.max(0, xAt(initialColumn) - element.clientWidth * .6);
      positioned.current = true;
    }
    readEdges();
    const observer = new ResizeObserver(readEdges);
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, [active, initialColumn, readEdges, width]);

  const scroll = (direction: number) => {
    const element = viewport.current;
    if (!element) return;
    element.scrollBy({ left: direction * element.clientWidth * .8, behavior: matchMedia(REDUCED_MOTION_QUERY).matches ? "auto" : "smooth" });
  };

  return <section className="exam-history-card" aria-labelledby="exam-history-title">
    <header className="exam-history-header">
      <h2 id="exam-history-title">{copy.title}</h2>
      {(edges.earlier || edges.later) && <div className="exam-history-controls">
        <Button type="button" label={copy.earlier} variant="secondary" isIconOnly isDisabled={!edges.earlier}
          className="secondary-icon-button exam-history-prev" icon={<Icon name="chevron" />} onClick={() => scroll(-1)} />
        <Button type="button" label={copy.later} variant="secondary" isIconOnly isDisabled={!edges.later}
          className="secondary-icon-button" icon={<Icon name="chevron" />} onClick={() => scroll(1)} />
      </div>}
    </header>
    {!points.length ? <p className="dashboard-empty">{copy.empty}</p> : <>
      <div className="exam-history-viewport" ref={viewport} onScroll={readEdges} tabIndex={0} role="group"
        aria-labelledby="exam-history-title" aria-describedby="exam-history-description"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          scroll(event.key === "ArrowLeft" ? -1 : 1);
        }}>
        <div className="exam-history-canvas" style={{
          "--history-marker-left": `${markerLeft}px`, "--history-marker-top": `${markerTop}px`, width,
        } as CSSProperties}>
          <svg width={width} height={height} className="exam-history-paths" aria-hidden="true">
            {mainLine.map(({ start, end, pending }) => <path key={start} className="exam-history-main-line"
              data-pending={pending || undefined} d={`M ${start} ${markerTop} H ${end}`} />)}
            {branches.map(({ examId, lane, fork, latestFailure, end, merged }) => {
              const first = xAt(fork);
              const last = xAt(end);
              const y = yAt(lane);
              const start = first - bend;
              const returnStart = last + mergeGap;
              const junction = returnStart + bend;
              const forkPath = fork === 0 ? `M ${first} ${y}`
                : `M ${start} ${markerTop} C ${first} ${markerTop} ${start} ${y} ${first} ${y}`;
              const fullPath = merged
                ? `${forkPath} H ${returnStart} C ${junction} ${y} ${returnStart} ${markerTop} ${junction} ${markerTop}`
                : `${forkPath} H ${xAt(latestFailure)}`;
              return <g key={fork} data-exam-id={examId} data-merged={merged || undefined}>
                <path className="exam-history-branch-line" d={fullPath} />
                {merged ? <circle className="exam-history-merge-marker" cx={junction} cy={markerTop} r="4" />
                  : <path className="exam-history-branch-line exam-history-next-line" d={`M ${xAt(latestFailure)} ${y} H ${last}`} />}
              </g>;
            })}
          </svg>
          <ol className="exam-history-points" ref={graph} role="list" style={{
            gridTemplateColumns: `repeat(${points.length}, ${columnWidth}px)`,
            gridTemplateRows: `repeat(${laneCount}, ${laneHeight}px)`,
          }}>
            {points.map(({ exam, key, date, grade, outcome, column, lane, phase }) => {
              const pending = phase === "pending";
              const failed = outcome === "notPassed";
              const label = phase === "retake-passed" ? copy.retakePassed
                : pending ? (lane > 0 ? copy.nextSitting : (date ? copy.scheduled : messages.planning.unscheduled))
                  : (failed ? copy.notPassed : copy.passed);
              return <li key={key} className="exam-history-point" data-exam-id={exam.id} data-phase={phase}
                data-retry={lane > 0 || undefined} style={{ gridColumn: column + 1, gridRow: lane + 1 }}>
                <span className="exam-history-marker"><Icon name={pending ? "timer" : failed ? "close" : "check"} width="13" height="13" /></span>
                <strong className="exam-history-exam-name" title={exam.name}>{exam.name}</strong>
                <span className="exam-history-outcome">{label}{grade && <> · {grade}</>}</span>
                {date && <time dateTime={date}>{formatExamDate(date, dateFormat)}</time>}
                {pending && !date && lane > 0 && <span className="exam-history-date">{messages.planning.unscheduled}</span>}
              </li>;
            })}
          </ol>
        </div>
      </div>
      <ul className="exam-history-legend" role="list">
        <li><span className="exam-history-legend-line" aria-hidden="true" />{copy.mainTimeline}</li>
        {branches.length > 0 && <li data-legend="retake">
          <span className="exam-history-legend-line" aria-hidden="true" />{copy.retakeBranch}
        </li>}
        {points.some(({ phase }) => phase === "pending") && <li data-legend="pending">
          <Icon name="timer" width="14" height="14" />{copy.timelinePending}
        </li>}
      </ul>
      <p className="study-card-note" id="exam-history-description">
        <Icon name="info" width="16" height="16" />
        <span>{copy.timelineNote}</span>
      </p>
    </>}
  </section>;
}
