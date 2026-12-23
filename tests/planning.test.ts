import { test } from "bun:test";
import { deepEqual, equal, notEqual, ok } from "node:assert/strict";
import {
  acceptsExamGradeInput, examGradeBadge, examGradeFromPosition, examGradeRange, EXAM_SESSIONS, examWorkload, examWorkloadLimits,
  adjacentExamMonth, DEFAULT_SESSION_MONTHS, examCalendarWeeks, examProgress, examRoadmap, examSessionForDate, examZonesForYear, formatGradeAverage,
  examDestination, examHistory, examResultOutcome, GRADE_SYSTEMS, isExamDate, nextUpcomingExam, parseExamGrade,
  planningAcademicYears, recordExamResult, reorderExams, type Exam, type ExamAttempt, type ExamZone,
} from "../src/planning.ts";
import { examTimeline } from "../src/examTimeline.ts";
import { applySampleExamAction, createSampleExams, sampleExamCount, sampleExamsForGradeSystem, type SampleExamSettings } from "../src/sampleExams.ts";

const exam = (name: string, fields: Partial<Exam> = {}): Exam => ({
  id: name, name, academicYear: 2026, session: "winter", credits: 0, examDate: null, completed: false, grade: null, ...fields,
});

test("the 30-point scale distinguishes a missing grade, zero, and the pass boundary", () => {
  const scheduled = exam("Statistics");
  const date = "2027-01-15";
  for (const [grade, outcome] of [[null, "passed"], ["0/30", "notPassed"], ["17/30", "notPassed"],
    ["18/30", "passed"], ["30L", "passed"], ["8/15", "passed"]] as const) {
    const saved = recordExamResult(scheduled, { id: "attempt", date, grade });
    ok(saved);
    equal(examResultOutcome(grade), outcome);
    equal(saved.completed, outcome === "passed");
    equal(saved.grade, outcome === "passed" ? grade : null);
    equal(saved.examDate, null, "Recording an undated result preserves the calendar");
  }
});

test("failed grades preserve earlier attempts without counting towards completed exams", () => {
  const scheduled = exam("Statistics", { credits: 9, examDate: "2027-01-15" });
  const first = { id: "first", date: "2027-01-15", grade: "17/30" };
  const failed = recordExamResult(scheduled, first);
  ok(failed);
  equal(failed.examDate, null);
  equal(examDestination(failed), "retake");
  equal(examProgress([failed]).completed, 0);
  equal(recordExamResult(failed, first), null);
  equal(recordExamResult(failed, { ...first, id: "backdated", date: "2027-01-14" }), null);

  const rescheduled = { ...failed, examDate: "2027-02-20", session: "winter" as const };
  equal(examDestination(rescheduled), "retake");
  const zones = examZonesForYear([rescheduled], 2026, "2027-02-19");
  deepEqual(zones.retake.exams, [rescheduled]);
  deepEqual(zones.winter.exams, []);
  deepEqual(examRoadmap([rescheduled]).get("2027-02")?.get("2027-02-20"), [rescheduled]);
  equal(nextUpcomingExam([rescheduled], "2027-02-19")?.name, rescheduled.name);
  const last = { id: "last", date: "2027-02-20", grade: "18/30" };
  const passed = recordExamResult(rescheduled, last);
  ok(passed);
  deepEqual(examHistory(passed), [{ ...first, outcome: "notPassed" }, { ...last, outcome: "passed" }]);
  equal(passed.id, scheduled.id);
  equal(passed.credits, 9);
  equal(passed.grade, "18/30");
  equal(examDestination(passed), "completed");
  equal(examProgress([passed]).completed, 1);
  const corrected = recordExamResult(passed, { ...last, id: "correction", grade: "16/30" });
  ok(corrected);
  equal(examDestination(corrected), "retake");
  deepEqual(examHistory(corrected), [{ ...first, outcome: "notPassed" }, { ...last, grade: "16/30", outcome: "notPassed" }]);
});

