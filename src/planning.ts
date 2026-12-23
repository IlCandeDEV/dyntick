import { DEFAULT_WEEK_START, weekdayIndex, type WeekStart } from "./week.ts";

export const EXAM_SESSIONS = ["winter", "summer", "resit"] as const;
export type ExamSession = typeof EXAM_SESSIONS[number];

export const EXAM_MONTHS = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type ExamMonth = typeof EXAM_MONTHS[number];
export type SessionMonths = Record<ExamSession, readonly ExamMonth[]>;
export type MonthLabel = { month: ExamMonth; full: string; short: string };

export const DEFAULT_SESSION_MONTHS: Readonly<SessionMonths> = { winter: [1, 2], summer: [6, 7], resit: [9] };

export const MAX_EXAM_NAME_LENGTH = 80;
export const MAX_EXAM_CREDITS = 100;
export const MAX_EXAM_GRADE_LENGTH = 24;
export const MAX_EXAM_DAY_NOTE_LENGTH = 2000;
export type ExamDayNotes = Readonly<Record<string, string>>;
export const FIRST_ACADEMIC_YEAR = 2025;
export const CREDIT_SYSTEMS = ["CFU", "ECTS", "CATS", "US"] as const;
export type CreditSystem = typeof CREDIT_SYSTEMS[number];
export const GRADE_SYSTEMS = ["free", "outOf30", "outOf15", "letter", "percentage"] as const;
export type GradeSystem = typeof GRADE_SYSTEMS[number];
type GradeRangeSystem = Exclude<GradeSystem, "free">;
const POINT_GRADE_MAXIMUM = { outOf30: 30, outOf15: 15 } as const;
type PointGradeSystem = keyof typeof POINT_GRADE_MAXIMUM;

export const LETTER_GRADES = ["F", "E", "D", "C", "B", "A"].flatMap((letter) => [`${letter}-`, letter, `${letter}+`]);
export const GRADE_RANGE_MAXIMUM = { ...POINT_GRADE_MAXIMUM, letter: LETTER_GRADES.length - 1, percentage: 100 } as const;

export const DATE_FORMATS = ["dmy", "mdy", "ymd"] as const;
export type DateFormat = typeof DATE_FORMATS[number];

const DATE_INPUT_PATTERNS: Record<DateFormat, RegExp> = {
  dmy: /^(?<day>\d{1,2})\/(?<month>\d{1,2})\/(?<year>\d{4})$/,
  mdy: /^(?<month>\d{1,2})\/(?<day>\d{1,2})\/(?<year>\d{4})$/,
  ymd: /^(?<year>\d{4})\/(?<month>\d{1,2})\/(?<day>\d{1,2})$/,
};

export function isCreditSystem(value: unknown): value is CreditSystem {
  return CREDIT_SYSTEMS.some((system) => system === value);
}

export function isGradeSystem(value: unknown): value is GradeSystem {
  return GRADE_SYSTEMS.some((system) => system === value);
}

export function defaultGradeSystem(creditSystem: CreditSystem): GradeSystem {
  return creditSystem === "CFU" ? "outOf30" : "free";
}

export function isPointGradeSystem(system: GradeSystem): system is PointGradeSystem {
  return system === "outOf30" || system === "outOf15";
}

export function acceptsExamGradeInput(input: string, system: GradeSystem): boolean {
  if (isPointGradeSystem(system)) return /^[\d/\s]*$/.test(input);
  if (system === "percentage") return /^[\d.,%\s]*$/.test(input);
  if (system === "letter") return /^[A-F+−\s-]*$/i.test(input);
  return true;
}

