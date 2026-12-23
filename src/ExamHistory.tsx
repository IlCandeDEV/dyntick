import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "./Icons.tsx";
import { examTimeline } from "./examTimeline.ts";
import type { Messages } from "./i18n.ts";
import { REDUCED_MOTION_QUERY } from "./motion.ts";
import { formatExamDate, type DateFormat, type Exam } from "./planning.ts";

const columnWidth = 152;
const laneHeight = 114;
const markerSize = 26;
const markerLeft = 12 + markerSize / 2;
const markerTop = 7 + markerSize / 2;
const markerGap = markerSize / 2 + 2;
const junctionClearance = 16;
const bend = (columnWidth - junctionClearance) / 2 - markerGap;
const scrollResponseMs = 64;
const xAt = (column: number) => column * columnWidth + markerLeft;
const yAt = (lane: number) => lane * laneHeight + markerTop;

function laneCurve(fromX: number, fromY: number, toX: number, toY: number) {
  const radius = (toX - fromX) / 2;
  const middleX = fromX + radius;
  const downward = toY > fromY;
  const verticalOffset = downward ? radius : -radius;
  const firstSweep = downward ? 1 : 0;
  const arc = `A ${radius} ${radius} 0 0`;
  return `${arc} ${firstSweep} ${middleX} ${fromY + verticalOffset} V ${toY - verticalOffset} ${arc} ${1 - firstSweep} ${toX} ${toY}`;
}

export function ExamHistory({ exams, active, today, dateFormat, messages }: {
  exams: readonly Exam[]; active: boolean; today: string; dateFormat: DateFormat; messages: Messages;
}) {
  const { points, branches, laneCount } = useMemo(() => examTimeline(exams), [exams]);
  const copy = messages.examAttempts;
  const viewport = useRef<HTMLDivElement>(null);
  const graph = useRef<HTMLOListElement>(null);
  const positioned = useRef(false);
  const scrollAnimation = useRef<{ frame: number; target: number; direction: number } | null>(null);
  const [edges, setEdges] = useState({ earlier: false, later: false });
  const width = points.length * columnWidth;
  const height = laneCount * laneHeight;
  const mainLine = useMemo(() => {
    const stops = points.flatMap(({ phase, column, lane }) => {
      if (phase === "retake-passed") return [{ x: xAt(column) + markerGap + bend, pending: false }];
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

  const stopScroll = useCallback(() => {
    if (scrollAnimation.current) cancelAnimationFrame(scrollAnimation.current.frame);
    scrollAnimation.current = null;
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
    const observer = new ResizeObserver(() => {
      stopScroll();
      readEdges();
    });
    observer.observe(element);
    observer.observe(content);
    return () => {
      observer.disconnect();
      stopScroll();
    };
  }, [active, initialColumn, readEdges, stopScroll, width]);

  const scroll = (direction: -1 | 1) => {
    const element = viewport.current;
    if (!element) return;
    const animation = scrollAnimation.current;
    const start = animation?.direction === direction ? animation.target : element.scrollLeft;
    const limit = element.scrollWidth - element.clientWidth;
    const target = Math.max(0, Math.min(limit, start + direction * element.clientWidth * .8));
    if (matchMedia(REDUCED_MOTION_QUERY).matches) {
      stopScroll();
      element.scrollLeft = target;
      return;
    }
    if (animation) {
      animation.target = target;
      animation.direction = direction;
      return;
    }

    let position = element.scrollLeft;
    let lastFrame = performance.now();
    const advance = (time: number) => {
      const current = scrollAnimation.current;
      if (!current) return;
      const distance = current.target - position;
      if (Math.abs(distance) <= 1) {
        element.scrollLeft = current.target;
        scrollAnimation.current = null;
        return;
      }
      const elapsed = Math.max(0, time - lastFrame);
      position += distance * (1 - Math.exp(-elapsed / scrollResponseMs));
      element.scrollLeft = position;
      lastFrame = time;
      current.frame = requestAnimationFrame(advance);
    };
    scrollAnimation.current = { frame: requestAnimationFrame(advance), target, direction };
  };

  return <section className="exam-history-card" aria-labelledby="exam-history-title">
    <header className="exam-history-header">
      <h2 id="exam-history-title">{copy.title}</h2>
      {points.length > 0 && (edges.earlier || edges.later) && <div className="exam-history-controls">
        <Button type="button" label={copy.earlier} variant="secondary" isIconOnly isDisabled={!edges.earlier}
          className="secondary-icon-button exam-history-prev" icon={<Icon name="chevron" />} onClick={() => scroll(-1)} />
        <Button type="button" label={copy.later} variant="secondary" isIconOnly isDisabled={!edges.later}
          className="secondary-icon-button" icon={<Icon name="chevron" />} onClick={() => scroll(1)} />
      </div>}
    </header>
    {!points.length ? <div className="exam-history-viewport" data-empty>
      <p className="chart-empty"><span>{copy.empty}</span></p>
    </div> : <>
      <div className="exam-history-viewport" ref={viewport} onScroll={readEdges} onWheel={stopScroll} onPointerDown={stopScroll} tabIndex={0} role="group"
        aria-labelledby="exam-history-title" aria-describedby="exam-history-description"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          scroll(event.key === "ArrowLeft" ? -1 : 1);
        }}>
        <div className="exam-history-canvas" style={{
          "--history-marker-left": `${markerLeft}px`,
          "--history-marker-top": `${markerTop}px`,
          "--history-marker-size": `${markerSize}px`,
          width,
        } as CSSProperties}>
          <svg width={width} height={height} className="exam-history-paths" aria-hidden="true">
            {branches.map(({ examId, lane, fork, latestFailure, end, merged }) => {
              const first = xAt(fork);
              const last = xAt(end);
              const failed = xAt(latestFailure);
              const y = yAt(lane);
              const forkEnd = first - markerGap;
              const forkStart = forkEnd - bend;
              const returnStart = last + markerGap;
              const junction = returnStart + bend;
              const forkPath = fork === 0 ? `M ${first} ${y}`
                : `M ${forkStart} ${markerTop} ${laneCurve(forkStart, markerTop, forkEnd, y)}`;
              return <g key={fork} data-exam-id={examId} data-merged={merged || undefined}>
                <path className="exam-history-branch-line" d={`${forkPath} H ${merged ? last : failed}`} />
                {merged ? <path className="exam-history-merge-line"
                  d={`M ${last} ${y} H ${returnStart} ${laneCurve(returnStart, y, junction, markerTop)}`} />
                  : <path className="exam-history-branch-line exam-history-next-line" d={`M ${failed} ${y} H ${last}`} />}
              </g>;
            })}
            {/* Draw the main line above the branch joins. */}
            {mainLine.map(({ start, end, pending }) => <path key={start} className="exam-history-main-line"
              data-pending={pending || undefined} d={`M ${start} ${markerTop} H ${end}`} />)}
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
                <span className="exam-history-marker">
                  <Icon name={pending ? "slash" : failed ? "close" : "check"} width="18" height="18" />
                </span>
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
          <span className="exam-history-legend-line" aria-hidden="true" />{copy.timelinePending}
        </li>}
      </ul>
      <p className="study-card-note" id="exam-history-description">
        <Icon name="info" width="16" height="16" />
        <span>{copy.timelineNote}</span>
      </p>
    </>}
  </section>;
}
