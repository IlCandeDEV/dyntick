import { localDayKey } from "./activity.ts";
import {
  examGradeFromPosition, examSessionForDate, isExamAttempt, isExamDate, isExamSession, isGradeSystem, isPlanningYear, LETTER_GRADES,
  MAX_EXAM_CREDITS, MAX_EXAM_GRADE_LENGTH, MAX_EXAM_NAME_LENGTH, recordExamResult, reorderExams, type Exam, type ExamAction, type GradeSystem, type SessionMonths,
} from "./planning.ts";
import { SAMPLE_PRESETS, type SamplePreset } from "./sampleActivity.ts";

export const SAMPLE_EXAM_COUNTS = { few: 5, many: 24 } as const;
export const MAX_SAMPLE_EXAMS = 120;
export type SampleExamSettings = { preset: SamplePreset; count: number; gradeSystem: GradeSystem; exams: readonly Exam[] | null };

const SAMPLE_EXAMS_KEY = "dyntick.sample-exams.v1";
const DEFAULT_SAMPLE_EXAMS: SampleExamSettings = { preset: "many", count: 12, gradeSystem: "outOf30", exams: null };

export function isSampleExamCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_SAMPLE_EXAMS;
}

export function sampleExamCount(preset: SamplePreset, count: number): number {
  return preset === "custom" ? count : SAMPLE_EXAM_COUNTS[preset];
}

const sampleCredits = [3, 6, 9, 12];
const sampleGrades: Record<GradeSystem, readonly string[]> = {
  outOf30: [...Array.from({ length: 13 }, (_, index) => examGradeFromPosition("outOf30", 18 + index)), "30L"],
  outOf15: Array.from({ length: 10 }, (_, index) => examGradeFromPosition("outOf15", 6 + index)),
  letter: LETTER_GRADES.slice(9),
  percentage: [62, 67, 71.5, 76, 80, 84.5, 88, 92, 96, 100].map((score) => `${score}%`),
  free: [4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10].map(String),
};

export function sampleExamsForGradeSystem(settings: SampleExamSettings, gradeSystem: GradeSystem): SampleExamSettings {
  if (settings.exams === null || settings.gradeSystem === gradeSystem) return settings;
  const grades = sampleGrades[gradeSystem];
  const exams = settings.exams.map((exam, index) => exam.grade === null ? exam : { ...exam, grade: grades[index % grades.length] });
  return { ...settings, gradeSystem, exams };
}

function pickDifferent<T>(choices: readonly T[], previous: T | null | undefined): T {
  const available = choices.filter((choice) => choice !== previous);
  return available[Math.floor(Math.random() * available.length)];
}

export function createSampleExams(today: string, academicYear: number, sessionMonths: Readonly<SessionMonths>, count: number,
  gradeSystem: GradeSystem, previousExams?: readonly Exam[]): Exam[] {
  const grades = sampleGrades[gradeSystem];
  const topGradeIndex = sampleGrades.outOf30.length - 1;
  const examples = [
    ["Calculus", 9, 6, 0],
    ["Physics", 6, 10, -32, [-45]],
    ["Economics", 9, null, 0],
    ["Computer Science", 12, 13, -20, [-42, -27]],
    ["Statistics", 6, 8, -8, [-40]],
    ["Linear Algebra", 6, null, 0],
    ["Computer Networks", 6, null, 9],
    ["Machine Learning", 9, null, 23, [-24]],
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
    const [name, credits, gradeIndex, offset, failedOffsets = []] = examples[index] ?? ([
      `${extraSubjects[extra % extraSubjects.length]} ${Math.floor(extra / extraSubjects.length) + 1}`,
      sampleCredits[extra % sampleCredits.length],
      index % 3 === 2 ? null : index * 5 % 13,
      index % 3 === 2 ? distance : -distance,
    ] as const);
    const completed = gradeIndex !== null;
    const previous = previousById?.get(id);
    const grade = gradeIndex === null ? null : previousById ? pickDifferent(grades, previous?.grade)
      : grades[Math.round(gradeIndex / topGradeIndex * (grades.length - 1))];
    let examDate = offset === null ? null : dateAt(offset);
    if (previousById && offset !== null) {
      const start = completed ? Math.min(-12, offset - 6) : Math.max(0, offset - 6);
      const dates = Array.from({ length: 13 }, (_, day) => dateAt(start + day));
      examDate = pickDifferent(dates, previous?.examDate);
    }
    const attempts = failedOffsets.map((day, attempt) => ({
      id: `${id}-attempt-${attempt + 1}`, date: dateAt(day), outcome: "notPassed" as const, grade: null,
    }));
    return {
      id, name, academicYear, examDate, completed, session: examSessionForDate(examDate, sessionMonths),
      credits: previousById ? pickDifferent(sampleCredits, previous?.credits) : credits,
      grade,
      ...(attempts.length ? { attempts } : {}),
    };
  });
}

export function applySampleExamAction(exams: readonly Exam[], action: ExamAction): readonly Exam[] {
  switch (action.type) {
    case "exam.create": {
      const { credits = 0, examDate = null, completed = false, grade = null, ...exam } = action.exam;
      if (exams.some(({ id }) => id === exam.id)) return exams;
      const created = { ...exam, credits, examDate, completed, grade };
      return [...exams, action.result ? recordExamResult(created, action.result) ?? created : created];
    }
    case "exam.update":
      return exams.map((exam) => {
        if (exam.id !== action.id) return exam;
        const updated = { ...exam, ...action.patch };
        return action.result ? recordExamResult(updated, action.result) ?? exam : updated;
      });
    case "exam.reorder":
      return reorderExams(exams, action.id, action.beforeId);
    case "exam.delete":
      return exams.filter(({ id }) => id !== action.id);
  }
}

function isSampleExam(value: unknown): value is Exam {
  if (!value || typeof value !== "object") return false;
  const { id, name, academicYear, credits, session, examDate, completed, grade, attempts } = value as Partial<Exam>;
  return typeof id === "string" && id.length > 0 &&
    typeof name === "string" && name.trim().length > 0 && name.length <= MAX_EXAM_NAME_LENGTH &&
    isPlanningYear(academicYear) && (session === null || isExamSession(session)) &&
    typeof credits === "number" && Number.isInteger(credits) && credits >= 0 && credits <= MAX_EXAM_CREDITS &&
    (examDate === null || isExamDate(examDate)) && typeof completed === "boolean" &&
    (grade === null || (typeof grade === "string" && grade.length <= MAX_EXAM_GRADE_LENGTH)) &&
    (attempts === undefined || (Array.isArray(attempts) && attempts.every(isExamAttempt)));
}

export function readSampleExams(): SampleExamSettings {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(SAMPLE_EXAMS_KEY) ?? "null");
    if (Array.isArray(saved) && saved.every(isSampleExam)) {
      return { ...DEFAULT_SAMPLE_EXAMS, preset: "custom", count: Math.min(saved.length, MAX_SAMPLE_EXAMS), exams: saved };
    }
    if (saved && typeof saved === "object") {
      const { preset, count, gradeSystem, exams } = saved as Partial<SampleExamSettings>;
      if (preset && SAMPLE_PRESETS.includes(preset) && isSampleExamCount(count) &&
        (exams === null || (Array.isArray(exams) && exams.every(isSampleExam)))) {
        return { preset, count, gradeSystem: isGradeSystem(gradeSystem) ? gradeSystem : DEFAULT_SAMPLE_EXAMS.gradeSystem, exams };
      }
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
