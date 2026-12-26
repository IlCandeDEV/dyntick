import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { RangeSlider } from "./RangeSlider.tsx";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { ExamDatePicker } from "./ExamDatePicker.tsx";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { Icon, type IconName } from "./Icons.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { Messages } from "./i18n.ts";
import {
  acceptsExamGradeInput, examGradeFromPosition, examGradeRange, examHistory, examSessionForDate, EXAM_SESSIONS, formatAcademicYear, formatExamDate, isExamSession,
  isPointGradeSystem, MAX_EXAM_CREDITS, MAX_EXAM_GRADE_LENGTH, MAX_EXAM_NAME_LENGTH,
  parseExamDate, parseExamGrade, recordExamResult,
  type CreditSystem, type DateFormat, type Exam, type ExamAction, type ExamAttempt, type ExamPatch, type ExamSession, type GradeSystem, type SessionMonths,
} from "./planning.ts";
import { newClientId } from "./protocol.ts";
import { useSwitchFeedback } from "./useSwitchFeedback.ts";
import type { WeekStart } from "./week.ts";

export type ExamEditorDraft = { exam: Exam; creating: boolean; focusDate?: boolean };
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
  onChange: (action: ExamAction) => void | Promise<boolean>;
};

export const SESSION_ICONS: Record<ExamSession, IconName> = { winter: "snow", summer: "waves", resit: "lifebuoy" };