test("the horizontal timeline contains every exam, with independent forks and merges", () => {
  const attempt = (id: string, day: string, outcome: ExamAttempt["outcome"]): ExamAttempt =>
    ({ id, date: `2027-01-${day}`, outcome, grade: null });
  const statistics = exam("Statistics", { completed: true, attempts: [
    attempt("s1", "01", "notPassed"), attempt("s2", "03", "notPassed"), attempt("s3", "03", "passed"),
  ] });
  const design = exam("Design", { attempts: [attempt("d1", "02", "notPassed")] });
  const history = exam("History", { completed: true, examDate: "2027-01-02" });
  const literature = exam("Literature", { completed: true, grade: "27/30" });
  const chemistry = exam("Chemistry", { examDate: "2027-01-17", attempts: [attempt("c1", "04", "notPassed")] });
  const economics = exam("Economics", { examDate: "2027-01-21" });
  const portfolio = exam("Portfolio");
  const { points, branches, laneCount } = examTimeline([statistics, design, history, literature, chemistry, economics, portfolio]);
  equal(laneCount, 3);
  deepEqual(points.map(({ exam, phase, lane }) => [exam.id, phase, lane]), [
    ["Statistics", "fork", 1], ["Design", "fork", 2], ["History", "main", 0], ["Statistics", "branch", 1],
    ["Statistics", "retake-passed", 1], ["Chemistry", "fork", 1], ["Chemistry", "pending", 1], ["Economics", "pending", 0],
    ["Design", "pending", 2], ["Literature", "main", 0], ["Portfolio", "pending", 0],
  ]);
  deepEqual(branches, [
    { examId: "Statistics", lane: 1, fork: 0, latestFailure: 3, end: 4, merged: true },
    { examId: "Design", lane: 2, fork: 1, latestFailure: 1, end: 8, merged: false },
    { examId: "Chemistry", lane: 1, fork: 5, latestFailure: 5, end: 6, merged: false },
  ]);
  deepEqual(points.filter(({ exam }) => exam === literature).map(({ date, grade, outcome }) => [date, grade, outcome]),
    [[null, "27/30", "passed"]]);
});

test("reordering moves only exams with the same date, section, and academic year", () => {
  const exams = [exam("A"), exam("summer", { session: "summer" }), exam("B"), exam("2025", { academicYear: 2025 }),
    exam("C"), exam("completed", { completed: true }), exam("dated", { examDate: "2027-01-03" })];
  const moved = reorderExams(exams, "C", "A");
  deepEqual(moved.map(({ id }) => id), ["C", "summer", "A", "2025", "B", "completed", "dated"]);
  equal(reorderExams(moved, "C", "A"), moved);
  for (const beforeId of ["C", "missing", "2025", "summer", "completed", "dated", null]) {
    equal(reorderExams(exams, "C", beforeId), exams);
  }
  deepEqual(applySampleExamAction(moved, { type: "exam.reorder", id: "C", beforeId: null }), exams);
});

test("Planning lists upcoming exams nearest first, then past dates and undated cards", () => {
  const tests = [
    exam("Undated"), exam("Just missed", { examDate: "2027-01-10" }), exam("Later", { examDate: "2027-02-01" }),
    exam("First", { examDate: "2027-01-14" }), exam("Earlier", { examDate: "2027-01-02" }),
    exam("Same date", { examDate: "2027-01-14" }),
    exam("Completed earlier", { examDate: "2027-01-02", completed: true }),
    exam("Completed yesterday", { examDate: "2027-01-10", completed: true }),
    exam("Completed without date", { completed: true }),
  ];
  const names = (items: readonly Exam[]) => items.map(({ name }) => name);
  const sorted = examZonesForYear(tests, 2026, "2027-01-11");
  deepEqual(names(sorted.winter.exams), ["First", "Same date", "Later", "Just missed", "Earlier", "Undated"]);
  deepEqual(names(sorted.completed.exams), ["Completed yesterday", "Completed earlier", "Completed without date"]);
  equal(tests[0].name, "Undated");
  const sameDateOrder = reorderExams(tests, "Same date", "First");
  deepEqual(names(examZonesForYear(sameDateOrder, 2026, "2027-01-11").winter.exams).slice(0, 2), ["Same date", "First"]);
  const nextDay = examZonesForYear(tests, 2026, "2027-01-15");
  deepEqual(names(nextDay.winter.exams).slice(0, 3), ["Later", "First", "Same date"]);
});

