import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { ExamDatePicker } from "./ExamDatePicker.tsx";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { Icon, type IconName } from "./Icons.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { Messages } from "./i18n.ts";
import {
  acceptsExamGradeInput, examGradeFromPosition, examGradeRange, examSessionForDate, EXAM_SESSIONS, formatAcademicYear, formatExamDate, isExamSession,
  isPointGradeSystem, MAX_EXAM_CREDITS, MAX_EXAM_GRADE_LENGTH, MAX_EXAM_NAME_LENGTH, NO_GRADE_POSITION, parseExamDate, parseExamGrade,
  type CreditSystem, type DateFormat, type Exam, type ExamAction, type ExamPatch, type ExamSession, type GradeSystem, type SessionMonths,
} from "./planning.ts";
import { useSwitchFeedback } from "./useSwitchFeedback.ts";
import type { WeekStart } from "./week.ts";

export type ExamEditorDraft = { exam: Exam; creating: boolean };
export type ExamEditorOptions = {
  creditSystem: CreditSystem;
  gradeSystem: GradeSystem;
  sessionMonths: Readonly<SessionMonths>;
  dateFormat: DateFormat;
  weekStart: WeekStart;
  messages: Messages;
  today: string;
  disabled: boolean;
  saving: boolean;
  status: string;
  onChange: (action: ExamAction) => void;
};

export const SESSION_ICONS: Record<ExamSession, IconName> = { winter: "snow", summer: "waves", resit: "lifebuoy" };

function gradeRangePercent(position: number, max: number): string {
  return `${100 * (position - NO_GRADE_POSITION) / (max - NO_GRADE_POSITION)}%`;
}