// An empty grade clears the value. Undefined indicates an invalid entry.
export function parseExamGrade(input: string, system: GradeSystem): string | null | undefined {
  const grade = input.trim();
  if (!grade) return null;
  if (grade.length > MAX_EXAM_GRADE_LENGTH) return undefined;
  if (system === "free") return grade;
  if (isPointGradeSystem(system)) {
    if (system === "outOf30" && /^30(?:\s*\/\s*30)?\s*(?:l|e\s+lode|cum\s+laude)$/i.test(grade)) return "30L";
    const max = POINT_GRADE_MAXIMUM[system];
    const match = /^(\d{1,2})(?:\s*\/\s*(\d{2}))?$/.exec(grade);
    if (!match || (match[2] !== undefined && match[2] !== String(max))) return undefined;
    const points = Number(match[1]);
    return points <= max ? `${points}/${max}` : undefined;
  }
  if (system === "letter") {
    const letter = grade.toUpperCase().replace("−", "-");
    return /^[A-F][+-]?$/.test(letter) ? letter : undefined;
  }
  const percentage = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/.exec(grade)?.[1];
  if (percentage === undefined) return undefined;
  const value = Number(percentage.replace(",", "."));
  return value <= GRADE_RANGE_MAXIMUM.percentage ? `${value}%` : undefined;
}

export function examGradeRange(system: GradeRangeSystem, grade: string | null | undefined) {
  const max = GRADE_RANGE_MAXIMUM[system];
  const position = system === "letter" ? LETTER_GRADES.indexOf(grade ?? "") : Math.round(Number.parseFloat(grade ?? ""));
  return { system, max, position: position >= 0 && position <= max ? position : null };
}

export function examGradeFromPosition(system: GradeRangeSystem, position: number): string {
  if (isPointGradeSystem(system)) return `${position}/${POINT_GRADE_MAXIMUM[system]}`;
  return system === "letter" ? LETTER_GRADES[position] ?? "" : String(position);
}

export function formatGradeAverage(system: GradeSystem, value: number, number: Intl.NumberFormat): string {
  if (system === "letter") return examGradeFromPosition(system, Math.round(value));
  const formatted = number.format(value);
  if (isPointGradeSystem(system)) return `${formatted}/${POINT_GRADE_MAXIMUM[system]}`;
  return system === "percentage" ? `${formatted}%` : formatted;
}

export function examGradeBadge(grade: string): string {
  const fraction = /^(\d{1,2})\s*\/\s*(15|30)$/.exec(grade);
  return fraction && Number(fraction[1]) <= Number(fraction[2]) ? fraction[1] : grade;
}

export function isDateFormat(value: unknown): value is DateFormat {
  return DATE_FORMATS.some((format) => format === value);
}

export type ExamOutcome = "passed" | "notPassed";
export type ExamResult = { id: string; date: string; grade: string | null };
export type ExamAttempt = ExamResult & { outcome: ExamOutcome };

export interface Exam {
  id: string;
  name: string;
  academicYear: number;
  session: ExamSession | null;
  credits: number;
  examDate: string | null;
  completed: boolean;
  grade: string | null;
  attempts?: readonly ExamAttempt[];
}

export function isExamAttempt(value: unknown): value is ExamAttempt {
  if (!value || typeof value !== "object") return false;
  const { id, date, outcome, grade } = value as Partial<ExamAttempt>;
  return typeof id === "string" && id.length > 0 && id.length <= 128 && isExamDate(date) &&
    (outcome === "passed" || outcome === "notPassed") &&
    (grade === null || (typeof grade === "string" && grade.length <= MAX_EXAM_GRADE_LENGTH));
}

export function examResultOutcome(grade: string | null): ExamOutcome {
  const score = grade ? /^(\d{1,2})\s*\/\s*30$/.exec(grade) : null;
  return score && Number(score[1]) < 18 ? "notPassed" : "passed";
}

export function recordExamResult(exam: Exam, result: ExamResult): Exam | null {
  const history = exam.attempts ?? [];
  const latest = history.at(-1);
  const existing = exam.completed && latest?.outcome === "passed" ? latest : undefined;
  const earlier = existing ? history.slice(0, -1) : history;
  if (earlier.some(({ id }) => id === result.id)) return null;
  const previous = earlier.at(-1);
  if (previous && result.date < previous.date) return null;
  const attempt = { ...result, id: existing?.id ?? result.id, outcome: examResultOutcome(result.grade) };
  const attempts = [...earlier, attempt];
  return attempt.outcome === "passed"
    ? { ...exam, attempts, completed: true, grade: attempt.grade }
    : { ...exam, attempts, completed: false, grade: null, examDate: null, session: null };
}

