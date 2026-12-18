import { type Mode, type Preferences, type TimerState } from "./timer.ts";

export interface CyclePhase {
  id: string;
  mode: Mode;
  session: number;
  minutes: number;
  current: boolean;
  done: boolean;
}

/** Project the configured cycle without changing the timer or claiming skipped work. */
export function cyclePhases(preferences: Preferences, timer: TimerState): CyclePhase[] {
  const total = preferences.longBreakInterval;
  let current = -1;
  if (timer.mode === "focus") {
    const slot = Math.max(0, Math.min(total - 1, timer.completedFocuses - (timer.status === "completed" ? 1 : 0)));
    current = slot * 2;
  } else if (timer.mode === "shortBreak" && timer.completedFocuses > 0 && timer.completedFocuses < total) {
    current = (timer.completedFocuses - 1) * 2 + 1;
  } else if (timer.mode === "longBreak" && timer.completedFocuses >= total) {
    current = total * 2 - 1;
  }
  const phases: CyclePhase[] = [];
  for (let index = 0; index < total; index++) {
    for (const mode of ["focus", index === total - 1 ? "longBreak" : "shortBreak"] as const) {
      const active = phases.length === current;
      phases.push({
        id: `${mode}-${index + 1}`, mode, session: index + 1,
        minutes: active ? Math.round(timer.durationMs / 60_000) : mode === "focus"
          ? preferences.focusMinutes : mode === "shortBreak" ? preferences.shortBreakMinutes : preferences.longBreakMinutes,
        current: active,
        done: mode === "focus" ? index < timer.completedFocuses :
          (active && timer.status === "completed") ||
          (timer.completedBreaks?.some((entry) => entry.mode === mode && entry.afterFocus === index + 1) ?? false),
      });
    }
  }
  return phases;
}

const CYCLE_FACE = { width: 45, height: 45, radius: 12 } as const;
const ARROW_VERTICES = [[-3.5, -3.5], [0, 0], [-3.5, 3.5]] as const;
export const CYCLE_ARROW_PATH = `M ${ARROW_VERTICES.map((point) => point.join(" ")).join(" ")}`;
export const CYCLE_ARROW_STROKE = 2;

type TrackPoint = { x: number; y: number; rotation: number; progress: number };
/** Fit a shared ellipse through the phase buttons without overlapping their targets. */
export function cycleLayout(availableWidth: number, sessions: number) {
  const width = Math.max(1, Math.floor(availableWidth));
  const inset = 28;
  const count = sessions * 2;
  const rx = (width - inset * 2) / 2;
  for (let height = 244; height <= 800; height += 4) {
    const ry = (height - inset * 2) / 2;
    let length = 0;
    const samples = Array.from({ length: 361 }, (_, index) => {
      const angle = -Math.PI * .75 + index * Math.PI * 2 / 360;
      return { x: width / 2 + rx * Math.cos(angle), y: height / 2 + ry * Math.sin(angle), angle, length: 0 };
    });
    for (let index = 1; index < samples.length; index++) {
      length += Math.hypot(samples[index].x - samples[index - 1].x, samples[index].y - samples[index - 1].y);
      samples[index].length = length;
    }
    const pointAt = (fraction: number) => {
      const progress = (fraction % 1 + 1) % 1;
      const distance = progress * length;
      let first = 1, last = samples.length - 1;
      while (first < last) {
        const middle = Math.floor((first + last) / 2);
        if (samples[middle].length < distance) first = middle + 1;
        else last = middle;
      }
      const before = samples[first - 1], after = samples[first];
      const mix = (distance - before.length) / (after.length - before.length);
      const angle = before.angle + (after.angle - before.angle) * mix;
      return {
        x: width / 2 + rx * Math.cos(angle),
        y: height / 2 + ry * Math.sin(angle),
        rotation: Math.atan2(ry * Math.cos(angle), -rx * Math.sin(angle)) * 180 / Math.PI,
        progress,
      };
    };
    const captionWidth = Math.max(0, Math.min(110, width - 112));
    const caption = { left: width / 2 - captionWidth / 2, right: width / 2 + captionWidth / 2, top: height / 2 - 50, bottom: height / 2 + 50 };
    const apart = (a: typeof caption, b: typeof caption) => a.right + 3 <= b.left || b.right + 3 <= a.left || a.bottom + 3 <= b.top || b.bottom + 3 <= a.top;
    // Prefer a top-centered first session. Use the existing offsets when a
    // narrower ellipse needs more room for the hit targets or center caption.
    const top = samples[45].length / length;
    const shifts = sessions === 4 && height < 380 ? 0 : 24;
    for (let shift = -1; shift < shifts; shift++) {
      const offset = shift === -1 ? top : shift / (count * 24);
      const points = Array.from({ length: count }, (_, index) => ({
        ...pointAt(index / count + offset),
        face: CYCLE_FACE,
      }));
      const targets = points.map((point) => ({
        left: point.x - CYCLE_FACE.width / 2, right: point.x + CYCLE_FACE.width / 2,
        top: point.y - CYCLE_FACE.height / 2, bottom: point.y + CYCLE_FACE.height / 2,
      }));
      if (targets.every((target, index) => apart(target, caption) && targets.slice(index + 1).every(other => apart(target, other)))) {
        // A shared period and equal arc-length offsets keep the arrows evenly spaced.
        const arrowCount = points.length * 2;
        const arrows: TrackPoint[] = Array.from({ length: arrowCount }, (_, index) =>
          pointAt((index + .5) / arrowCount));
        const start = samples[0];
        const opposite = samples[180];
        const trackPath = `M ${start.x} ${start.y} A ${rx} ${ry} 0 0 1 ${opposite.x} ${opposite.y} A ${rx} ${ry} 0 0 1 ${start.x} ${start.y} Z`;
        return { width, height, rx, ry, points, arrows, trackPath, length };
      }
    }
  }
  throw new RangeError("The cycle card is too narrow for accessible targets");
}