export function ExamEditor({ editor, exams, currentExam, creditSystem, gradeSystem, sessionMonths, dateFormat, messages, today, weekStart, disabled: unavailable, saving, status, onChange, onDismiss }: ExamEditorOptions & {
  editor: ExamEditorDraft;
  exams: readonly Exam[];
  currentExam: Exam | undefined;
  onDismiss: () => void;
}) {
  const { exam, creating } = editor;
  const copy = messages.planning;
  const creditLabel = creditSystem === "US" ? copy.creditSystemNames.US : `${copy.examCredits} (${copy.creditSystemNames[creditSystem]})`;
  const dialog = useRef<HTMLDialogElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const confirmQuestion = useRef<HTMLParagraphElement>(null);
  const honoursLabel = useRef<HTMLLabelElement>(null);
  const honoursInput = useRef<HTMLInputElement>(null);
  const gradeTrack = useRef<HTMLDivElement>(null);
  const completionFeedback = useSwitchFeedback();
  const [name, setName] = useState(exam.name);
  const [sessionChoice, setSessionChoice] = useState({ session: exam.session, date: exam.examDate });
  const [completed, setCompleted] = useState(exam.completed ?? false);
  const [gradeInput, setGradeInput] = useState(exam.grade ?? "");
  const [gradePreview, setGradePreview] = useState<number | null>(null);
  const [editingGrade, setEditingGrade] = useState(false);
  const [creditInput, setCreditInput] = useState(String(exam.credits));
  // Keep the formats of in-progress entries if Settings is edited on another device.
  const [inputFormat] = useState(dateFormat);
  const [inputGradeSystem] = useState(gradeSystem);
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
  const sharedDate = examDate !== null && exams.some((other) => other.id !== exam.id && other.examDate === examDate);
  // Keep the saved or manually selected session until a new date points to a single period.
  const matchedSession = examDate !== sessionChoice.date ? examSessionForDate(examDate, sessionMonths) : null;
  const session = matchedSession ?? sessionChoice.session;
  const originalGrade = exam.grade ?? null;
  const enteredGrade = parseExamGrade(gradeInput, inputGradeSystem);
  const gradeRange = inputGradeSystem === "free" ? null : examGradeRange(inputGradeSystem, enteredGrade);
  const tickCount = gradeRange ? gradeRange.max - NO_GRADE_POSITION + 1 : 0;
  const gradeTicks = useMemo(() => Array.from({ length: tickCount }, (_, index) => <span key={index} />), [tickCount]);
  const gradeRangeStyle = gradeRange ? {
    "--grade-range-fill": gradeRangePercent(gradeRange.position, gradeRange.max),
    "--grade-range-preview": gradePreview === null ? undefined : gradeRangePercent(gradePreview, gradeRange.max),
  } as CSSProperties : undefined;
  const previewGrade = gradeRange && gradePreview !== null
    ? parseExamGrade(examGradeFromPosition(gradeRange.system, gradePreview), gradeRange.system) : null;
  const withHonours = inputGradeSystem === "outOf30" && enteredGrade === "30L";
  const pointScale = isPointGradeSystem(inputGradeSystem);
  const shownGrade = withHonours ? "30/30" : pointScale && !editingGrade ? enteredGrade ?? gradeInput : gradeInput;
  const hasHonoursControl = completed && inputGradeSystem === "outOf30";
  const canAwardHonours = hasHonoursControl && (withHonours || enteredGrade === "30/30");
  const honoursLetters = Array.from(copy.examGradeHonours);
  const grade = completed && gradeInput.trim() !== (originalGrade ?? "") ? enteredGrade : originalGrade;
  const invalidGrade = grade === undefined;
  const datePattern = messages.datePatterns[inputFormat];
  const dismiss = useCallback(() => closeDialog(dialog.current, onDismiss), [onDismiss]);
  const savedEdit = submitted && currentExam &&
    (submitted.name === undefined || submitted.name === currentExam.name) &&
    (submitted.session === undefined || submitted.session === currentExam.session) &&
    (submitted.credits === undefined || submitted.credits === currentExam.credits) &&
    (submitted.examDate === undefined || submitted.examDate === currentExam.examDate) &&
    (submitted.completed === undefined || submitted.completed === currentExam.completed) &&
    (submitted.grade === undefined || submitted.grade === (currentExam.grade ?? null));
  const shouldDismiss = creating === Boolean(currentExam) || Boolean(savedEdit);
  const disabled = unavailable || shouldDismiss;

  const previewGradeAtPointer = (event: PointerEvent<HTMLInputElement>) => {
    if (event.pointerType === "touch") {
      setGradePreview(null);
      return;
    }
    if (!gradeRange || !gradeTrack.current) return;
    // The thumb travels between the inset ends of the visible track.
    const { left, width } = gradeTrack.current.getBoundingClientRect();
    if (width <= 0) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - left) / width));
    setGradePreview(NO_GRADE_POSITION + Math.round(fraction * (gradeRange.max - NO_GRADE_POSITION)));
  };

  useLayoutEffect(() => {
    const element = dialog.current;
    openDialog(element);
    return () => element?.close();
  }, []);

  useLayoutEffect(() => {
    if (confirming) confirmQuestion.current?.focus();
  }, [confirming]);

  useLayoutEffect(() => {
    // Keep the animated label linked to the input ID generated by Astryx.
    if (honoursLabel.current && honoursInput.current) {
      honoursLabel.current.htmlFor = honoursInput.current.id;
    }
  }, [hasHonoursControl]);

  useLayoutEffect(() => {
    if (shouldDismiss) dismiss();
  }, [shouldDismiss, dismiss]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || invalidName || invalidCredits || invalidDate || grade === undefined || confirming) return;
    if (creating) {
      onChange({ type: "exam.create", exam: { ...exam, name: trimmedName, session, credits, examDate, completed, grade: completed ? grade : null } });
      return;
    }
    // Only send the fields edited here, preserving other changes received while the dialog was open.
    const patch: ExamPatch = {};
    if (nameEdited && trimmedName !== currentExam?.name) patch.name = trimmedName;
    if ((matchedSession || session !== exam.session) && session !== currentExam?.session) patch.session = session;
    if (credits !== exam.credits && credits !== currentExam?.credits) patch.credits = credits;
    if (examDate !== (exam.examDate ?? null) && examDate !== currentExam?.examDate) patch.examDate = examDate;
    if (completed !== (exam.completed ?? false) && completed !== currentExam?.completed) patch.completed = completed;
    if (completed && grade !== originalGrade && grade !== (currentExam?.grade ?? null)) patch.grade = grade;
    if (Object.keys(patch).length === 0) { dismiss(); return; }
    setSubmitted(patch);
    onChange({ type: "exam.update", id: exam.id, patch });
  };

  const cancelRemove = () => {
    setConfirming(false);
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>(".hold-action button")?.focus());
  };
  const removeExam = () => onChange({ type: "exam.delete", id: exam.id });

  return <>
    <dialog ref={dialog} className="exam-editor exam-edit-dialog" data-saving={saving || shouldDismiss} aria-labelledby="exam-editor-title" onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (event.currentTarget.hasAttribute("data-closing")) return;
      if (confirming) cancelRemove();
      else dismiss();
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
              ]} onChange={(value) => setSessionChoice({ session: isExamSession(value) ? value : null, date: examDate })} />
            <div className="field">
              <label htmlFor="exam-editor-credits">{creditLabel}</label>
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
                aria-invalid={invalidDate || undefined}
                aria-describedby={invalidDate ? "exam-date-hint" : sharedDate ? "exam-date-warning" : undefined} />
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
          <p id="exam-date-warning" className={sharedDate ? "exam-date-warning" : "sr-only"} role="status">
            {sharedDate && messages.examRoadmap.sharedDate}
          </p>
          <div ref={completionFeedback.ref} className="exam-editor-completion">
            <Switch label={copy.markExamCompleted} value={completed} onChange={(value) => {
              completionFeedback.cancel();
              setCompleted(value);
            }}
              labelPosition="start" labelSpacing="spread" width="100%" />
          </div>
          <div className="field exam-editor-grade" {...completionFeedback.lockedControlProps(!completed && !disabled)}>
            <div className="exam-editor-grade-heading">
              <label htmlFor="exam-editor-grade-input">{copy.examGrade}</label>
              {hasHonoursControl && <div className="exam-editor-honours" data-available={canAwardHonours} inert={!canAwardHonours}
                style={{ "--honours-last-letter": honoursLetters.length - 1 } as CSSProperties}>
                <label ref={honoursLabel} id="exam-editor-honours-label" className="exam-editor-honours-label">
                  <span className="sr-only">{copy.examGradeHonours}</span>
                  <span aria-hidden="true">
                    {honoursLetters.map((letter, index) => letter === " " ? " " : (
                      <span key={index} className="exam-editor-honours-letter" style={{ "--letter-index": index } as CSSProperties}>{letter}</span>
                    ))}
                  </span>
                </label>
                <Switch ref={honoursInput} label={copy.examGradeHonours} isLabelHidden value={withHonours}
                  aria-labelledby="exam-editor-honours-label" className="exam-editor-honours-switch"
                  onChange={(value) => setGradeInput(value ? "30L" : "30/30")} />
              </div>}
            </div>
            <div className="exam-editor-grade-row">
              <input id="exam-editor-grade-input" type="text" name="examGrade" maxLength={MAX_EXAM_GRADE_LENGTH}
                placeholder={copy.examGradeExamples[inputGradeSystem]}
                inputMode={pointScale ? "numeric" : inputGradeSystem === "percentage" ? "decimal" : undefined}
                autoComplete="off" spellCheck={false} value={shownGrade} disabled={!completed}
                aria-invalid={invalidGrade || undefined} aria-describedby={invalidGrade ? "exam-grade-hint" : undefined}
                onFocus={() => setEditingGrade(true)} onBlur={() => setEditingGrade(false)}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  // A grade entered under another system can still be erased a character at a time.
                  const deleting = (event.nativeEvent as InputEvent).inputType?.startsWith("delete");
                  if (deleting || acceptsExamGradeInput(next, inputGradeSystem)) setGradeInput(next);
                }} />
              {gradeRange && <div className="exam-grade-range" style={gradeRangeStyle}>
                <input type="range" min={NO_GRADE_POSITION} max={gradeRange.max} step={1} value={gradeRange.position}
                  disabled={!completed} aria-label={copy.examGrade}
                  aria-valuetext={withHonours ? `30 ${copy.examGradeHonours}` : enteredGrade ?? copy.noExamGrade}
                  onPointerEnter={previewGradeAtPointer} onPointerMove={previewGradeAtPointer}
                  onPointerCancel={() => setGradePreview(null)}
                  onChange={(event) => setGradeInput(examGradeFromPosition(gradeRange.system, event.currentTarget.valueAsNumber))} />
                <div ref={gradeTrack} className="exam-grade-range-visual" aria-hidden="true">
                  <div className="exam-grade-range-ticks" data-dense={gradeRange.system === "percentage" || undefined}>{gradeTicks}</div>
                  <div className="exam-grade-range-thumb">
                    <span className="exam-grade-range-tooltip">{enteredGrade ?? copy.noExamGrade}</span>
                  </div>
                  {gradePreview !== null && <span className="exam-grade-range-tooltip exam-grade-range-preview">
                    {previewGrade ?? copy.noExamGrade}
                  </span>}
                </div>
              </div>}
            </div>
          </div>
          {invalidGrade && <p id="exam-grade-hint" className="field-hint">{copy.examGradeErrors[inputGradeSystem]}</p>}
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
            <Button label={copy.cancel} type="button" variant="ghost" onClick={dismiss} />
            <Button label={creating ? copy.addExam : copy.saveExam} type="submit" variant="primary" className="save-button"
              isDisabled={disabled || invalidName || invalidCredits || invalidDate || invalidGrade} />
          </>}
        </footer>
      </form>
    </dialog>
    {calendarOpen && <ExamDatePicker selected={examDate} today={today} copy={messages} weekStart={weekStart}
      onSelect={(date) => { setDateInput(formatExamDate(date, inputFormat)); setCalendarOpen(false); }}
      onDismiss={() => setCalendarOpen(false)} />}
  </>;
}