test("every Planning section applies the same date order", () => {
  const sections: [ExamZone, Partial<Exam>][] = [
    ["winter", { session: "winter" }],
    ["summer", { session: "summer" }],
    ["resit", { session: "resit" }],
    ["unscheduled", { session: null }],
    ["retake", { session: "resit", attempts: [{ id: "failed", date: "2027-01-02", grade: "17/30", outcome: "notPassed" }] }],
    ["completed", { completed: true }],
  ];
  const dates = [null, "2027-01-01", "2027-02-01", "2027-01-09", "2027-01-12"] as const;
  const exams = sections.flatMap(([section, fields]) => dates.map((examDate, index) =>
    exam(`${section}-${index}`, { ...fields, examDate })));
  const zones = examZonesForYear(exams, 2026, "2027-01-10");
  for (const [section] of sections) {
    deepEqual(zones[section].exams.map(({ examDate }) => examDate),
      ["2027-01-12", "2027-02-01", "2027-01-09", "2027-01-01", null], section);
  }
});

for (const gradeSystem of GRADE_SYSTEMS) {
  test(`sample exams use ${gradeSystem} when generated and regenerated`, () => {
    const today = "2027-01-02";
    for (const [preset, customCount, expectedCount] of [["few", 7, 5], ["many", 7, 24], ["custom", 7, 7]] as const) {
      const count = sampleExamCount(preset, customCount);
      const original = createSampleExams(today, 2026, DEFAULT_SESSION_MONTHS, count, gradeSystem);
      const regenerated = createSampleExams(today, 2026, DEFAULT_SESSION_MONTHS, count, gradeSystem, { previousExams: original });
      for (const exams of [original, regenerated]) {
        equal(exams.length, expectedCount);
        const { completed, gradeTrend } = examProgress(exams, gradeSystem);
        equal(gradeTrend.flatMap((point) => point.exams).length, completed);
      }
      regenerated.forEach((exam, index) => {
        const previous = original[index];
        equal(exam.id, previous.id);
        equal(exam.completed, previous.completed);
        notEqual(exam.credits, previous.credits);
        if (previous.examDate === null) equal(exam.examDate, null);
        else {
          ok(isExamDate(exam.examDate));
          notEqual(exam.examDate, previous.examDate);
          ok(exam.completed ? exam.examDate <= today : exam.examDate >= today);
        }
        if (exam.completed) notEqual(exam.grade, previous.grade);
        else equal(exam.grade, null);
        equal(exam.session, examSessionForDate(exam.examDate, DEFAULT_SESSION_MONTHS));
      });
    }
  });
}

test("sample exam placement uses the chosen periods for upcoming sittings", () => {
  const today = "2027-07-31";
  const months = { winter: [11], summer: [7], resit: [9] } as const;
  const automatic = createSampleExams(today, 2026, months, 24, "outOf30");
  const historicalOrUndated = ({ completed, examDate }: Exam) => completed || examDate === null;
  for (const placement of ["all", ...EXAM_SESSIONS] as const) {
    const exams = createSampleExams(today, 2026, months, 24, "outOf30", { placement });
    deepEqual(exams.filter(historicalOrUndated), automatic.filter(historicalOrUndated));
    const regenerated = createSampleExams(today, 2026, months, 24, "outOf30", { placement, previousExams: exams });
    for (const sample of [exams, regenerated]) {
      const upcoming = sample.filter((exam) => !historicalOrUndated(exam));
      deepEqual([...new Set(upcoming.map(({ session }) => session))], placement === "all" ? EXAM_SESSIONS : [placement]);
      for (const { examDate, session } of upcoming) {
        ok(examDate && examDate >= today && session);
        ok(months[session].some((month) => month === Number(examDate.slice(5, 7))));
      }
      equal(examDestination(sample[7]), "retake", "Scheduling the next sitting preserves the open retake");
    }
  }
});