export function examHistory(exam: Exam): readonly ExamAttempt[] {
  const history = exam.attempts ?? [];
  if (exam.completed && isExamDate(exam.examDate) && history.at(-1)?.outcome !== "passed") {
    return [...history, { id: "completed", outcome: "passed", date: exam.examDate, grade: exam.grade }];
  }
  return history;
}

export function examRoadmap(exams: readonly Exam[]) {
  const byMonth = new Map<string, Map<string, Exam[]>>();

  for (const exam of exams) {
    const date = exam.examDate;
    if (!isExamDate(date)) continue;

    const month = date.slice(0, 7);
    const days = byMonth.get(month) ?? new Map<string, Exam[]>();
    byMonth.set(month, days);
    const dailyExams = days.get(date) ?? [];
    dailyExams.push(exam);
    days.set(date, dailyExams);
  }
  return byMonth;
}

export function examCalendarWeeks(month: string, weekStart: WeekStart = DEFAULT_WEEK_START) {
  const first = new Date(`${month}-01T00:00:00Z`);
  const start = weekdayIndex(first.getUTCDay(), weekStart);
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const days = last.getUTCDate();

  return Array.from({ length: Math.ceil((start + days) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - start + 1;
      return day >= 1 && day <= days ? `${month}-${String(day).padStart(2, "0")}` : null;
    }));
}

export function adjacentExamMonth(month: string, offset: -1 | 1): string | null {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date.toISOString().slice(0, 7) : null;
}

function gradePoints(grade: string): { system: GradeSystem; value: number } | null {
  if (/^[+-]?\d+(?:[.,]\d+)?$/.test(grade)) {
    const value = Number(grade.replace(",", "."));
    return Number.isFinite(value) ? { system: "free", value } : null;
  }
  const outOf30 = parseExamGrade(grade, "outOf30");
  if (outOf30) return { system: "outOf30", value: Number.parseFloat(outOf30) };
  const outOf15 = parseExamGrade(grade, "outOf15");
  if (outOf15) return { system: "outOf15", value: Number.parseFloat(outOf15) };
  if (grade.endsWith("%")) {
    const percentage = parseExamGrade(grade, "percentage");
    return percentage ? { system: "percentage", value: Number.parseFloat(percentage) } : null;
  }
  const letter = parseExamGrade(grade, "letter");
  return letter ? { system: "letter", value: LETTER_GRADES.indexOf(letter) } : null;
}

export type GradeAverage = { system: GradeSystem; value: number };
type GradeTrendExam = { id: string; name: string; grade: string };
type GradedDay = { weightedSum: number; credits: number; exams: GradeTrendExam[] };
export type GradeTrendPoint = { date: string; value: number; exams: readonly GradeTrendExam[] };

export function examProgress(exams: readonly Exam[], trendSystem: GradeSystem = "outOf30") {
  const totals = new Map<GradeSystem, { sum: number; count: number; weightedSum: number; credits: number }>();
  const gradesByDate = new Map<string, GradedDay>();
  let completed = 0;
  for (const exam of exams) {
    if (!exam.completed) continue;
    completed++;
    const grade = exam.grade?.trim();
    if (!grade) continue;
    const points = gradePoints(grade);
    if (!points) continue;
    const total = totals.get(points.system) ?? { sum: 0, count: 0, weightedSum: 0, credits: 0 };
    total.sum += points.value;
    total.count++;
    const weightedGrade = points.value * exam.credits;
    total.weightedSum += weightedGrade;
    total.credits += exam.credits;
    totals.set(points.system, total);
    if (points.system === trendSystem && exam.credits > 0 && isExamDate(exam.examDate)) {
      const daily: GradedDay = gradesByDate.get(exam.examDate) ?? { weightedSum: 0, credits: 0, exams: [] };
      daily.weightedSum += weightedGrade;
      daily.credits += exam.credits;
      daily.exams.push({ id: exam.id, name: exam.name, grade });
      gradesByDate.set(exam.examDate, daily);
    }
  }
  const averages: GradeAverage[] = [];
  const weightedAverages: GradeAverage[] = [];
  for (const system of GRADE_SYSTEMS) {
    const total = totals.get(system);
    if (!total) continue;
    averages.push({ system, value: total.sum / total.count });
    if (total.credits > 0) weightedAverages.push({ system, value: total.weightedSum / total.credits });
  }
  const weightedOutOf30 = weightedAverages.find(({ system }) => system === "outOf30")?.value;
  const graduationBase = weightedOutOf30 === undefined ? null : weightedOutOf30 * 110 / 30;
  let weightedSum = 0;
  let credits = 0;
  const gradeTrend: GradeTrendPoint[] = [...gradesByDate.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([date, daily]) => {
      weightedSum += daily.weightedSum;
      credits += daily.credits;
      return { date, value: weightedSum / credits, exams: daily.exams };
    });
  return { completed, averages, weightedAverages, graduationBase, gradeTrend };
}

