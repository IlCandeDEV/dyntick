export const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;

export function interpolate(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

export type FocusChartValues = {
  minutes: readonly number[];
  averages: readonly number[];
  record: number;
  axisMax: number;
};

export function interpolateFocusChart(from: FocusChartValues, to: FocusChartValues, progress: number): FocusChartValues {
  const series = (previous: readonly number[], next: readonly number[]) =>
    Array.from({ length: Math.max(previous.length, next.length) }, (_, index) =>
      interpolate(previous[index] ?? 0, next[index] ?? 0, progress));
  return {
    minutes: series(from.minutes, to.minutes),
    averages: series(from.averages, to.averages),
    record: interpolate(from.record, to.record, progress),
    axisMax: interpolate(from.axisMax, to.axisMax, progress),
  };
}

type GradeChartPoint = { time: number; x: number; value: number; opacity: number };

export type GradeChartValues = {
  floor: number;
  ceiling: number;
  lineOpacity: number;
  points: readonly GradeChartPoint[];
};

function gradeAt(points: readonly GradeChartPoint[], time: number) {
  const index = points.findIndex((point) => point.time >= time);
  if (index <= 0) return index === 0 ? points[0] : points.at(-1);
  const before = points[index - 1];
  const after = points[index];
  const offset = (time - before.time) / (after.time - before.time);
  return { x: interpolate(before.x, after.x, offset), value: interpolate(before.value, after.value, offset) };
}

export function interpolateGradeChart(from: GradeChartValues, to: GradeChartValues, progress: number): GradeChartValues {
  const previous = new Map(from.points.map((point) => [point.time, point]));
  const next = new Map(to.points.map((point) => [point.time, point]));
  const dates = [...new Set([...previous.keys(), ...next.keys()])].sort((a, b) => a - b);
  return {
    floor: interpolate(from.floor, to.floor, progress),
    ceiling: interpolate(from.ceiling, to.ceiling, progress),
    lineOpacity: interpolate(from.lineOpacity, to.lineOpacity, progress),
    points: dates.map((time) => {
      const oldPoint = previous.get(time);
      const newPoint = next.get(time);
      // Enter and leave along the neighbouring grades, keeping the line on the plot.
      const start = oldPoint ?? gradeAt(from.points, time) ?? {
        x: newPoint!.x, value: Math.min(from.ceiling, Math.max(from.floor, newPoint!.value)),
      };
      const end = newPoint ?? gradeAt(to.points, time) ?? {
        x: oldPoint!.x, value: Math.min(to.ceiling, Math.max(to.floor, oldPoint!.value)),
      };
      return {
        time,
        x: interpolate(start.x, end.x, progress),
        value: interpolate(start.value, end.value, progress),
        opacity: interpolate(oldPoint?.opacity ?? 0, newPoint?.opacity ?? 0, progress),
      };
    }),
  };
}

export function trendStroke(plotWidth: number, columns: number, goldenDivisions: number) {
  const line = plotWidth > 0 ? Math.max(1, plotWidth / columns / GOLDEN_RATIO ** goldenDivisions) : 1.8;
  return { line, outline: line * GOLDEN_RATIO };
}

type ChartPoint = { x: number; y: number };

export function smoothTrendPath(points: readonly ChartPoint[]): string {
  const first = points[0];
  if (!first) return "";

  const segments = points.slice(1).map((end, index) => {
    const start = points[index];
    const width = end.x - start.x;
    return { start, end, width, slope: width > 0 ? (end.y - start.y) / width : 0 };
  });
  const slopes = points.map((_, index) => {
    const before = segments[index - 1]?.slope ?? 0;
    const after = segments[index]?.slope ?? 0;
    // Share a tangent across each point and flatten it at changes in direction.
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  });
  const commands = segments.map(({ start, end, width }, index) => {
    const handle = width * 0.44;
    const startControl = start.y + slopes[index] * handle;
    const endControl = end.y - slopes[index + 1] * handle;
    return `C ${start.x + handle} ${startControl} ${end.x - handle} ${endControl} ${end.x} ${end.y}`;
  });
  return [`M ${first.x} ${first.y}`, ...commands].join(" ");
}