test("switching the sample grade system refreshes grades and preserves the rest of the sample exams", () => {
  const exams = createSampleExams("2027-01-02", 2026, DEFAULT_SESSION_MONTHS, 5, "outOf30");
  exams[0] = { ...exams[0], name: "Renamed for testing", credits: 7 };
  const original: SampleExamSettings = { preset: "few", count: 12, placement: "byDate", gradeSystem: "outOf30", exams,
    dayNotes: { "2026-03-16": "Review the next chapter" } };
  const updated = sampleExamsForGradeSystem(original, "outOf15");
  equal(updated.dayNotes, original.dayNotes);
  equal(updated.gradeSystem, "outOf15");
  equal(updated.preset, original.preset);
  equal(updated.count, original.count);
  equal(sampleExamsForGradeSystem(updated, "outOf15"), updated);
  ok(updated.exams);
  deepEqual(updated.exams.map((exam, index) => ({ ...exam, grade: exams[index].grade })), exams);
  equal(exams[0].grade, "24/30");
  equal(updated.exams[2].grade, null);
  equal(examProgress(updated.exams, "outOf15").gradeTrend.length, 4);
});

test("generated exams show overlapping retakes and an open branch in the larger preset", () => {
  const today = "2027-01-02";
  for (const [count, openBranches] of [[5, 0], [24, 1]]) {
    const original = createSampleExams(today, 2026, DEFAULT_SESSION_MONTHS, count, "outOf30");
    const regenerated = createSampleExams(today, 2026, DEFAULT_SESSION_MONTHS, count, "outOf30", { previousExams: original });
    for (const exams of [original, regenerated]) {
      const { points, branches, laneCount } = examTimeline(exams);
      ok(laneCount >= 4, "At least three retake branches are open at the same time");
      equal(branches.filter(({ merged }) => merged).length, 3);
      equal(branches.filter(({ merged }) => !merged).length, openBranches);
      ok(branches.some(({ fork, latestFailure }) => latestFailure > fork), "A branch contains more than one failed attempt");
      for (const branch of branches) {
        const lastAttempt = points[branch.latestFailure].date;
        const endDate = points[branch.end].date;
        ok(lastAttempt && endDate && lastAttempt < endDate, "The next sitting comes after the last failed attempt");
      }
    }
  }
});

test("academic progress averages each grade scale and weights grades by exam credits", () => {
  const exams = [
    exam("Calculus", { completed: true, grade: "22/30", credits: 12 }),
    exam("Physics", { completed: true, grade: "30 e lode", credits: 6, academicYear: 2027 }),
    exam("Languages", { completed: true, grade: "A-" }),
    exam("Literature", { completed: true, grade: "B+" }),
    exam("History", { completed: true, grade: "85%", credits: 4 }),
    exam("Chemistry", { completed: true, grade: "90%" }),
    exam("Workshop", { completed: true, grade: "Pass", credits: 6 }),
    exam("Lab", { completed: true, credits: 2 }),
    exam("Design", { completed: true, grade: "9,5" }),
    exam("Reopened exam", { grade: "30/30", credits: 100 }),
  ];
  deepEqual(examProgress(exams), {
    completed: 9,
    averages: [
      { system: "free", value: 9.5 },
      { system: "outOf30", value: 26 },
      { system: "letter", value: 14.5 },
      { system: "percentage", value: 87.5 },
    ],
    weightedAverages: [
      { system: "outOf30", value: 74 / 3 },
      { system: "percentage", value: 85 },
    ],
    graduationBase: (74 / 3) * 110 / 30,
    gradeTrend: [],
  });
  deepEqual(examProgress([]), { completed: 0, averages: [], weightedAverages: [], graduationBase: null, gradeTrend: [] });
});

