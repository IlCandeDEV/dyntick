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

const CYCLE_FACES = {
  focus: { width: 38, height: 38, radius: 12 },
  shortBreak: { width: 32, height: 32, radius: 16 },
  longBreak: { width: 48, height: 34, radius: 17 },
} as const;
const ARROW_VERTICES = [[-3.5, -3.5], [0, 0], [-3.5, 3.5]] as const;
const HANDOFF_VISIBLE_STROKE = 2;
export const CYCLE_ARROW_PATH = `M ${ARROW_VERTICES.map((point) => point.join(" ")).join(" ")}`;
export const CYCLE_ARROW_STROKE = 2;

type TrackPoint = { x: number; y: number; rotation: number; progress: number };
type CycleButton = TrackPoint & { face: typeof CYCLE_FACES[Mode] };

function arrowIsAtHandoff(arrow: TrackPoint, { x, y, face }: CycleButton): boolean {
  const radians = arrow.rotation * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const edge = face.radius - CYCLE_ARROW_STROKE / 2 + HANDOFF_VISIBLE_STROKE;
  return ARROW_VERTICES.every(([left, top]) => {
    const dx = Math.abs(arrow.x + left * cos - top * sin - x) - (face.width / 2 - face.radius);
    const dy = Math.abs(arrow.y + left * sin + top * cos - y) - (face.height / 2 - face.radius);
    return Math.hypot(Math.max(0, dx), Math.max(0, dy)) <= edge;
  });
}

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
    for (let shift = 0; shift < 24; shift++) {
      const offset = shift / (count * 24);
      const points = Array.from({ length: count }, (_, index) => ({
        ...pointAt(index / count + offset),
        face: CYCLE_FACES[index === count - 1 ? "longBreak" : index % 2 ? "shortBreak" : "focus"],
      }));
      const targets = points.map((point, index) => ({
        left: point.x - (index === count - 1 ? 26 : 22), right: point.x + (index === count - 1 ? 26 : 22),
        top: point.y - 22, bottom: point.y + 22,
      }));
      if (targets.every((target, index) => apart(target, caption) && targets.slice(index + 1).every(other => apart(target, other)))) {
        const handoffEdge = (buttonSide: number, gapSide: number, button: CycleButton) => {
          for (let step = 0; step < 14; step++) {
            const middle = (buttonSide + gapSide) / 2;
            if (arrowIsAtHandoff(pointAt(middle), button)) buttonSide = middle;
            else gapSide = middle;
          }
          return buttonSide;
        };
        const arrows = points.map((button, index) => {
          const fromButton = offset + index / count;
          const toButton = offset + (index + 1) / count;
          const next = points[(index + 1) % count];
          // Swap the outgoing tail for the incoming tip while each is still just visible.
          const from = handoffEdge(fromButton, toButton, button);
          const to = handoffEdge(toButton, fromButton, next);
          return { ...pointAt((from + to) / 2), from, to, distance: (to - from) * length };
        });
        const start = samples[0];
        const opposite = samples[180];
        const trackPath = `M ${start.x} ${start.y} A ${rx} ${ry} 0 0 1 ${opposite.x} ${opposite.y} A ${rx} ${ry} 0 0 1 ${start.x} ${start.y} Z`;
        return { width, height, rx, ry, points, arrows, trackPath };
      }
    }
  }
  throw new RangeError("The cycle card is too narrow for accessible targets");
}
