import { useId, useMemo, useState } from "react";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import {
  EXAM_SESSIONS, examWorkload, examWorkloadLimits, formatExamDate, nextUpcomingExam,
  type CreditSystem, type DateFormat, type Exam, type ExamZones,
} from "./planning.ts";

export function PlanningSummary({ exams, zones, today, creditSystem, dateFormat, messages }: {
  exams: readonly Exam[];
  zones: ExamZones;
  today: string;
  creditSystem: CreditSystem;
  dateFormat: DateFormat;
  messages: Messages;
}) {
  const copy = messages.planning;
  const creditLabel = copy.creditSystemNames[creditSystem];
  const rangesId = useId();
  const [rangesOpen, setRangesOpen] = useState(false);
  const limits = examWorkloadLimits(creditSystem);
  const next = useMemo(() => nextUpcomingExam(exams, today), [exams, today]);
  const number = useMemo(() => new Intl.NumberFormat(messages.locale), [messages.locale]);
  const { lightMax, moderateMax } = limits;
  const ranges = [
    ["none", number.format(0)],
    ["light", `${number.format(1)}–${number.format(lightMax)}`],
    ["moderate", `${number.format(lightMax + 1)}–${number.format(moderateMax)}`],
    ["heavy", `${number.format(moderateMax + 1)}+`],
  ] as const;

  return (
    <div className="planning-summary-cards">
      <section className="planning-summary-card secondary-card" aria-labelledby="session-workload-title">
        <h2 id="session-workload-title">{copy.sessionWorkload}</h2>
        <dl className="exam-workloads">
          {EXAM_SESSIONS.map((session) => {
            const credits = zones[session].credits + zones.retake.exams.reduce((total, exam) =>
              total + (exam.session === session ? exam.credits : 0), 0);
            const workload = examWorkload(credits, limits);
            return (
              <div key={session}>
                <dt>{copy.sessions[session]}</dt>
                <dd>
                  <strong>{number.format(credits)} <span>{creditLabel}</span></strong>
                  <span className="exam-workload-status" data-workload={workload}>{copy.workloadLevels[workload]}</span>
                </dd>
              </div>
            );
          })}
        </dl>
        <footer className="workload-footer">
          <p className="study-card-note">
            <Icon name="info" width="16" height="16" /><span>{copy.workloadNote}</span>
          </p>
          <button type="button" className="range-legend-trigger workload-legend-trigger"
            aria-expanded={rangesOpen} aria-controls={rangesId} onClick={() => setRangesOpen((open) => !open)}>
            <span className="button-label">{copy.workloadLegend}</span>
            {ranges.map(([level]) =>
              <span key={level} className="exam-workload-swatch" data-workload={level} aria-hidden="true" />)}
          </button>
          <div id={rangesId} className="range-legend-panel workload-legend-panel" role="region" aria-label={copy.workloadLegend}
            hidden={!rangesOpen} tabIndex={0}>
            <ul role="list">
              {ranges.map(([level, range]) => <li key={level}>
                <span className="exam-workload-status" data-workload={level}>{copy.workloadLevels[level]}</span>
                <span>{range} {creditLabel}</span>
              </li>)}
            </ul>
          </div>
        </footer>
      </section>
      <section className="planning-summary-card secondary-card" aria-labelledby="upcoming-exam-title">
        <h2 id="upcoming-exam-title">{copy.upcomingExam}</h2>
        {next ? <div className="next-exam-details">
          <div className="next-exam-timing">
            <strong className="next-exam-countdown">{next.daysUntil === 0 ? copy.examToday : copy.daysUntilExam(number.format(next.daysUntil), next.daysUntil)}</strong>
            <time dateTime={next.date}><Icon name="calendar" width="14" height="14" />{formatExamDate(next.date, dateFormat)}</time>
          </div>
          <p className="next-exam-name">{next.name}</p>
          <dl className="next-exam-meta">
            <div>
              <dt>{copy.session}</dt>
              <dd>{next.session ? copy.sessions[next.session] : copy.unscheduled}</dd>
            </div>
            <div>
              <dt>{copy.examCredits}</dt>
              <dd>{number.format(next.credits)} {creditLabel}</dd>
            </div>
          </dl>
        </div> : <p className="next-exam-empty">{copy.noUpcomingExams}</p>}
      </section>
    </div>
  );
}