test("the grade trend accumulates dated credits and groups exams on the same day", () => {
  const { graduationBase, gradeTrend } = examProgress([
    exam("Physics", { completed: true, grade: "28/30", credits: 6, examDate: "2027-01-03" }),
    exam("Calculus", { completed: true, grade: "20/30", credits: 8, examDate: "2026-07-14" }),
    exam("Design", { completed: true, grade: "30L", credits: 2, examDate: "2027-01-03" }),
    exam("Undated", { completed: true, grade: "30/30", credits: 4 }),
    exam("No credits", { completed: true, grade: "18/30", examDate: "2027-01-10" }),
    exam("Other scale", { completed: true, grade: "95%", credits: 6, examDate: "2027-02-01" }),
    exam("Reopened", { grade: "30/30", credits: 6, examDate: "2027-03-01" }),
  ]);
  deepEqual(gradeTrend, [
    { date: "2026-07-14", value: 20, exams: [{ id: "Calculus", name: "Calculus", grade: "20/30" }] },
    { date: "2027-01-03", value: 24.25, exams: [
      { id: "Physics", name: "Physics", grade: "28/30" },
      { id: "Design", name: "Design", grade: "30L" },
    ] },
  ]);
  equal(graduationBase, 25.4 * 110 / 30);
});

test("the 15-point scale keeps its averages and trend separate from other grades", () => {
  const progress = examProgress([
    exam("Analysis", { completed: true, grade: "12/15", credits: 6, examDate: "2026-07-14" }),
    exam("Methods", { completed: true, grade: "15/15", credits: 3, examDate: "2026-08-03" }),
    exam("Practice", { completed: true, grade: "0/15", examDate: "2026-08-05" }),
    exam("History", { completed: true, grade: "24/30", credits: 6, examDate: "2026-08-03" }),
  ], "outOf15");
  deepEqual(progress.averages, [{ system: "outOf30", value: 24 }, { system: "outOf15", value: 9 }]);
  deepEqual(progress.weightedAverages, [{ system: "outOf30", value: 24 }, { system: "outOf15", value: 13 }]);
  deepEqual(progress.gradeTrend.map(({ date, value }) => [date, value]), [["2026-07-14", 12], ["2026-08-03", 13]]);
  equal(progress.graduationBase, 88);
});

test("the grade trend weights letter grades, percentages, and numeric free text separately", () => {
  const firstDay = "2026-07-14";
  const secondDay = "2026-08-03";
  const graded = (grade: string, credits: number, examDate: string | null = firstDay) =>
    exam(grade, { grade, credits, examDate, completed: true });
  const exams = [
    graded("C", 3), graded("B", 6, secondDay),
    graded("60%", 3), graded("90%", 6, secondDay),
    graded("-2,5", 3), graded("0,5", 6, secondDay),
    graded("Pass", 40), graded("0", 0), graded("A+", 6, null), graded("14/15", 8),
  ];
  const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
  for (const [system, expected] of [
    ["letter", [[firstDay, "C"], [secondDay, "B-"]]],
    ["percentage", [[firstDay, "60%"], [secondDay, "80%"]]],
    ["free", [[firstDay, "-2.5"], [secondDay, "-0.5"]]],
  ] as const) {
    const { gradeTrend } = examProgress(exams, system);
    deepEqual(gradeTrend.map(({ date, value }) => [date, formatGradeAverage(system, value, number)]), expected);
    ok(gradeTrend.every(({ exams }) => exams.length === 1));
  }
});

test("the exam roadmap groups exams with valid dates across academic years", () => {
  const byMonth = examRoadmap([
    exam("Calculus", { examDate: "2026-12-05" }),
    exam("Physics", { examDate: "2026-12-05", completed: true }),
    exam("Design", { examDate: "2028-02-29", academicYear: 2027 }),
    exam("Workshop", { completed: true }),
    exam("Date to correct", { examDate: "2026-02-31" }),
  ]);
  deepEqual(byMonth.get("2026-12")?.get("2026-12-05")?.map((entry) => [entry.name, entry.completed]),
    [["Calculus", false], ["Physics", true]]);
  equal(byMonth.get("2028-02")?.get("2028-02-29")?.[0]?.name, "Design");
  deepEqual([...byMonth.keys()], ["2026-12", "2028-02"]);
});

