import { localDayKey } from "./activity.ts";
import {
  examSessionForDate, isExamDate, isExamSession, isPlanningYear, MAX_EXAM_CREDITS, MAX_EXAM_GRADE_LENGTH, MAX_EXAM_NAME_LENGTH,
  type Exam, type ExamAction, type SessionMonths,
} from "./planning.ts";
import { SAMPLE_PRESETS, type SamplePreset } from "./sampleActivity.ts";

export const SAMPLE_EXAM_COUNTS = { few: 5, many: 24 } as const;
export const MAX_SAMPLE_EXAMS = 120;
export type SampleExamSettings = { preset: SamplePreset; count: number; exams: readonly Exam[] | null };

const SAMPLE_EXAMS_KEY = "dyntick.sample-exams.v1";
const DEFAULT_SAMPLE_EXAMS: SampleExamSettings = { preset: "many", count: 12, exams: null };

export function isSampleExamCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_SAMPLE_EXAMS;
}

export function sampleExamCount(preset: SamplePreset, count: number): number {
  return preset === "custom" ? count : SAMPLE_EXAM_COUNTS[preset];
}

const sampleCredits = [3, 6, 9, 12];
const sampleGrades = [...Array.from({ length: 13 }, (_, index) => `${18 + index}/30`), "30L"];

function pickDifferent<T>(choices: readonly T[], previous: T | null | undefined): T {
  const available = choices.filter((choice) => choice !== previous);
  return available[Math.floor(Math.random() * available.length)];
}

export function createSampleExams(today: string, academicYear: number, sessionMonths: Readonly<SessionMonths>, count: number,
  previousExams?: readonly Exam[]): Exam[] {
  const examples = [
    ["Calculus", 9, "24/30", 0],
    ["Physics", 6, "28/30", -32],
    ["Economics", 9, null, 0],
    ["Computer Science", 12, "30L", -20],
    ["Statistics", 6, "26/30", -8],
    ["Linear Algebra", 6, null, 0],
    ["Computer Networks", 6, null, 9],
    ["Machine Learning", 9, null, 23],
    ["Academic Writing", 3, null, null],
  ] as const;
  const extraSubjects = ["Design", "Engineering", "Chemistry", "History", "Biology", "Languages"];
  const previousById = previousExams && new Map(previousExams.map((exam) => [exam.id, exam]));
  const dateAt = (offset: number) => {
    const date = new Date(`${today}T12:00:00`);
    date.setDate(date.getDate() + offset);
    return localDayKey(date);
  };
  return Array.from({ length: count }, (_, index) => {
    const id = `lab-sample-exam-${index + 1}`;
    const extra = index - examples.length;
    const distance = 1 + (index * 11) % 42;
    const [name, credits, grade, offset] = examples[index] ?? ([
      `${extraSubjects[extra % extraSubjects.length]} ${Math.floor(extra / extraSubjects.length) + 1}`,
      sampleCredits[extra % sampleCredits.length],
      index % 3 === 2 ? null : `${18 + index * 5 % 13}/30`,
      index % 3 === 2 ? distance : -distance,
    ] as const);
    const completed = grade !== null;
    const previous = previousById?.get(id);
    let examDate = offset === null ? null : dateAt(offset);
    if (previousById && offset !== null) {
      const start = completed ? Math.min(-12, offset - 6) : Math.max(0, offset - 6);
      const dates = Array.from({ length: 13 }, (_, day) => dateAt(start + day));
      examDate = pickDifferent(dates, previous?.examDate);
    }
    return {
      id, name, academicYear, examDate, completed, session: examSessionForDate(examDate, sessionMonths),
      credits: previousById ? pickDifferent(sampleCredits, previous?.credits) : credits,
      grade: previousById && completed ? pickDifferent(sampleGrades, previous?.grade) : grade,
    };
  });
}

export function applySampleExamAction(exams: readonly Exam[], action: ExamAction): readonly Exam[] {
  switch (action.type) {
    case "exam.create": {
      const { credits = 0, examDate = null, completed = false, grade = null, ...exam } = action.exam;
      if (exams.some(({ id }) => id === exam.id)) return exams;
      return [...exams, { ...exam, credits, examDate, completed, grade }];
    }
    case "exam.update":
      return exams.map((exam) => exam.id === action.id ? { ...exam, ...action.patch } : exam);
    case "exam.delete":
      return exams.filter(({ id }) => id !== action.id);
  }
}

function isSampleExam(value: unknown): value is Exam {
  if (!value || typeof value !== "object") return false;
  const { id, name, academicYear, credits, session, examDate, completed, grade } = value as Partial<Exam>;
  return typeof id === "string" && id.length > 0 &&
    typeof name === "string" && name.trim().length > 0 && name.length <= MAX_EXAM_NAME_LENGTH &&
    isPlanningYear(academicYear) && (session === null || isExamSession(session)) &&
    typeof credits === "number" && Number.isInteger(credits) && credits >= 0 && credits <= MAX_EXAM_CREDITS &&
    (examDate === null || isExamDate(examDate)) && typeof completed === "boolean" &&
    (grade === null || (typeof grade === "string" && grade.length <= MAX_EXAM_GRADE_LENGTH));
}

export function readSampleExams(): SampleExamSettings {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(SAMPLE_EXAMS_KEY) ?? "null");
    if (Array.isArray(saved) && saved.every(isSampleExam)) {
      return { preset: "custom", count: Math.min(saved.length, MAX_SAMPLE_EXAMS), exams: saved };
    }
    if (saved && typeof saved === "object") {
      const { preset, count, exams } = saved as Partial<SampleExamSettings>;
      if (preset && SAMPLE_PRESETS.includes(preset) && isSampleExamCount(count) &&
        (exams === null || (Array.isArray(exams) && exams.every(isSampleExam)))) return { preset, count, exams };
    }
  } catch {
    // The sample controls also work with storage disabled.
  }
  return DEFAULT_SAMPLE_EXAMS;
}

export function writeSampleExams(settings: SampleExamSettings) {
  try {
    if (settings === DEFAULT_SAMPLE_EXAMS) sessionStorage.removeItem(SAMPLE_EXAMS_KEY);
    else sessionStorage.setItem(SAMPLE_EXAMS_KEY, JSON.stringify(settings));
  } catch {
    // Sample exams are still available on the current page with storage disabled.
  }
}
