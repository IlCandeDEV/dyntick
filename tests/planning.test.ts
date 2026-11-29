import { test } from "bun:test";
import { deepEqual, equal } from "node:assert/strict";
import { EXAM_SESSIONS, examWorkload, examWorkloadLimits, examZonesForYear, nextUpcomingExam, planningAcademicYears, type Exam } from "../src/planning.ts";

const exam = (name: string, fields: Partial<Exam> = {}): Exam => ({
  id: name, name, academicYear: 2026, session: "winter", credits: 0, examDate: null, completed: false, ...fields,
});

test("planning year choices include saved and recorded years from launch onward", () => {
  const exams = [
    exam("Before launch", { academicYear: 2025 }),
    exam("Current"),
    exam("Future", { academicYear: 2030 }),
  ];
  deepEqual(planningAcademicYears(2026, exams, 2032), [2032, 2030, 2027, 2026]);
  deepEqual(planningAcademicYears(2028, [], null), [2029, 2028, 2027]);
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
  ], 2026);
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