test("the exam calendar uses Monday-first weeks and navigates across calendar years", () => {
  const leapMonth = examCalendarWeeks("2028-02");
  deepEqual(leapMonth[0], [null, "2028-02-01", "2028-02-02", "2028-02-03", "2028-02-04", "2028-02-05", "2028-02-06"]);
  equal(leapMonth.flat().filter(Boolean).length, 29);
  equal(leapMonth.at(-1)?.[1], "2028-02-29");
  equal(examCalendarWeeks("2026-02").flat().filter(Boolean).length, 28);
  deepEqual(examCalendarWeeks("2026-02", "sunday")[0], [
    "2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04", "2026-02-05", "2026-02-06", "2026-02-07",
  ]);
  equal(adjacentExamMonth("2026-12", 1), "2027-01");
  equal(adjacentExamMonth("2027-01", -1), "2026-12");
  equal(adjacentExamMonth("0001-01", -1), null);
  equal(adjacentExamMonth("9999-12", 1), null);
});

test("exam dates select a session when exactly one configured period matches", () => {
  equal(examSessionForDate("2028-02-29", DEFAULT_SESSION_MONTHS), "winter");
  equal(examSessionForDate("2027-07-14", DEFAULT_SESSION_MONTHS), "summer");
  equal(examSessionForDate("2027-09-10", DEFAULT_SESSION_MONTHS), "resit");
  equal(examSessionForDate("2026-12-05", DEFAULT_SESSION_MONTHS), null);
  equal(examSessionForDate("2027-02-29", DEFAULT_SESSION_MONTHS), null);
  equal(examSessionForDate(null, DEFAULT_SESSION_MONTHS), null);
  const customMonths = { ...DEFAULT_SESSION_MONTHS, winter: [12, 1, 2, 6] } as const;
  equal(examSessionForDate("2026-12-05", customMonths), "winter");
  equal(examSessionForDate("2027-06-05", customMonths), null);
});

test("planning offers 2025–2026 alongside rolling, saved, and recorded years", () => {
  const exams = [
    exam("Before launch", { academicYear: 2024 }),
    exam("Current"),
    exam("Future", { academicYear: 2030 }),
  ];
  deepEqual(planningAcademicYears(2026, exams, 2032), [2032, 2030, 2027, 2026, 2025]);
  deepEqual(planningAcademicYears(2028, [], null), [2029, 2028, 2027, 2025]);
});

test("session workloads use only unfinished exams in the selected academic year", () => {
  const zones = examZonesForYear([
    exam("Calculus", { credits: 9 }),
    exam("Physics", { credits: 6 }),
    exam("Already passed", { credits: 20, completed: true }),
    exam("Other year", { credits: 20, academicYear: 2027 }),
    exam("No session", { credits: 20, session: null }),
    exam("Research project", { credits: 24, session: "summer" }),
    exam("Resit workload", { credits: 25, session: "resit" }),
  ], 2026, "2027-01-11");
  deepEqual(EXAM_SESSIONS.map((session) => zones[session].credits), [15, 24, 25]);
  deepEqual(zones.completed.exams.map(({ name }) => name), ["Already passed"]);
  deepEqual(zones.unscheduled.exams.map(({ name }) => name), ["No session"]);
});

test("credit systems set workload cutoffs at equivalent loads", () => {
  const cfu = examWorkloadLimits("CFU");
  deepEqual(examWorkloadLimits("ECTS"), cfu);
  deepEqual([0, 12, 15, 16, 24, 25].map((credits) => examWorkload(credits, cfu)),
    ["none", "light", "light", "moderate", "moderate", "heavy"]);
  const cats = examWorkloadLimits("CATS");
  deepEqual(cats, { lightMax: 30, moderateMax: 48 });
  deepEqual([30, 31, 48, 49].map((credits) => examWorkload(credits, cats)), ["light", "moderate", "moderate", "heavy"]);
  deepEqual([16, 25].map((credits) => examWorkload(credits, cats)), ["light", "light"]);
  deepEqual(examWorkloadLimits("US"), { lightMax: 7, moderateMax: 12 });
});

