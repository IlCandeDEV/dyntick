import { activityDays, emptyActivity, localDayKey, type RecordedBreak, type StudyActivity } from "./activity.ts";

export const SAMPLE_PRESETS = ["few", "many", "custom"] as const;
export const MAX_SAMPLE_SESSIONS = 240;
export const MAX_SAMPLE_PREVIOUS_MONTHS = 12;
export type SamplePreset = typeof SAMPLE_PRESETS[number];
export type SampleActivitySettings = { enabled: boolean; preset: SamplePreset; count: number; previousMonths: number; seed?: number };

const SAMPLE_SETTINGS_KEY = "dyntick.sample-activity.v1";
const DEFAULT_SAMPLE_SETTINGS: SampleActivitySettings = { enabled: false, preset: "many", count: 40, previousMonths: 0 };

function isSampleCount(value: unknown, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= maximum;
}

export function readSampleActivitySettings(): SampleActivitySettings {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAMPLE_SETTINGS_KEY) ?? "null") as Partial<SampleActivitySettings> | null;
    if (saved && typeof saved.enabled === "boolean" && saved.preset &&
      SAMPLE_PRESETS.includes(saved.preset) && isSampleCount(saved.count, MAX_SAMPLE_SESSIONS)) {
      const previousMonths = isSampleCount(saved.previousMonths, MAX_SAMPLE_PREVIOUS_MONTHS) ? saved.previousMonths : 0;
      const seed = isSampleCount(saved.seed, 0xffff_ffff) ? saved.seed : 0;
      return { enabled: saved.enabled, preset: saved.preset, count: saved.count, previousMonths, seed };
    }
  } catch {
    // The sample controls also work with storage disabled.
  }
  return DEFAULT_SAMPLE_SETTINGS;
}

export function writeSampleActivitySettings(settings: SampleActivitySettings) {
  try {
    sessionStorage.setItem(SAMPLE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // The current page still retains the chosen settings.
  }
}

function addSampleMonth(activity: StudyActivity, cycleBreaks: RecordedBreak[], monthEnd: Date, preset: SamplePreset, count: number, sampleSeed: number) {
  const year = monthEnd.getFullYear();
  const month = monthEnd.getMonth();
  const monthKey = localDayKey(monthEnd).slice(0, 7);
  // Seed each month independently so opening older months or reloading keeps the same samples.
  let seed = Math.imul(year * 12 + month, 0x9e3779b9) ^ sampleSeed;
  const randomInt = (min: number, max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + Math.floor(seed / 2 ** 32 * (max - min + 1));
  };
  const shortestSession = randomInt(23, 33);
  const addBlock = (day: number, block: number, startMinute: number, sessions: number) => {
    let startAt = new Date(year, month, day, 0, startMinute).getTime();
    for (let session = 0; session < sessions; session++) {
      const minutes = shortestSession + randomInt(0, 21);
      const id = `sample-${monthKey}-${day}-${block}-${session}`;
      const completedAt = startAt + minutes * 60_000;
      activity.entries[id] = { id, completedAt, minutes };
      const longBreak = (session + 1) % 4 === 0;
      if (session + 1 < sessions || longBreak) {
        startAt = completedAt + (longBreak ? 15 : 5) * 60_000;
        cycleBreaks.push({ startAt: completedAt, endAt: startAt, mode: longBreak ? "longBreak" : "shortBreak" });
      }
    }
  };

  const daysInMonth = monthEnd.getDate();
  const busyDay = randomInt(1, daysInMonth);
  const requested = preset === "few" ? 12 : count;
  const dailyCounts = Array.from({ length: daysInMonth }, (_, index) =>
    Math.floor(requested / daysInMonth) + Number(index < requested % daysInMonth));
  if (preset !== "many") {
    for (let index = daysInMonth - 1; index > 0; index--) {
      const other = randomInt(0, index);
      [dailyCounts[index], dailyCounts[other]] = [dailyCounts[other], dailyCounts[index]];
    }
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dailyCount = dailyCounts[day - 1];
    const morning = preset === "many" ? (day === busyDay ? 4 : randomInt(1, 4)) : Math.min(4, Math.ceil(dailyCount / 2));
    const afternoon = preset === "many" ? randomInt(0, 3) : Math.min(3, dailyCount - morning);
    const evening = preset === "many" ? (randomInt(1, 5) === 1 ? randomInt(1, 2) : 0) : dailyCount - morning - afternoon;
    addBlock(day, 0, randomInt(465, 605), morning);
    addBlock(day, 1, randomInt(855, 1000), afternoon);
    addBlock(day, 2, randomInt(1190, 1245), evening);
  }
}

export function sampleActivityHistory(monthKey: string, { preset, count, previousMonths, seed = 0 }: Omit<SampleActivitySettings, "enabled">) {
  const [year, month] = monthKey.split("-").map(Number);
  const activity = emptyActivity();
  const cycleBreaks: RecordedBreak[] = [];
  const years = new Set<number>();
  for (let offset = previousMonths; offset >= 0; offset--) {
    const monthEnd = new Date(year, month - offset, 0, 12);
    years.add(monthEnd.getFullYear());
    addSampleMonth(activity, cycleBreaks, monthEnd, preset, count, seed);
  }
  const today = localDayKey(new Date(year, month, 0, 12));
  return { activity, days: activityDays(activity), cycleBreaks, today, years: [...years] };
}