export function ExamEditor({ editor, exams, currentExam, creditSystem, gradeSystem, sessionMonths, dateFormat, messages, today, weekStart, disabled: unavailable, saving, status, onChange, onDismiss }: ExamEditorOptions & {
  editor: ExamEditorDraft;
  exams: readonly Exam[];
  currentExam: Exam | undefined;
  onDismiss: () => void;
}) {
  const { exam, creating, focusDate } = editor;
  const copy = messages.planning;
  const originalGrade = exam.grade?.trim() || null;
  const creditLabel = creditSystem === "US" ? copy.creditSystemNames.US : `${copy.examCredits} (${copy.creditSystemNames[creditSystem]})`;
  const dialog = useRef<HTMLDialogElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const confirmQuestion = useRef<HTMLParagraphElement>(null);
  const honoursLabel = useRef<HTMLLabelElement>(null);
  const honoursInput = useRef<HTMLInputElement>(null);
  const completionFeedback = useSwitchFeedback();
  const [name, setName] = useState(exam.name);
  const [sessionChoice, setSessionChoice] = useState({ session: exam.session, date: exam.examDate });
  const [taken, setTaken] = useState(exam.completed);
  const [passedWithoutGrade, setPassedWithoutGrade] = useState(exam.completed && originalGrade === null);
  const [gradeInput, setGradeInput] = useState(originalGrade ?? "");
  const [editingGrade, setEditingGrade] = useState(false);
  const [creditInput, setCreditInput] = useState(String(exam.credits));
  // Keep the formats of in-progress entries if Settings is edited on another device.
  const [inputFormat] = useState(dateFormat);
  const [inputGradeSystem] = useState(gradeSystem);
  const [dateInput, setDateInput] = useState(() => exam.examDate ? formatExamDate(exam.examDate, inputFormat) : "");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState<{ patch: ExamPatch; attempt?: ExamAttempt } | null>(null);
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
  const enteredGrade = parseExamGrade(gradeInput, inputGradeSystem);
  const gradeRange = inputGradeSystem === "free" ? null : examGradeRange(inputGradeSystem, enteredGrade);
  const withHonours = inputGradeSystem === "outOf30" && enteredGrade === "30L";
  const pointScale = isPointGradeSystem(inputGradeSystem);
  const shownGrade = withHonours ? "30/30" : pointScale && !editingGrade ? enteredGrade ?? gradeInput : gradeInput;
  const grading = taken && !passedWithoutGrade;
  const hasHonoursControl = grading && inputGradeSystem === "outOf30";
  const canAwardHonours = hasHonoursControl && (withHonours || enteredGrade === "30/30");
  const honoursLetters = Array.from(copy.examGradeHonours);
  const editedGrade = gradeInput.trim() !== (originalGrade ?? "") ? enteredGrade : originalGrade;
  const grade = !taken ? originalGrade : passedWithoutGrade ? null : editedGrade;
  const missingGrade = grading && grade === null;
  const invalidGrade = grade === undefined;
  const latestExam = currentExam ?? exam;
  const lastAttempt = latestExam.attempts?.at(-1);
  const retake = !latestExam.completed && lastAttempt?.outcome === "notPassed";
  const correcting = latestExam.completed && lastAttempt?.outcome === "passed";
  const needsResult = taken && (!exam.completed || grade !== originalGrade ||
    (correcting && examDate !== null && examDate !== exam.examDate));
  const attemptDate = examDate && examDate <= today ? examDate : (correcting ? lastAttempt?.date : undefined) ?? today;
  const previousDate = latestExam.attempts?.at(correcting ? -2 : -1)?.date;
  const invalidAttemptDate = previousDate !== undefined && (
    needsResult ? attemptDate < previousDate : retake && examDate !== null && examDate < previousDate
  );
  const datePattern = messages.datePatterns[inputFormat];
  const dismiss = useCallback(() => closeDialog(dialog.current, onDismiss), [onDismiss]);
  const savedEdit = submitted && currentExam && Object.entries(submitted.patch).every(
    ([field, value]) => currentExam[field as keyof ExamPatch] === value,
  ) && (!submitted.attempt || (
    lastAttempt?.id === submitted.attempt.id && lastAttempt.date === submitted.attempt.date &&
    lastAttempt.grade === submitted.attempt.grade && lastAttempt.outcome === submitted.attempt.outcome
  ));
  const shouldDismiss = creating === Boolean(currentExam) || Boolean(savedEdit);
  const disabled = unavailable || shouldDismiss;
  const attempts = examHistory(latestExam);

  useLayoutEffect(() => {
    const element = dialog.current;
    openDialog(element);
    if (focusDate) dateField.current?.focus();
    return () => element?.close();
  }, [focusDate]);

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
    if (disabled || invalidName || invalidCredits || invalidDate || invalidAttemptDate || missingGrade || grade === undefined || confirming) return;
    const result = needsResult ? { id: newClientId(), date: attemptDate, grade } : undefined;
    if (creating) {
      onChange({ type: "exam.create", exam: { id: exam.id, academicYear: exam.academicYear, name: trimmedName, session, credits, examDate }, result });
      return;
    }
    // Only send the fields edited here, preserving other changes received while the dialog was open.
    const patch: ExamPatch = {};
    if (nameEdited && trimmedName !== currentExam?.name) patch.name = trimmedName;
    if ((matchedSession || session !== exam.session) && session !== currentExam?.session) patch.session = session;
    if (credits !== exam.credits && credits !== currentExam?.credits) patch.credits = credits;
    if (examDate !== (exam.examDate ?? null) && examDate !== currentExam?.examDate) patch.examDate = examDate;
    if (!taken && exam.completed && currentExam?.completed) patch.completed = false;
    if (!result && Object.keys(patch).length === 0) { dismiss(); return; }
    if (result) {
      const saved = recordExamResult({ ...latestExam, ...patch }, result);
      if (!saved) return;
      setSubmitted({
        patch: { ...patch, session: saved.session, examDate: saved.examDate, completed: saved.completed, grade: saved.grade },
        attempt: saved.attempts?.at(-1),
      });
    } else {
      setSubmitted({ patch });
    }
    onChange({ type: "exam.update", id: exam.id, patch, result });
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
              autoFocus={!focusDate} onChange={(event) => setName(event.currentTarget.value)} />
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
              <span>{retake ? messages.examAttempts.nextSitting : copy.examDate}</span>
              <input ref={dateField} type="text" name="examDate" placeholder={datePattern} autoComplete="off" spellCheck={false}
                value={dateInput} onChange={(event) => setDateInput(event.currentTarget.value)}
                onBlur={() => { if (examDate) setDateInput(formatExamDate(examDate, inputFormat)); }}
                aria-invalid={invalidDate || invalidAttemptDate || undefined}
                aria-describedby={invalidDate || invalidAttemptDate ? "exam-date-hint" : sharedDate ? "exam-date-warning" : undefined} />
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
          {(invalidDate || invalidAttemptDate) && <p id="exam-date-hint" className="field-hint">
            {invalidDate ? copy.invalidExamDate(datePattern) : messages.examAttempts.dateOrder}
          </p>}
          <p id="exam-date-warning" className={sharedDate ? "exam-date-warning" : "sr-only"} role="status">
            {sharedDate && messages.examRoadmap.sharedDate}
          </p>
          <div ref={completionFeedback.ref} className="exam-editor-completion">
            <Switch label={copy.examTaken} value={taken} onChange={(value) => {
              completionFeedback.cancel();
              setTaken(value);
            }}
              labelPosition="start" labelSpacing="spread" width="100%" />
            {taken && <Switch label={copy.passedWithoutGrade} value={passedWithoutGrade} onChange={setPassedWithoutGrade}
              labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="exam-ungraded-pass-hint" />}
          </div>
          {!creating && attempts.length > 0 && <section className="exam-editor-attempts" aria-labelledby="exam-attempt-history">
            <h3 id="exam-attempt-history">{messages.examAttempts.history}</h3>
            <ol>
              {attempts.map((attempt) => <li key={attempt.id}>
                <time dateTime={attempt.date}>{formatExamDate(attempt.date, inputFormat)}</time>
                <span data-outcome={attempt.outcome}>{messages.examAttempts[attempt.outcome]}</span>
                {attempt.grade && <span>{attempt.grade}</span>}
              </li>)}
            </ol>
          </section>}
          {(!taken || grading) && <div className="field exam-editor-grade" {...completionFeedback.lockedControlProps(!taken && !disabled)}>
            <div className="exam-editor-grade-heading">
              <label htmlFor="exam-editor-grade-input">{copy.examGrade}{grading && <span aria-hidden="true"> *</span>}</label>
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
                autoComplete="off" spellCheck={false} value={shownGrade} disabled={!taken} required={grading}
                aria-invalid={invalidGrade || undefined} aria-describedby={invalidGrade ? "exam-grade-hint" : undefined}
                onFocus={() => setEditingGrade(true)} onBlur={() => setEditingGrade(false)}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  // A grade entered under another system can still be erased a character at a time.
                  const deleting = (event.nativeEvent as InputEvent).inputType?.startsWith("delete");
                  if (deleting || acceptsExamGradeInput(next, inputGradeSystem)) setGradeInput(next);
                }} />
              {gradeRange && <RangeSlider label={copy.examGrade} min={0} max={gradeRange.max}
                value={gradeRange.position} disabled={!taken} dense={gradeRange.system === "percentage"}
                displayText={enteredGrade ?? undefined}
                valueText={withHonours ? `30 ${copy.examGradeHonours}` : enteredGrade ?? copy.chooseExamGrade}
                format={(position) => parseExamGrade(examGradeFromPosition(gradeRange.system, position), gradeRange.system) ?? ""}
                onChange={(position) => setGradeInput(examGradeFromPosition(gradeRange.system, position))} />}
            </div>
          </div>}
          {invalidGrade && <p id="exam-grade-hint" className="field-hint">{copy.examGradeErrors[inputGradeSystem]}</p>}
          {taken && <p className="study-card-note exam-result-note">
            <Icon name="info" width="16" height="16" />
            <span>
              {grading && inputGradeSystem === "outOf30" && <>{messages.examAttempts.retakeGradeHint}{" "}</>}
              <span id="exam-ungraded-pass-hint">{messages.examAttempts.passedWithoutGradeHint}</span>
            </span>
          </p>}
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
              isDisabled={disabled || invalidName || invalidCredits || invalidDate || invalidAttemptDate || missingGrade || invalidGrade} />
          </>}
        </footer>
      </form>
    </dialog>
    {calendarOpen && <ExamDatePicker selected={examDate} today={today} copy={messages} weekStart={weekStart}
      onSelect={(date) => { setDateInput(formatExamDate(date, inputFormat)); setCalendarOpen(false); }}
      onDismiss={() => setCalendarOpen(false)} />}
  </>;
}
