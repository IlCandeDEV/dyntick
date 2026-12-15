import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "./Icons.tsx";
import { CYCLE_ARROW_PATH, CYCLE_ARROW_STROKE, cyclePhases, cycleLayout } from "./cycle.ts";
import type { Messages } from "./i18n.ts";
import type { Preferences, TimerState } from "./timer.ts";

const MIN_CYCLE_WIDTH = 180;

export const CycleMap = memo(function CycleMap({ preferences, timer, copy }: { preferences: Preferences; timer: TimerState; copy: Messages }) {
  const viewport = useRef<HTMLDivElement>(null);
  const arrowMask = useId();
  const [availableWidth, setAvailableWidth] = useState(280);
  const [inspection, setInspection] = useState<string | null>(null);
  const phases = cyclePhases(preferences, timer);
  const current = phases.find((phase) => phase.current);
  const selected = phases.find((phase) => phase.id === inspection) ?? current;
  const layout = useMemo(() => cycleLayout(availableWidth, preferences.longBreakInterval), [availableWidth, preferences.longBreakInterval]);
  const completed = Math.min(timer.completedFocuses, preferences.longBreakInterval);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      // Theme changes can briefly collapse the viewport. Keep the last usable layout.
      const width = element.clientWidth;
      if (width >= MIN_CYCLE_WIDTH) setAvailableWidth(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setInspection(null), [current?.id, preferences.longBreakInterval]);

  return (
    <section className="cycle-panel secondary-card" aria-labelledby="cycle-heading">
      <div className="section-heading"><h2 id="cycle-heading">{copy.cycleHeading}</h2><span>{completed}/{preferences.longBreakInterval}</span></div>
      <div className="cycle-map-viewport" ref={viewport} data-testid="cycle-map">
        <div className="cycle-map-canvas" style={{ height: layout.height }}>
          <svg className="cycle-map-track" width="100%" height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true"
            style={{ "--cycle-track-path": `path("${layout.trackPath}")` } as CSSProperties}>
            <path className="cycle-map-outline" d={layout.trackPath} />
            <mask id={arrowMask} maskUnits="userSpaceOnUse" x="0" y="0" width={layout.width} height={layout.height}>
              <rect width={layout.width} height={layout.height} fill="white" />
              {layout.points.map(({ x, y, face }, index) => (
                <rect key={index} x={x - face.width / 2} y={y - face.height / 2}
                  width={face.width} height={face.height} rx={face.radius} fill="black" />
              ))}
            </mask>
            <g mask={`url(#${arrowMask})`}>
              {layout.arrows.map((point, index) => (
                <path key={index} className="cycle-map-arrow" d={CYCLE_ARROW_PATH} strokeWidth={CYCLE_ARROW_STROKE}
                  style={{
                    "--cycle-arrow-center": `${100 * point.progress}%`,
                    "--cycle-arrow-start": `${100 * point.from}%`,
                    "--cycle-arrow-end": `${100 * point.to}%`,
                    "--cycle-arrow-distance": point.distance,
                  } as CSSProperties}
                  transform={`translate(${point.x} ${point.y}) rotate(${point.rotation})`} />
              ))}
            </g>
          </svg>
          <ol className="cycle-map-nodes" aria-label={copy.cycleSessions}>
            {phases.map((phase, index) => {
              const point = layout.points[index];
              const state = phase.current ? timer.status === "completed" ? copy.completed : copy.current : phase.done ? copy.done : copy.cyclePreview;
              const label = `${phase.mode === "focus" ? copy.sessionName(phase.session) : copy.modeLabels[phase.mode]} · ${phase.minutes} min · ${state}`;
              return <li key={phase.id}>
                <button type="button" className="cycle-node" data-mode={phase.mode}
                  data-done={phase.done} data-testid={`cycle-node-${phase.id}`}
                  aria-label={label} aria-current={phase.current ? "step" : undefined}
                  aria-pressed={selected?.id === phase.id} tabIndex={selected?.id === phase.id || (!selected && index === 0) ? 0 : -1}
                  style={{
                    left: point.x, top: point.y,
                    "--cycle-face-width": `${point.face.width}px`,
                    "--cycle-face-height": `${point.face.height}px`,
                    "--cycle-face-radius": `${point.face.radius}px`,
                  } as CSSProperties} onClick={() => setInspection(phase.id)}
                  onKeyDown={(event) => {
                    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
                    const target = event.key === "Home" ? 0 : event.key === "End" ? phases.length - 1
                      : delta === undefined ? null : (index + delta + phases.length) % phases.length;
                    if (target === null) return;
                    event.preventDefault();
                    setInspection(phases[target].id);
                    event.currentTarget.closest("ol")?.querySelectorAll<HTMLButtonElement>("button")[target]?.focus({ preventScroll: true });
                  }}>
                  <span className="cycle-node-face">{phase.done ? <Icon name="check" width="18" height="18" />
                    : phase.mode === "focus" ? <span className="button-label">{phase.session}</span>
                    : <Icon name={phase.mode === "longBreak" ? "cup" : "pause"}
                      width={phase.mode === "longBreak" ? 22 : 18} height={phase.mode === "longBreak" ? 22 : 18} />}</span>
                </button>
              </li>;
            })}
          </ol>
        </div>
        <div className="cycle-map-details" aria-live="polite" aria-atomic="true" data-testid="cycle-detail">
          <div className="cycle-map-detail-content" key={selected?.id ?? timer.mode}>
            <span>{selected ? selected.current ? timer.status === "completed" ? copy.completed : copy.current : copy.cyclePreview : copy.cycleManual}</span>
            <strong>{selected ? selected.mode === "focus" ? copy.sessionName(selected.session) : copy.modeLabels[selected.mode] : copy.modeLabels[timer.mode]}</strong>
            <span className="cycle-detail-duration">{selected?.minutes ?? Math.round(timer.durationMs / 60_000)}<small> min</small></span>
          </div>
        </div>
      </div>
      <p className="study-card-note"><Icon name="info" width="16" height="16" /><span>{copy.cycleRepeats}</span></p>
    </section>
  );
});