export type ExamZone = ExamSession | "unscheduled" | "retake" | "completed";
export type ExamZones = Record<ExamZone, { exams: Exam[]; credits: number }>;
type ExamPlacement = Pick<Exam, "completed" | "session" | "attempts">;

export function examDestination(exam: ExamPlacement): ExamZone {
  if (exam.completed) return "completed";
  if (exam.attempts?.at(-1)?.outcome === "notPassed") return "retake";
  return exam.session ?? "unscheduled";
}

export function reorderExams<T extends Pick<Exam, "id" | "academicYear" | "examDate"> & ExamPlacement>(
  exams: readonly T[], id: string, beforeId: string | null,
): readonly T[] {
  const exam = exams.find((item) => item.id === id);
  if (!exam || id === beforeId) return exams;
  const zone = examDestination(exam);
  const slots: number[] = [];
  exams.forEach((item, index) => {
    if (item.academicYear === exam.academicYear && item.examDate === exam.examDate && examDestination(item) === zone) slots.push(index);
  });
  const from = slots.findIndex((slot) => exams[slot].id === id);
  const anchor = beforeId === null ? slots.length : slots.findIndex((slot) => exams[slot].id === beforeId);
  const to = anchor - Number(from < anchor);
  if (anchor < 0 || from === to) return exams;

  const reordered = exams.slice();
  const step = Math.sign(to - from);
  for (let index = from; index !== to; index += step) reordered[slots[index]] = exams[slots[index + step]];
  reordered[slots[to]] = exam;
  return reordered;
}

function compareExamDates(first: string | null, second: string | null, today: string) {
  if (first === second) return 0;
  if (!first) return 1;
  if (!second) return -1;
  const firstPast = first < today;
  const secondPast = second < today;
  if (firstPast !== secondPast) return Number(firstPast) - Number(secondPast);
  const chronological = first < second ? -1 : 1;
  return firstPast ? -chronological : chronological;
}

export function examZonesForYear(exams: readonly Exam[], year: number, today: string): ExamZones {
  const zones: ExamZones = {
    winter: { exams: [], credits: 0 }, summer: { exams: [], credits: 0 }, resit: { exams: [], credits: 0 },
    unscheduled: { exams: [], credits: 0 }, retake: { exams: [], credits: 0 }, completed: { exams: [], credits: 0 },
  };
  for (const exam of exams) {
    if (exam.academicYear !== year) continue;
    const zone = zones[examDestination(exam)];
    zone.exams.push(exam);
    zone.credits += exam.credits;
  }
  for (const zone of Object.values(zones)) {
    zone.exams.sort((left, right) => compareExamDates(left.examDate, right.examDate, today));
  }
  return zones;
}

export function examWorkloadLimits(creditSystem: CreditSystem) {
  if (creditSystem === "US") return { lightMax: 7, moderateMax: 12 };
  const scale = creditSystem === "CATS" ? 2 : 1;
  return { lightMax: 15 * scale, moderateMax: 24 * scale };
}