test("the grade parser follows the chosen scale and distinguishes empty input", () => {
  equal(acceptsExamGradeInput("28/30", "outOf30"), true);
  equal(acceptsExamGradeInput("30L", "outOf30"), false);
  equal(acceptsExamGradeInput("87,5 %", "percentage"), true);
  equal(acceptsExamGradeInput("5e1", "percentage"), false);
  equal(acceptsExamGradeInput(" b− ", "letter"), true);
  equal(acceptsExamGradeInput("B2", "letter"), false);
  equal(acceptsExamGradeInput("25 points", "free"), true);
  equal(parseExamGrade("  Pass  ", "free"), "Pass");
  equal(parseExamGrade("  ", "letter"), null);
  equal(parseExamGrade("28", "outOf30"), "28/30");
  equal(parseExamGrade("0/30", "outOf30"), "0/30");
  equal(parseExamGrade("30/30 e lode", "outOf30"), "30L");
  equal(parseExamGrade("31", "outOf30"), undefined);
  equal(parseExamGrade("28/100", "outOf30"), undefined);
  equal(parseExamGrade("12", "outOf15"), "12/15");
  equal(parseExamGrade("15 / 15", "outOf15"), "15/15");
  equal(parseExamGrade("0", "outOf15"), "0/15");
  equal(parseExamGrade("16", "outOf15"), undefined);
  equal(parseExamGrade("12/30", "outOf15"), undefined);
  equal(parseExamGrade(" a− ", "letter"), "A-");
  equal(parseExamGrade("G", "letter"), undefined);
  equal(parseExamGrade("87,5 %", "percentage"), "87.5%");
  equal(parseExamGrade("100", "percentage"), "100%");
  equal(parseExamGrade("100.01%", "percentage"), undefined);
  equal(parseExamGrade("87x", "percentage"), undefined);
  equal(examGradeBadge("22/30"), "22");
  equal(examGradeBadge("0/30"), "0");
  equal(examGradeBadge("13/15"), "13");
  equal(examGradeBadge("15 / 15"), "15");
  equal(examGradeBadge("0/15"), "0");
  equal(examGradeBadge("16/15"), "16/15");
  equal(examGradeBadge("30L"), "30L");
  equal(examGradeBadge("87.5%"), "87.5%");
  equal(examGradeBadge("A-"), "A-");
});

test("the grade slider selects only scores on each scale", () => {
  for (const system of ["outOf30", "outOf15", "letter", "percentage"] as const) {
    equal(examGradeRange(system, null).position, null);
    equal(examGradeRange(system, undefined).position, null);
  }
  equal(examGradeRange("outOf30", "0/30").position, 0);
  equal(examGradeRange("outOf30", "30L").position, 30);
  equal(examGradeFromPosition("outOf30", 0), "0/30");
  equal(examGradeFromPosition("outOf30", 22), "22/30");
  deepEqual(examGradeRange("outOf15", "0/15"), { system: "outOf15", max: 15, position: 0 });
  equal(examGradeFromPosition("outOf15", 15), "15/15");
  const letter = examGradeRange("letter", "B+");
  ok(letter.position !== null);
  equal(examGradeFromPosition("letter", letter.position), "B+");
  equal(examGradeFromPosition("letter", letter.position + 1), "A-");
  equal(examGradeFromPosition("letter", 0), "F-");
  equal(examGradeFromPosition("letter", letter.max), "A+");
  const percentage = examGradeRange("percentage", "87.5%");
  equal(percentage.position, 88);
  equal(percentage.max, 100);
  equal(parseExamGrade(examGradeFromPosition("percentage", 92), "percentage"), "92%");
});

test("the next exam uses local calendar days and skips completed, undated, and past exams", () => {
  const exams = [
    exam("Later", { examDate: "2026-10-28" }),
    exam("Passed today", { examDate: "2026-10-24", completed: true }),
    exam("No date"),
    exam("Yesterday", { examDate: "2026-10-23" }),
    exam("Upcoming", { examDate: "2026-10-26", session: "summer", credits: 8, academicYear: 2025 }),
  ];
  deepEqual(nextUpcomingExam(exams, "2026-10-24"), { name: "Upcoming", date: "2026-10-26", session: "summer", credits: 8, daysUntil: 2 });
  deepEqual(nextUpcomingExam(exams, "2026-10-26"), { name: "Upcoming", date: "2026-10-26", session: "summer", credits: 8, daysUntil: 0 });
  equal(nextUpcomingExam(exams, "2026-10-29"), null);
});
