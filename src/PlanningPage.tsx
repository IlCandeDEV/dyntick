import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ExamEditor, SESSION_ICONS, type ExamEditorDraft } from "./ExamEditor.tsx";
import { startExamDragPreview, type ExamDragPreview } from "./examDragPreview.ts";
import { Icon } from "./Icons.tsx";
import { PlanningBoard } from "./PlanningBoard.tsx";
import { PlanningSummary } from "./PlanningSummary.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { Messages } from "./i18n.ts";
import {
  examDestination, examGradeBadge, examZonesForYear, EXAM_SESSIONS, formatAcademicYear, formatExamDate,
  formatSessionMonths, isExamSession, reorderExams,
  type CreditSystem, type DateFormat, type Exam, type ExamAction, type ExamZone, type GradeSystem, type MonthLabel, type SessionMonths,
} from "./planning.ts";
import { newClientId } from "./protocol.ts";
import type { WeekStart } from "./week.ts";

type Drag = { examId: string; origin: ExamZone; destination?: ExamZone; targetId?: string; released?: true };
type MoveAction = Extract<ExamAction, { type: "exam.reorder" }> | {
  type: "exam.update"; id: string; patch: { session: Exam["session"] };
};
type ExamMove = { destination: ExamZone; action: MoveAction };

function dropTargetId(target: EventTarget): string | undefined {
  return target instanceof Element ? target.closest<HTMLElement>(".exam-tiles > li")?.dataset.examId : undefined;
}

function ExamGradeEmblem({ grade, label }: { grade: string; label: string }) {
  const badge = examGradeBadge(grade);
  return <span className="exam-tile-emblem exam-tile-grade" data-compact={badge.length > 2}
    data-honours={grade === "30L" || undefined} title={`${label} ${grade}`}>
    <span className="sr-only">{label} {grade}</span>
    <span className="button-label" aria-hidden="true">{badge}</span>
  </span>;
}

