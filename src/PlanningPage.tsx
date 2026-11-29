import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { localDayKey } from "./activity.ts";
import { ExamDatePicker } from "./ExamDatePicker.tsx";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { Icon, type IconName } from "./Icons.tsx";
import { PlanningSummary } from "./PlanningSummary.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { Messages } from "./i18n.ts";
import {
  examDestination, examZonesForYear, EXAM_SESSIONS, formatAcademicYear, formatExamDate, formatSessionMonths, MAX_EXAM_CREDITS, MAX_EXAM_NAME_LENGTH, isExamSession, parseExamDate,
  type CreditSystem, type DateFormat, type Exam, type ExamAction, type ExamPatch, type ExamSession, type ExamZone, type MonthLabel, type SessionMonths,
} from "./planning.ts";
import { newClientId } from "./protocol.ts";

type Editor = { exam: Exam; creating: boolean };
type Drag = { examId: string; destination?: ExamZone };

const SESSION_ICONS: Record<ExamSession, IconName> = { winter: "snow", summer: "waves", resit: "lifebuoy" };

function ExamEditor({ editor, currentExam, creditSystem, dateFormat, messages, today, disabled, status, onChange, onDismiss }: {
  editor: Editor;
  currentExam: Exam | undefined;
  creditSystem: CreditSystem;
  dateFormat: DateFormat;
  messages: Messages;
  today: string;
  disabled: boolean;
  status: string;
  onChange: (action: ExamAction) => void;
  onDismiss: () => void;
}) {
  const { exam, creating } = editor;
  const copy = messages.planning;
  const dialog = useRef<HTMLDialogElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const confirmQuestion = useRef<HTMLParagraphElement>(null);
  const [name, setName] = useState(exam.name);
  const [session, setSession] = useState(exam.session);
  const [completed, setCompleted] = useState(exam.completed ?? false);
  const [creditInput, setCreditInput] = useState(String(exam.credits));
  // Keep the order of an in-progress entry if Settings is edited on another device.
  const [inputFormat] = useState(dateFormat);
  const [dateInput, setDateInput] = useState(() => exam.examDate ? formatExamDate(exam.examDate, inputFormat) : "");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState<ExamPatch | null>(null);
  const trimmedName = name.trim();
  const nameEdited = creating || trimmedName !== exam.name;
  // Older titles can still be kept when only the session changes.
  const invalidName = !trimmedName || (nameEdited && trimmedName.length > MAX_EXAM_NAME_LENGTH);
  const credits = Number(creditInput);
  const invalidCredits = !creditInput || !Number.isInteger(credits) || credits < 0 || credits > MAX_EXAM_CREDITS;
  const examDate = parseExamDate(dateInput, inputFormat);
  const invalidDate = dateInput.trim() !== "" && examDate === null;
  const datePattern = messages.datePatterns[inputFormat];

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useLayoutEffect(() => {
    if (confirming) confirmQuestion.current?.focus();
  }, [confirming]);

  useEffect(() => {
    if (submitted && currentExam &&
      (submitted.name === undefined || submitted.name === currentExam.name) &&
      (submitted.session === undefined || submitted.session === currentExam.session) &&
      (submitted.credits === undefined || submitted.credits === currentExam.credits) &&
      (submitted.examDate === undefined || submitted.examDate === currentExam.examDate) &&
      (submitted.completed === undefined || submitted.completed === currentExam.completed)) onDismiss();
  }, [submitted, currentExam, onDismiss]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || invalidName || invalidCredits || invalidDate || confirming) return;
    if (creating) {
      onChange({ type: "exam.create", exam: { ...exam, name: trimmedName, session, credits, examDate, completed } });
      return;
    }
    // Only send the fields edited here, preserving other changes received while the dialog was open.
    const patch: ExamPatch = {};
    if (nameEdited && trimmedName !== currentExam?.name) patch.name = trimmedName;
    if (session !== exam.session && session !== currentExam?.session) patch.session = session;
    if (credits !== exam.credits && credits !== currentExam?.credits) patch.credits = credits;
    if (examDate !== (exam.examDate ?? null) && examDate !== currentExam?.examDate) patch.examDate = examDate;
    if (completed !== (exam.completed ?? false) && completed !== currentExam?.completed) patch.completed = completed;
    if (Object.keys(patch).length === 0) { onDismiss(); return; }
    setSubmitted(patch);
    onChange({ type: "exam.update", id: exam.id, patch });
  };

  const cancelRemove = () => {
    setConfirming(false);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>(".hold-action button")?.focus());
  };
  const removeExam = () => onChange({ type: "exam.delete", id: exam.id });

  return <>
    <dialog ref={dialog} className="exam-editor exam-edit-dialog" aria-labelledby="exam-editor-title" onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (confirming) cancelRemove();
      else onDismiss();
    }}>
      <header className="exam-editor-header">
        <span className="exam-editor-emblem"><Icon name={creating ? "plus" : "pencil"} width="20" height="20" /></span>
        <div>
          <h2 id="exam-editor-title">{creating ? copy.addExam : copy.editExam}</h2>
          <p>{formatAcademicYear(exam.academicYear)}</p>
        </div>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={disabled || confirming} hidden={confirming}>
          <label className="field">
            <span>{copy.examName}</span>
            <input type="text" name="examName" value={name} maxLength={MAX_EXAM_NAME_LENGTH} required
              autoFocus onChange={(event) => setName(event.currentTarget.value)} />
          </label>
          <div className="exam-editor-details">
            <SelectMenu label={copy.session} icon={session ? SESSION_ICONS[session] : "calendar-pending"}
              isLabelHidden={false} isDisabled={disabled || confirming}
              value={session ?? "unscheduled"} options={[
                { value: "unscheduled", label: copy.unscheduled },
                ...EXAM_SESSIONS.map((period) => ({ value: period, label: copy.sessions[period] })),
              ]} onChange={(value) => setSession(isExamSession(value) ? value : null)} />
            <div className="field">
              <label htmlFor="exam-editor-credits">{copy.examCredits} ({creditSystem})</label>
              <div className="number-field exam-credit-stepper">
                <Button label={copy.decreaseExamCredits} type="button" variant="secondary" size="lg" isIconOnly
                  className="secondary-icon-button exam-editor-icon-button" icon={<Icon name="minus" width="16" height="16" />}
                  isDisabled={disabled || invalidCredits || credits === 0} onClick={() => setCreditInput(String(credits - 1))} />
                <input id="exam-editor-credits" type="number" name="examCredits" inputMode="numeric"
                  min={0} max={MAX_EXAM_CREDITS} step={1} required
                  value={creditInput} onChange={(event) => setCreditInput(event.currentTarget.value)}
                  aria-invalid={invalidCredits || undefined} aria-describedby={invalidCredits ? "exam-credit-range" : undefined} />
                <Button label={copy.increaseExamCredits} type="button" variant="secondary" size="lg" isIconOnly
                  className="secondary-icon-button exam-editor-icon-button" icon={<Icon name="plus" width="16" height="16" />}
                  isDisabled={disabled || invalidCredits || credits === MAX_EXAM_CREDITS} onClick={() => setCreditInput(String(credits + 1))} />
              </div>
            </div>
          </div>
          {invalidCredits && <p id="exam-credit-range" className="field-hint">{copy.examCreditRange(MAX_EXAM_CREDITS)}</p>}
          <div className="exam-editor-date">
            <label className="field">
              <span>{copy.examDate}</span>
              <input ref={dateField} type="text" name="examDate" placeholder={datePattern} autoComplete="off" spellCheck={false}
                value={dateInput} onChange={(event) => setDateInput(event.currentTarget.value)}
                onBlur={() => { if (examDate) setDateInput(formatExamDate(examDate, inputFormat)); }}
                aria-invalid={invalidDate || undefined} aria-describedby={invalidDate ? "exam-date-hint" : undefined} />
            </label>
            <Button label={copy.openExamCalendar} type="button" variant="secondary" size="lg" isIconOnly aria-haspopup="dialog"
              icon={<Icon name="calendar" width="18" height="18" />}
              className="secondary-icon-button exam-editor-icon-button" onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setCalendarOpen(true);
              }} />
            <Button label={copy.clearExamDate} type="button" variant="secondary" size="lg" isIconOnly isDisabled={disabled || !dateInput}
              icon={<Icon name="close" width="18" height="18" />} className="secondary-icon-button exam-editor-icon-button" onClick={() => {
                setDateInput("");
                dateField.current?.focus();
              }} />
          </div>
          {invalidDate && <p id="exam-date-hint" className="field-hint">{copy.invalidExamDate(datePattern)}</p>}
          <div className="exam-editor-completion">
            <Switch label={copy.markExamCompleted} value={completed} onChange={setCompleted}
              labelPosition="start" labelSpacing="spread" width="100%" />
          </div>
        </fieldset>
        {confirming && <div className="exam-remove-confirmation">
          <p ref={confirmQuestion} tabIndex={-1}>{copy.confirmRemove}</p>
          <p>{exam.name}</p>
        </div>}
        <p className="exam-editor-status" role="status">{status}</p>
        <footer className="exam-editor-actions">
          {confirming ? <>
            <Button label={copy.back} type="button" variant="ghost" onClick={cancelRemove} />
            <Button label={copy.removeExam} type="button" variant="secondary" className="exam-remove-button"
              isDisabled={disabled} onClick={removeExam} />
          </> : <>
            {!creating && <HoldActionButton label={copy.holdToRemoveExam} className="exam-remove-button" disabled={disabled || calendarOpen}
              onHold={removeExam} onKeyboardActivate={() => setConfirming(true)} />}
            <Button label={copy.cancel} type="button" variant="ghost" onClick={onDismiss} />
            <Button label={creating ? copy.addExam : copy.saveExam} type="submit" variant="primary" className="save-button"
              isDisabled={disabled || invalidName || invalidCredits || invalidDate} />
          </>}
        </footer>
      </form>
    </dialog>
    {calendarOpen && <ExamDatePicker selected={examDate} today={today} copy={messages}
      onSelect={(date) => { setDateInput(formatExamDate(date, inputFormat)); setCalendarOpen(false); }}
      onDismiss={() => setCalendarOpen(false)} />}
  </>;
}

