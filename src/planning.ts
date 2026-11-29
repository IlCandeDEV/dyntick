export const EXAM_SESSIONS = ["winter", "summer", "resit"] as const;
export type ExamSession = typeof EXAM_SESSIONS[number];

export const EXAM_MONTHS = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type ExamMonth = typeof EXAM_MONTHS[number];
export type SessionMonths = Record<ExamSession, readonly ExamMonth[]>;
export type MonthLabel = { month: ExamMonth; full: string; short: string };

export const DEFAULT_SESSION_MONTHS: Readonly<SessionMonths> = { winter: [1, 2], summer: [6, 7], resit: [9] };

export const MAX_EXAM_NAME_LENGTH = 80;
export const MAX_EXAM_CREDITS = 100;
export const FIRST_ACADEMIC_YEAR = 2026;
export const CREDIT_SYSTEMS = ["CFU", "ECTS", "CATS"] as const;
export type CreditSystem = typeof CREDIT_SYSTEMS[number];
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

export function isDateFormat(value: unknown): value is DateFormat {
  return DATE_FORMATS.some((format) => format === value);
}

export interface Exam {
  id: string;
  name: string;
  academicYear: number;
  session: ExamSession | null;
  credits: number;
  examDate: string | null;
  completed: boolean;
}

export type ExamZone = ExamSession | "unscheduled" | "completed";
export type ExamZones = Record<ExamZone, { exams: Exam[]; credits: number }>;

export function examDestination(exam: Exam): ExamZone {
  return exam.completed ? "completed" : exam.session ?? "unscheduled";
}

export function examZonesForYear(exams: readonly Exam[], year: number): ExamZones {
  const zones: ExamZones = {
    winter: { exams: [], credits: 0 }, summer: { exams: [], credits: 0 }, resit: { exams: [], credits: 0 },
    unscheduled: { exams: [], credits: 0 }, completed: { exams: [], credits: 0 },
  };
  for (const exam of exams) {
    if (exam.academicYear !== year) continue;
    const zone = zones[examDestination(exam)];
    zone.exams.push(exam);
    zone.credits += exam.credits;
  }
  return zones;
}

export function examWorkloadLimits(creditSystem: CreditSystem) {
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

export type ExamPatch = Partial<Pick<Exam, "name" | "session" | "credits" | "examDate" | "completed">>;

export type ExamAction =
  | { type: "exam.create"; exam: Omit<Exam, "credits" | "examDate" | "completed"> & Partial<Pick<Exam, "credits" | "examDate" | "completed">> }
  | { type: "exam.update"; id: string; patch: ExamPatch }
  | { type: "exam.delete"; id: string };

export type SessionMonthsAction = { type: "session.months"; session: ExamSession; months: readonly ExamMonth[] };
export type PlanningAction = ExamAction | SessionMonthsAction;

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
  const candidates = [current - 1, current, current + 1, preferred, ...exams.map((exam) => exam.academicYear)];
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