export function examWorkload(credits: number, { lightMax, moderateMax }: ReturnType<typeof examWorkloadLimits>) {
  if (credits === 0) return "none";
  if (credits <= lightMax) return "light";
  return credits <= moderateMax ? "moderate" : "heavy";
}

export function nextUpcomingExam(exams: readonly Exam[], today: string) {
  let next: (Pick<Exam, "name" | "session" | "credits"> & { date: string }) | null = null;
  for (const { name, examDate, completed, session, credits } of exams) {
    if (completed || !examDate || examDate < today || (next && examDate >= next.date)) continue;
    next = { name, date: examDate, session, credits };
  }
  // ISO date-only strings parse at UTC midnight, so local clock changes do not affect the day count.
  return next && { ...next, daysUntil: (Date.parse(next.date) - Date.parse(today)) / 86_400_000 };
}

export type ExamPatch = Partial<Pick<Exam, "name" | "session" | "credits" | "examDate" | "completed" | "grade">>;

export type ExamAction =
  | { type: "exam.create"; exam: Pick<Exam, "id" | "academicYear" | "name" | "session"> & ExamPatch; result?: ExamResult }
  | { type: "exam.update"; id: string; patch: ExamPatch; result?: ExamResult }
  | { type: "exam.reorder"; id: string; beforeId: string | null }
  | { type: "exam.delete"; id: string };

export type SessionMonthsAction = { type: "session.months"; session: ExamSession; months: readonly ExamMonth[] };
export type PlanningAction = ExamAction | SessionMonthsAction | { type: "agenda.note"; date: string; text: string };

export function isExamSession(value: unknown): value is ExamSession {
  return EXAM_SESSIONS.some((session) => session === value);
}

export function isExamMonth(value: unknown): value is ExamMonth {
  return EXAM_MONTHS.some((month) => month === value);
}

export function isExamDate(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function examSessionForDate(date: string | null, sessionMonths: Readonly<SessionMonths>): ExamSession | null {
  if (!isExamDate(date)) return null;
  const month = Number(date.slice(5, 7));
  const matches = EXAM_SESSIONS.filter((session) => sessionMonths[session].some((configuredMonth) => configuredMonth === month));
  return matches.length === 1 ? matches[0] : null;
}

export function formatExamDate(date: string, format: DateFormat): string {
  const [year, month, day] = date.split("-");
  if (format === "ymd") return `${year}/${month}/${day}`;
  return format === "mdy" ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
}

export function parseExamDate(input: string, format: DateFormat): string | null {
  const parts = DATE_INPUT_PATTERNS[format].exec(input.trim())?.groups;
  if (!parts) return null;
  const { day, month, year } = parts;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isExamDate(date) ? date : null;
}

export function academicYearAt(date: Date): number {
  // September resits close the academic year that began the previous autumn.
  return date.getFullYear() - (date.getMonth() < 9 ? 1 : 0);
}

export function isPlanningYear(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= FIRST_ACADEMIC_YEAR && value <= 9998;
}

export function planningAcademicYears(current: number, exams: readonly Exam[], preferred: number | null): number[] {
  const candidates = [FIRST_ACADEMIC_YEAR, current - 1, current, current + 1, preferred, ...exams.map((exam) => exam.academicYear)];
  return [...new Set(candidates.filter(isPlanningYear))].sort((left, right) => right - left);
}

export function formatAcademicYear(start: number): string {
  return `${start}–${start + 1}`;
}

export function examMonthLabels(locale: string): MonthLabel[] {
  const full = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
  const short = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  return EXAM_MONTHS.map((month) => {
    const date = Date.UTC(2024, month - 1, 1);
    return { month, full: full.format(date), short: short.format(date) };
  });
}

export function formatSessionMonths(months: readonly ExamMonth[], labels: readonly MonthLabel[]): string {
  const ranges: string[][] = [];
  labels.forEach(({ month, short }, index) => {
    if (!months.includes(month)) return;
    if (index > 0 && months.includes(labels[index - 1].month)) ranges.at(-1)!.push(short);
    else ranges.push([short]);
  });
  return ranges.map((range) => range.length === 1 ? range[0] : `${range[0]}–${range.at(-1)}`).join(", ");
}