export const PlanningPage = memo(function PlanningPage({ exams, creditSystem, gradeSystem, sessionMonths, monthLabels, dateFormat, weekStart, today, currentYear, preferredYear, yearChoices,
  active, disabled, saving, status, copy: messages, onChange }: {
  exams: readonly Exam[];
  creditSystem: CreditSystem;
  gradeSystem: GradeSystem;
  sessionMonths: Readonly<SessionMonths>;
  monthLabels: readonly MonthLabel[];
  dateFormat: DateFormat;
  weekStart: WeekStart;
  today: string;
  currentYear: number;
  preferredYear: number | null;
  yearChoices: readonly number[];
  active: boolean;
  disabled: boolean;
  saving: boolean;
  status: string;
  copy: Messages;
  onChange: (action: ExamAction) => void | Promise<boolean>;
}) {
  const copy = messages.planning;
  const creditLabel = copy.creditSystemNames[creditSystem];
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [editor, setEditor] = useState<ExamEditorDraft | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pendingMove, setPendingMove] = useState<ExamMove | null>(null);
  const dragPreview = useRef<ExamDragPreview | null>(null);
  const sessionTimeline = useRef<HTMLOListElement>(null);
  const [completedOpen, setCompletedOpen] = useState(true);
  const [retakeOpen, setRetakeOpen] = useState(true);
  const year = editor?.exam.academicYear ?? selectedYear ?? preferredYear ?? currentYear;
  const years = useMemo(() => yearChoices.includes(year) ? yearChoices : [...yearChoices, year].sort((left, right) => right - left),
    [yearChoices, year]);
  const displayedExams = useMemo(() => {
    const action = pendingMove?.action;
    if (action?.type === "exam.reorder") return reorderExams(exams, action.id, action.beforeId);
    if (action?.type === "exam.update") return exams.map((exam) => exam.id === action.id ? { ...exam, ...action.patch } : exam);
    return exams;
  }, [exams, pendingMove]);
  const zones = useMemo(() => examZonesForYear(displayedExams, year, today), [displayedExams, year, today]);
  const editingLocked = disabled || pendingMove !== null;
  const currentExam = editor ? exams.find((exam) => exam.id === editor.exam.id) : undefined;
  const dragExamId = drag?.examId;
  const draggedExam = drag && !drag.released
    ? exams.find((exam) => exam.id === dragExamId && exam.academicYear === year && examDestination(exam) === drag.origin)
    : undefined;
  const clearDrag = useCallback(() => {
    dragPreview.current?.dispose();
    dragPreview.current = null;
    setDrag(null);
  }, []);
  const endDrag = useCallback(() => {
    if (!dragPreview.current?.released) clearDrag();
  }, [clearDrag]);
  const dismissEditor = () => {
    setEditor(null);
    if (!editor || !active) return;
    const cardId = `exam-card-${editor.exam.id}`;
    const destination = currentExam && examDestination(currentExam);
    const moved = destination && destination !== examDestination(editor.exam);
    if (moved && destination === "completed") setCompletedOpen(true);
    if (moved && destination === "retake") setRetakeOpen(true);
    requestAnimationFrame(() => {
      if (document.getElementById("panel-planning")?.inert || document.querySelector(".exam-editor[open]")) return;
      const target = document.getElementById(cardId) ?? document.getElementById("planning-add-exam");
      target?.focus({ preventScroll: !moved });
    });
  };

  useEffect(() => {
    if (!active) setEditor(null);
    if (!active || (dragExamId && !drag?.released && (disabled || !draggedExam))) clearDrag();
  }, [active, disabled, dragExamId, drag?.released, draggedExam, clearDrag]);
  useEffect(() => () => {
    dragPreview.current?.dispose();
    dragPreview.current = null;
  }, []);

  useEffect(() => {
    if (!pendingMove) return;
    const saved = exams.find((exam) => exam.id === pendingMove.action.id);
    const arrived = pendingMove.action.type === "exam.reorder"
      ? displayedExams === exams : saved && examDestination(saved) === pendingMove.destination;
    // Keep the displayed move until the authoritative snapshot renders it too.
    if (!saved || arrived) {
      setPendingMove((current) => current === pendingMove ? null : current);
    }
  }, [displayedExams, exams, pendingMove]);

  useLayoutEffect(() => {
    if (!drag?.released) return;
    const preview = dragPreview.current;
    const exam = displayedExams.find((item) => item.id === drag.examId);
    if (!active || !preview || !exam || exam.academicYear !== year) return clearDrag();
    const destination = examDestination(exam);
    const card = document.getElementById(`exam-card-${exam.id}`);
    if (destination !== drag.destination || !card || card.closest("[inert]")) return clearDrag();
    setDrag(null);
    preview.land(card, () => {
      if (dragPreview.current === preview) clearDrag();
    });
  }, [active, drag, displayedExams, year, clearDrag]);

  useEffect(() => setSelectedYear(null), [preferredYear]);

  useLayoutEffect(() => {
    const timeline = sessionTimeline.current;
    if (!active || !timeline) return;
    const sessions = [...timeline.querySelectorAll<HTMLLIElement>(":scope > li")];
    const arrows = sessions.flatMap((session) => [...session.querySelectorAll<SVGSVGElement>(".exam-session-connector")]);
    const alignArrows = () => {
      const centers = sessions.map((session) => {
        const box = session.querySelector<HTMLElement>(".exam-tiles, .exam-zone-empty");
        return box ? box.offsetTop + box.offsetHeight / 2 : 0;
      });
      arrows.forEach((arrow, index) => {
        const center = (centers[index] + centers[index + 1]) / 2;
        const position = `${center}px`;
        if (arrow.style.getPropertyValue("--exam-session-arrow-center") !== position) {
          arrow.style.setProperty("--exam-session-arrow-center", position);
        }
      });
    };
    const observer = new ResizeObserver(alignArrows);
    for (const session of sessions) {
      observer.observe(session);
      const header = session.querySelector(".exam-zone-header");
      if (header) observer.observe(header);
    }
    alignArrows();
    return () => observer.disconnect();
  }, [active]);

  function examZone(destination: ExamZone) {
    const session = isExamSession(destination) ? destination : null;
    const completed = destination === "completed";
    const retake = destination === "retake";
    const collapsible = completed || retake;
    const expanded = completed ? completedOpen : retakeOpen;
    const toggleExpanded = completed ? setCompletedOpen : setRetakeOpen;
    const contentId = collapsible ? `exam-zone-${destination}-content` : undefined;
    const title = completed ? copy.completed : retake ? messages.examAttempts.toRetake : session ? copy.sessions[session] : copy.unscheduled;
    const icon = completed ? "check" : retake ? "repeat" : session ? SESSION_ICONS[session] : "calendar-pending";
    const iconSize = session ? 28 : 24;
    const { exams: items, credits: totalCredits } = zones[destination];
    const reordering = drag?.origin === destination;
    const reorderTargetId = reordering && drag?.destination === destination ? drag.targetId : undefined;
    const reorderGroup = reordering && draggedExam ? items.filter((exam) => exam.examDate === draggedExam.examDate) : [];
    const planningDrag = drag?.origin !== "completed" && drag?.origin !== "retake";
    const canDrop = !editingLocked && Boolean(draggedExam) && (reordering
      ? reorderGroup.length > 1 && (!collapsible || expanded)
      : planningDrag && !collapsible);
    const showDropBorder = draggedExam ? canDrop : !editingLocked && !collapsible;
    const dateCounts = new Map<string | null, number>();
    if (collapsible) {
      for (const exam of items) dateCounts.set(exam.examDate, (dateCounts.get(exam.examDate) ?? 0) + 1);
    }
    const content = items.length > 0 ? <ul className="exam-tiles">
      {items.map((exam) => {
        const lastAttempt = retake ? exam.attempts?.at(-1) : undefined;
        const examDate = exam.examDate;
        const draggable = !collapsible || (dateCounts.get(examDate) ?? 0) > 1;
        return (
          <li key={exam.id} data-exam-id={exam.id}>
            <button type="button" id={`exam-card-${exam.id}`} className="exam-tile secondary-card" disabled={editingLocked} draggable={!editingLocked && draggable}
              data-dragging={exam.id === drag?.examId && reordering && !drag?.released}
              data-reorder-target={(exam.id === reorderTargetId && exam.id !== drag?.examId) || undefined}
              aria-haspopup="dialog"
              onClick={() => setEditor({ exam, creating: false, focusDate: retake && !examDate })}
              onDragStart={(event) => {
                event.dataTransfer.setData("text/plain", exam.id);
                event.dataTransfer.effectAllowed = "move";
                dragPreview.current?.dispose();
                dragPreview.current = startExamDragPreview(event.currentTarget, event.nativeEvent, endDrag);
                setDrag({ examId: exam.id, origin: destination });
              }} onDragEnd={endDrag}>
              {completed && exam.grade ? (
                <ExamGradeEmblem grade={exam.grade} label={copy.examGrade} />
              ) : (
                <span className="exam-tile-emblem"><Icon name={completed ? "check" : "book"} width="20" height="20" /></span>
              )}
              <span className="exam-tile-copy">
                <span className="exam-tile-title button-label" title={exam.name}>{exam.name}</span>
                <span className="exam-tile-credits button-label">{exam.credits} {creditLabel}</span>
                {!retake && examDate && <time className="exam-tile-date" dateTime={examDate}>
                  <Icon name="calendar" width="12" height="12" />
                  <span className="button-label">{formatExamDate(examDate, dateFormat)}</span>
                </time>}
              </span>
              <span className="exam-tile-actions">
                <Icon className="exam-tile-edit" name="pencil" width="22" height="22" strokeWidth={2.45} />
                {draggable && <Icon className="exam-tile-grip" name="grip" width="22" height="22" strokeWidth={3.6} />}
              </span>
              {lastAttempt && <span className="exam-retake-details">
                <span className="exam-retake-detail">
                  <span>{messages.examAttempts.lastAttempt}</span>
                  <strong className="exam-retake-grade">{lastAttempt.grade ?? messages.examAttempts.notPassed}</strong>
                </span>
                {examDate ? <span className="exam-retake-detail">
                  <span>{messages.examAttempts.nextSitting}</span>
                  <time dateTime={examDate}>{formatExamDate(examDate, dateFormat)}</time>
                </span> : <span className="exam-retake-schedule">
                  <Icon name="calendar" width="14" height="14" />
                  {messages.examAttempts.schedule}
                </span>}
              </span>}
            </button>
          </li>
        );
      })}
    </ul> : <p className="exam-zone-empty">
      {completed ? copy.noCompletedExams : session ? copy.noPlannedExams : copy.noUnscheduledExams}
    </p>;
    return (
      <section className="exam-zone" aria-labelledby={`exam-zone-${destination}`} data-exam-zone={destination}
        data-drop-available={showDropBorder} data-drop-ready={canDrop} data-drop-active={canDrop && drag?.destination === destination}
        onDragOver={(event) => {
          if (!canDrop || !drag) return;
          const targetId = reordering ? dropTargetId(event.target) : undefined;
          if (targetId && !reorderGroup.some(({ id }) => id === targetId)) {
            if (drag.destination === destination) setDrag({ ...drag, destination: undefined, targetId: undefined });
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (drag.destination !== destination || drag.targetId !== targetId) setDrag({ ...drag, destination, targetId });
        }}
        onDragLeave={(event) => {
          if (drag?.released || drag?.destination !== destination) return;
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          if (event.clientX > left && event.clientX < right && event.clientY > top && event.clientY < bottom) return;
          setDrag((current) => current?.destination === destination && !current.released
            ? { ...current, destination: undefined, targetId: undefined } : current);
        }}
        onDrop={(event: DragEvent<HTMLElement>) => {
          if (!canDrop || !drag || !draggedExam) return;
          event.preventDefault();
          if (event.dataTransfer.getData("text/plain") !== draggedExam.id) return clearDrag();
          let action: MoveAction;
          if (reordering) {
            const from = reorderGroup.findIndex(({ id }) => id === draggedExam.id);
            const target = dropTargetId(event.target);
            const to = reorderGroup.findIndex(({ id }) => id === target);
            if (target && to < 0) return clearDrag();
            const beforeId = to < 0 ? null : reorderGroup[to + Number(from < to)]?.id ?? null;
            if (reorderExams(exams, draggedExam.id, beforeId) === exams) return clearDrag();
            action = { type: "exam.reorder", id: draggedExam.id, beforeId };
          } else {
            action = { type: "exam.update", id: draggedExam.id, patch: { session } };
          }
          const preview = dragPreview.current;
          if (preview) {
            preview.release(event.nativeEvent);
            setDrag({ ...drag, destination, targetId: undefined, released: true });
          } else {
            clearDrag();
          }
          const move = { destination, action };
          setPendingMove(move);
          const update = onChange(action);
          const undoMove = () => {
            if (preview && dragPreview.current === preview) clearDrag();
            setPendingMove((current) => current === move ? null : current);
          };
          if (update) void update.then((saved) => {
            if (!saved) undoMove();
          }, undoMove);
        }}>
        <header className="exam-zone-header">
          {collapsible ? (
            <button type="button" className="exam-zone-icon" aria-label={title}
              aria-expanded={expanded} aria-controls={contentId} onClick={() => toggleExpanded((open) => !open)}>
              <Icon name={icon} width={iconSize} height={iconSize} />
            </button>
          ) : (
            <span className="exam-zone-icon"><Icon name={icon} width={iconSize} height={iconSize} /></span>
          )}
          <div>
            <h3 id={`exam-zone-${destination}`}>{title}</h3>
            {session && <p>{formatSessionMonths(sessionMonths[session], monthLabels)}</p>}
            {(session || collapsible) && (
              <p className="exam-zone-totals" data-testid="exam-zone-totals">
                <span>{copy.examCount(items.length)}</span><span>{totalCredits} {creditLabel}</span>
              </p>
            )}
          </div>
        </header>
        {collapsible ? (
          <div className="exam-zone-disclosure" id={contentId} inert={!expanded}>
            <div>{content}</div>
          </div>
        ) : content}
      </section>
    );
  }

  return <>
    <PlanningBoard active={active} year={year} zones={zones} landingExamId={drag?.released ? drag.examId : undefined}>
      <header className="planning-header">
        <div className="planning-intro">
          <h2 id="exam-session-title">{copy.examSession}</h2>
        </div>
        <div className="planning-controls">
          <SelectMenu label={copy.academicYear} icon="calendar" className="planning-year" isLabelHidden={false}
            value={String(year)} options={years.map((start) => ({ value: String(start), label: formatAcademicYear(start) }))}
            onChange={(value) => { if (value !== null) setSelectedYear(Number(value)); }} />
          <Button id="planning-add-exam" label={copy.addExam} variant="primary" className="save-button" aria-haspopup="dialog"
            icon={<Icon name="plus" width="17" height="17" />} isDisabled={editingLocked} onClick={() => {
              setSelectedYear(year);
              setEditor({ creating: true, exam: { id: newClientId(), name: "", academicYear: year, session: null, credits: 0, examDate: null, completed: false, grade: null } });
            }} />
        </div>
      </header>
      <ol ref={sessionTimeline} className="exam-timeline" role="list">
        {EXAM_SESSIONS.map((session, index) => {
          const next = EXAM_SESSIONS[index + 1];
          return <li key={session}>
            {examZone(session)}
            {next && <Icon name="arrow" className="exam-session-connector" width="52" height="52" strokeWidth={1.15} />}
          </li>;
        })}
      </ol>
      <div className="exam-extra-zones">
        {examZone("unscheduled")}
        {zones.retake.exams.length > 0 && examZone("retake")}
        {examZone("completed")}
      </div>
      <p className="study-card-note">
        <Icon name="info" width="16" height="16" />
        <span className="planning-pointer-hint">{copy.instructions}</span>
        <span className="planning-touch-hint">{copy.touchInstructions}</span>
      </p>
      {active && editor && <ExamEditor key={editor.exam.id} editor={editor} exams={exams} currentExam={currentExam}
        creditSystem={creditSystem} gradeSystem={gradeSystem} sessionMonths={sessionMonths} dateFormat={dateFormat} today={today} messages={messages} disabled={disabled}
        saving={saving} status={status} weekStart={weekStart} onChange={onChange} onDismiss={dismissEditor} />}
    </PlanningBoard>
    <PlanningSummary exams={displayedExams} zones={zones} today={today} creditSystem={creditSystem} dateFormat={dateFormat} messages={messages} />
  </>;
});
