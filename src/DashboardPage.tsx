import { memo, useMemo, type ReactNode } from "react";
import { interpolate } from "./chart.ts";
import { ExamRoadmap, type ExamRoadmapProps } from "./ExamRoadmap.tsx";
import { ExamHistory } from "./ExamHistory.tsx";
import { GradeTrendCard } from "./GradeTrendCard.tsx";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import { examProgress, formatGradeAverage, type GradeAverage } from "./planning.ts";
import { useAnimatedValue } from "./useAnimatedValue.ts";

type AcademicTotals = Pick<ReturnType<typeof examProgress>, "completed" | "averages" | "weightedAverages" | "graduationBase">;

function interpolateAcademicTotals(from: AcademicTotals, to: AcademicTotals, progress: number): AcademicTotals {
  const grades = (previous: readonly GradeAverage[], next: readonly GradeAverage[]) => next.map(({ system, value }) => ({
    system,
    value: interpolate(previous.find((grade) => grade.system === system)?.value ?? value, value, progress),
  }));
  return {
    completed: interpolate(from.completed, to.completed, progress),
    averages: grades(from.averages, to.averages),
    weightedAverages: grades(from.weightedAverages, to.weightedAverages),
    graduationBase: to.graduationBase === null ? null : interpolate(from.graduationBase ?? to.graduationBase, to.graduationBase, progress),
  };
}

function AcademicOverview({ totals, active, copy, showGraduationBase }: {
  totals: AcademicTotals; active: boolean; copy: Messages; showGraduationBase: boolean;
}) {
  const displayed = useAnimatedValue(totals, active, interpolateAcademicTotals);
  const number = useMemo(() => new Intl.NumberFormat(copy.locale, { maximumFractionDigits: 2 }), [copy.locale]);
  const showAverages = (values: readonly GradeAverage[], animated: readonly GradeAverage[], emptyMessage: string) => values.length === 0
    ? <span className="dashboard-empty">{emptyMessage}</span>
    : values.map(({ system, value }) => {
      const current = animated.find((grade) => grade.system === system)?.value ?? value;
      return <div className="dashboard-average" key={system}>
        <strong>{formatGradeAverage(system, current, number)}</strong>
        {totals.averages.length > 1 && <span>{system === "free" ? copy.dashboard.numericGrades : copy.planning.gradeSystemNames[system]}</span>}
      </div>;
    });

  return <section className="dashboard-overview" aria-labelledby="dashboard-title">
    <h2 id="dashboard-title">{copy.dashboard.title}</h2>
    <dl className="dashboard-metrics">
      <div>
        <dt><Icon name="graduation-cap" />{copy.dashboard.completedExams}</dt>
        <dd><strong data-testid="dashboard-completed">{number.format(Math.round(displayed.completed))}</strong></dd>
      </div>
      <div>
        <dt><Icon name="medal" />{copy.dashboard.averageGrade}</dt>
        <dd data-testid="dashboard-average">
          {showAverages(totals.averages, displayed.averages, copy.dashboard.noGrades)}
        </dd>
      </div>
      <div>
        <dt><Icon name="scale" />{copy.dashboard.weightedAverage}</dt>
        <dd data-testid="dashboard-weighted-average">
          {showAverages(totals.weightedAverages, displayed.weightedAverages, copy.dashboard.noWeightedGrades)}
        </dd>
      </div>
      {showGraduationBase && <div>
        <dt><Icon name="trophy" />{copy.dashboard.graduationBase}</dt>
        <dd data-testid="dashboard-graduation-base">
          {totals.graduationBase === null ? <span className="dashboard-empty">{copy.dashboard.noGraduationBase}</span>
            : <strong>{number.format(displayed.graduationBase ?? totals.graduationBase)}/110</strong>}
        </dd>
      </div>}
    </dl>
  </section>;
}

export const DashboardPage = memo(function DashboardPage({ exams, active, children, showGraduationBase, ...roadmapOptions }: ExamRoadmapProps & {
  children?: ReactNode; showGraduationBase: boolean;
}) {
  const copy = roadmapOptions.messages;
  const trendSystem = roadmapOptions.gradeSystem;
  const progress = useMemo(() => examProgress(exams, trendSystem), [exams, trendSystem]);
  return <div className="dashboard-page">
    {children}
    <AcademicOverview totals={progress} active={active} copy={copy} showGraduationBase={showGraduationBase} />
    <ExamRoadmap exams={exams} active={active} {...roadmapOptions} />
    <GradeTrendCard key={trendSystem} active={active} points={progress.gradeTrend} system={trendSystem}
      dateFormat={roadmapOptions.dateFormat} messages={copy} />
    <ExamHistory exams={exams} active={active} today={roadmapOptions.today} dateFormat={roadmapOptions.dateFormat} messages={copy} />
  </div>;
});
