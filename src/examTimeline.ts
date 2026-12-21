import { examHistory, type Exam, type ExamOutcome } from "./planning.ts";

type ExamEvent = {
  exam: Exam;
  key: string;
  date: string | null;
  orderDate: string | null;
  grade: string | null;
  outcome: ExamOutcome | "scheduled" | "unscheduled";
};
type Branch = {
  examId: string;
  lane: number;
  fork: number;
  latestFailure: number;
  end: number;
  merged: boolean;
};

function eventsForExam(exam: Exam): ExamEvent[] {
  const history = examHistory(exam);
  let latestDate = "";
  const events: ExamEvent[] = history.map((attempt, index) => {
    // Keep an older completed record on the far side of the attempts it resolves.
    if (attempt.date > latestDate) latestDate = attempt.date;
    return {
      exam, key: `${exam.id}:attempt:${index}`, date: attempt.date, orderDate: latestDate, grade: attempt.grade, outcome: attempt.outcome,
    };
  });
  const latest = history.at(-1);
  if (exam.completed) {
    if (latest?.outcome !== "passed") {
      events.push({ exam, key: `${exam.id}:completed`, date: null, orderDate: null, grade: exam.grade, outcome: "passed" });
    }
  } else {
    const { examDate } = exam;
    const orderDate = examDate && examDate < latestDate ? latestDate : examDate;
    events.push({ exam, key: `${exam.id}:planned`, date: examDate, orderDate, grade: null, outcome: examDate ? "scheduled" : "unscheduled" });
  }
  return events;
}

export function examTimeline(exams: readonly Exam[]) {
  const events = exams.flatMap(eventsForExam).sort((left, right) => {
    if (left.orderDate === right.orderDate) return 0;
    if (left.orderDate === null) return 1;
    if (right.orderDate === null) return -1;
    return left.orderDate < right.orderDate ? -1 : 1;
  });
  const branches: Branch[] = [];
  const active = new Map<string, Branch>();
  const usedLanes = new Set<number>();
  let laneCount = 1;

  const points = events.map((event, column) => {
    const { exam, outcome } = event;
    const branch = active.get(exam.id);
    if (outcome === "notPassed") {
      if (branch) {
        branch.latestFailure = column;
        return { ...event, column, lane: branch.lane, phase: "branch" };
      }
      let lane = 1;
      while (usedLanes.has(lane)) lane++;
      const fork = { examId: exam.id, lane, fork: column, latestFailure: column, end: column, merged: false };
      branches.push(fork);
      active.set(exam.id, fork);
      usedLanes.add(lane);
      laneCount = Math.max(laneCount, lane + 1);
      return { ...event, column, lane, phase: "fork" };
    }
    if (branch) {
      branch.end = column;
      branch.merged = outcome === "passed";
      active.delete(exam.id);
      usedLanes.delete(branch.lane);
      return { ...event, column, lane: branch.lane, phase: branch.merged ? "retake-passed" : "pending" };
    }
    return { ...event, column, lane: 0, phase: outcome === "passed" ? "main" : "pending" };
  });
  return { points, branches, laneCount };
}