export function PlanningPage({ exams, creditSystem, sessionMonths, monthLabels, dateFormat, now, currentYear, preferredYear, yearChoices,
  active, disabled, status, copy: messages, onChange }: {
  exams: readonly Exam[];
  creditSystem: CreditSystem;
  sessionMonths: Readonly<SessionMonths>;
  monthLabels: readonly MonthLabel[];
  dateFormat: DateFormat;
  now: number;
  currentYear: number;
  preferredYear: number | null;
  yearChoices: readonly number[];
  active: boolean;
  disabled: boolean;
  status: string;
  copy: Messages;
  onChange: (action: ExamAction) => void;
}) {
  const copy = messages.planning;
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const today = localDayKey(new Date(now));
  const year = editor?.exam.academicYear ?? selectedYear ?? preferredYear ?? currentYear;
  const years = useMemo(() => yearChoices.includes(year) ? yearChoices : [...yearChoices, year].sort((left, right) => right - left),
    [yearChoices, year]);
  const zones = useMemo(() => examZonesForYear(exams, year), [exams, year]);
  const currentExam = editor ? exams.find((exam) => exam.id === editor.exam.id) : undefined;
  const draggedExam = drag ? exams.find((exam) => exam.id === drag.examId && exam.academicYear === year) : undefined;
  const editorFinished = editor && editor.creating === Boolean(currentExam);

  const dismissEditor = () => {
    setEditor(null);
    if (!editor || !active) return;
    const cardId = `exam-card-${editor.exam.id}`;
    const completionChanged = currentExam && Boolean(currentExam.completed) !== Boolean(editor.exam.completed);
    requestAnimationFrame(() => {
      if (document.getElementById("panel-planning")?.inert || document.querySelector(".exam-editor[open]")) return;
      const target = document.getElementById(cardId) ?? document.getElementById("planning-add-exam");
      target?.focus({ preventScroll: !completionChanged });
    });
  };

  useEffect(() => {
    if (!active) { setEditor(null); setDrag(null); }
  }, [active]);

  useEffect(() => setSelectedYear(null), [preferredYear]);

  useEffect(() => {
    if (editorFinished) dismissEditor();
  }, [editorFinished]);

  function examZone(destination: ExamZone) {
    const session = isExamSession(destination) ? destination : null;
    const completed = destination === "completed";
    const title = completed ? copy.completed : session ? copy.sessions[session] : copy.unscheduled;
    const icon = completed ? "check" : session ? SESSION_ICONS[session] : "calendar-pending";
    const iconSize = session ? 28 : 19;
    const { exams: items, credits: totalCredits } = zones[destination];
    const canDrop = !disabled && draggedExam && examDestination(draggedExam) !== destination;
    return (
      <section className="exam-zone" aria-labelledby={`exam-zone-${destination}`} data-exam-zone={destination}
        data-drop-ready={!!canDrop} data-drop-active={!!canDrop && drag?.destination === destination}
        onDragOver={(event) => {
          if (!canDrop) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          if (drag?.destination !== destination) setDrag({ examId: draggedExam.id, destination });
        }}
        onDragLeave={(event) => {
          if (drag && drag.destination === destination && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
            setDrag({ examId: drag.examId });
          }
        }}
        onDrop={(event: DragEvent<HTMLElement>) => {
          if (!canDrop) return;
          event.preventDefault();
          setDrag(null);
          if (event.dataTransfer.getData("text/plain") === draggedExam.id) {
            const patch = completed ? { completed: true } : { session, ...(draggedExam.completed ? { completed: false } : {}) };
            onChange({ type: "exam.update", id: draggedExam.id, patch });
          }
        }}>
        <header className="exam-zone-header">
          <span className="exam-zone-icon">
            <Icon name={icon} width={iconSize} height={iconSize} />
          </span>
          <div>
            <h3 id={`exam-zone-${destination}`}>{title}</h3>
            {session && <p>{formatSessionMonths(sessionMonths[session], monthLabels)}</p>}
            {(session || completed) && (
              <p className="exam-zone-totals" data-testid="exam-zone-totals">
                <span>{copy.examCount(items.length)}</span><span>{totalCredits} {creditSystem}</span>
              </p>
            )}
          </div>
        </header>
        {items.length > 0 ? <ul className="exam-tiles">
          {items.map((exam) => <li key={exam.id}>
            <button type="button" id={`exam-card-${exam.id}`} className="exam-tile secondary-card" disabled={disabled} draggable={!disabled}
              data-dragging={exam.id === drag?.examId} aria-haspopup="dialog"
              onClick={() => setEditor({ exam, creating: false })}
              onDragStart={(event) => {
                event.dataTransfer.setData("text/plain", exam.id);
                event.dataTransfer.effectAllowed = "move";
                setDrag({ examId: exam.id });
              }} onDragEnd={() => setDrag(null)}>
              <span className="exam-tile-emblem"><Icon name={completed ? "check" : "book"} width="17" height="17" /></span>
              <span className="exam-tile-copy">
                <span className="exam-tile-title button-label">{exam.name}</span>
                <span className="exam-tile-credits button-label">{exam.credits} {creditSystem}</span>
                {exam.examDate && <time className="exam-tile-date" dateTime={exam.examDate}>
                  <Icon name="calendar" width="12" height="12" />
                  <span className="button-label">{formatExamDate(exam.examDate, dateFormat)}</span>
                </time>}
              </span>
              <span className="exam-tile-actions">
                <Icon className="exam-tile-edit" name="pencil" width="18" height="18" strokeWidth={2.45} />
                <Icon className="exam-tile-grip" name="grip" width="17" height="17" strokeWidth={3.6} />
              </span>
            </button>
          </li>)}
        </ul> : <p className="exam-zone-empty">{completed ? copy.noCompletedExams : session ? copy.noPlannedExams : copy.noUnscheduledExams}</p>}
      </section>
    );
  }

  return <>
    <section className="planning-page" aria-labelledby="exam-session-title">
      <header className="planning-header">
        <div className="planning-intro">
          <h2 id="exam-session-title">{copy.examSession}</h2>
          <p className="study-card-note">
            <Icon name="info" width="16" height="16" />
            <span className="planning-pointer-hint">{copy.instructions}</span>
            <span className="planning-touch-hint">{copy.touchInstructions}</span>
          </p>
        </div>
        <div className="planning-controls">
          <SelectMenu label={copy.academicYear} icon="calendar" className="planning-year" isLabelHidden={false}
            value={String(year)} options={years.map((start) => ({ value: String(start), label: formatAcademicYear(start) }))}
            onChange={(value) => { if (value !== null) setSelectedYear(Number(value)); }} />
          <Button id="planning-add-exam" label={copy.addExam} variant="primary" className="save-button" aria-haspopup="dialog"
            icon={<Icon name="plus" width="17" height="17" />} isDisabled={disabled} onClick={() => {
              setSelectedYear(year);
              setEditor({ creating: true, exam: { id: newClientId(), name: "", academicYear: year, session: null, credits: 0, examDate: null, completed: false } });
            }} />
        </div>
      </header>
      <ol className="exam-timeline" role="list">
        {EXAM_SESSIONS.map((session) => <li key={session}>{examZone(session)}</li>)}
      </ol>
      <div className="exam-extra-zones">
        {examZone("unscheduled")}
        {examZone("completed")}
      </div>
      {active && editor && !editorFinished && <ExamEditor key={editor.exam.id} editor={editor} currentExam={currentExam}
        creditSystem={creditSystem} dateFormat={dateFormat} today={today} messages={messages} disabled={disabled}
        status={status} onChange={onChange} onDismiss={dismissEditor} />}
    </section>
    <PlanningSummary exams={exams} zones={zones} today={today} creditSystem={creditSystem} dateFormat={dateFormat} messages={messages} />
  </>;
}
