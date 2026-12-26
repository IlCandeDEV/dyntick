import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ExamEditor, type ExamEditorOptions } from "./ExamEditor.tsx";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import { CalendarNavigation } from "./CalendarNavigation.tsx";
import { adjacentExamMonth, examCalendarWeeks, examRoadmap, formatExamDate, MAX_EXAM_DAY_NOTE_LENGTH, type Exam, type ExamDayNotes } from "./planning.ts";
import { orderedWeekdays } from "./week.ts";

const DAY_OFFSET: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const NOTE_SAVE_DELAY_MS = 450;
const NOTE_RETRY_DELAY_MS = 1000;
type NoteDraft = { text: string; saveAt: number };

function ExamList({ exams, messages, disabled, onEdit, onHoverExam, onFocusExam }: {
  exams: readonly Exam[];
  messages: Messages;
  disabled: boolean;
  onEdit: (exam: Exam, trigger: HTMLButtonElement) => void;
  onHoverExam: (id: string | null) => void;
  onFocusExam: (id: string | null) => void;
}) {
  return <ul className="exam-roadmap-exams" role="list">
    {exams.map((exam) => (
      <li key={exam.id}>
        <button type="button" className="exam-roadmap-entry" aria-haspopup="dialog" disabled={disabled}
          onPointerEnter={(event) => { if (event.pointerType !== "touch") onHoverExam(exam.id); }}
          onPointerLeave={() => onHoverExam(null)}
          onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) onFocusExam(exam.id); }}
          onBlur={() => onFocusExam(null)}
          onClick={(event) => onEdit(exam, event.currentTarget)}>
          <strong>{exam.name}</strong>
          <span className="exam-roadmap-entry-status" data-completed={exam.completed}>
            {exam.completed ? messages.planning.completed : messages.examRoadmap.toDo}
          </span>
        </button>
      </li>
    ))}
  </ul>;
}

export type ExamRoadmapProps = ExamEditorOptions & {
  exams: readonly Exam[];
  active: boolean;
  dayNotes: ExamDayNotes;
  onSaveDayNote: (date: string, text: string) => Promise<boolean>;
  onDayNotePendingChange: (pending: boolean) => void;
};

export function ExamRoadmap({ exams, active, dayNotes, onSaveDayNote, onDayNotePendingChange, today, dateFormat, messages, disabled, weekStart,
  ...editorOptions }: ExamRoadmapProps) {
  const copy = messages.examRoadmap;
  const byMonth = useMemo(() => examRoadmap(exams), [exams]);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [pendingMonth, setPendingMonth] = useState<string | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, NoteDraft>>({});
  const [savingNote, setSavingNote] = useState(false);
  const [hoveredExam, setHoveredExam] = useState<string | null>(null);
  const [focusedExam, setFocusedExam] = useState<string | null>(null);
  const [editing, setEditing] = useState<Exam | null>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const agendaHeading = useRef<HTMLHeadingElement>(null);
  const agendaScroll = useRef<HTMLDivElement>(null);
  const agendaDates = useRef<HTMLOListElement>(null);
  const agendaLine = useRef<HTMLSpanElement>(null);
  const currentMonth = today.slice(0, 7);
  const month = pickedMonth ?? currentMonth;
  const changingMonth = pendingMonth !== null;
  const weeks = useMemo(() => examCalendarWeeks(month, weekStart), [month, weekStart]);
  const previous = adjacentExamMonth(pendingMonth ?? month, -1);
  const next = adjacentExamMonth(pendingMonth ?? month, 1);
  const days = byMonth.get(month);
  const day = pickedDay?.slice(0, 7) === month ? pickedDay : null;
  const tabDate = focusedDate?.slice(0, 7) === month ? focusedDate : (month === currentMonth ? today : `${month}-01`);
  const savedNote = day ? dayNotes[day] ?? "" : "";
  const note = day ? noteDrafts[day]?.text ?? savedNote : "";
  const queuedNote = useMemo(() => Object.entries(noteDrafts)
    .filter(([date, draft]) => draft.text.trim() !== (dayNotes[date] ?? ""))
    .sort(([, left], [, right]) => left.saveAt - right.saveAt)[0], [dayNotes, noteDrafts]);
  const notePending = savingNote || Boolean(queuedNote);
  const agenda = useMemo<[string, Exam[]][]>(() => {
    if (!days) return [];
    if (day) {
      const entries = days.get(day);
      return entries ? [[day, entries]] : [];
    }
    return Array.from(days).sort(([left], [right]) => left.localeCompare(right));
  }, [days, day]);
  const showAgendaLine = agenda.length > 1;
  const previewExam = hoveredExam ?? focusedExam;
  const highlightedDay = previewExam && !editing
    ? agenda.find(([, entries]) => entries.some((exam) => exam.id === previewExam))?.[0]
    : undefined;
  const { monthLabel, dayLabel } = useMemo(() => ({
    monthLabel: new Intl.DateTimeFormat(messages.locale, { month: "long", year: "numeric", timeZone: "UTC" }),
    dayLabel: new Intl.DateTimeFormat(messages.locale, { dateStyle: "full", timeZone: "UTC" }),
  }), [messages.locale]);
  const monthParts = monthLabel.formatToParts(new Date(`${month}-01T00:00:00Z`));
  const monthName = monthParts.map(({ value }) => value).join("");
  const fullDate = (date: string) => dayLabel.format(new Date(`${date}T00:00:00Z`));
  const focusAdjacentDate = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const offset = DAY_OFFSET[event.key];
    if (offset === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const next = Number(date.slice(-2)) + offset;
    event.currentTarget.closest("table")?.querySelector<HTMLButtonElement>(`[data-date="${month}-${String(next).padStart(2, "0")}"]`)?.focus();
  };
  const showMonth = useCallback((value: string) => {
    setPendingMonth(null);
    setPickedMonth(value === currentMonth ? null : value);
    setPickedDay(null);
  }, [currentMonth]);
  const chooseMonth = (value: string | null) => {
    if (value === null) return;
    if (value === month) showMonth(value);
    else setPendingMonth(value);
  };
  const editExam = (exam: Exam, trigger: HTMLButtonElement) => {
    editTrigger.current = trigger;
    trigger.focus({ preventScroll: true });
    setEditing(exam);
  };
  const dismissEditor = () => {
    setEditing(null);
    const trigger = editTrigger.current;
    editTrigger.current = null;
    if (active) {
      const target = trigger?.isConnected && !trigger.disabled ? trigger : agendaHeading.current;
      target?.focus({ preventScroll: true });
    }
  };
  useEffect(() => {
    if (!active) {
      editTrigger.current = null;
      setEditing(null);
      setHoveredExam(null);
      setFocusedExam(null);
    }
  }, [active]);

  useLayoutEffect(() => {
    onDayNotePendingChange(notePending);
    return () => onDayNotePendingChange(false);
  }, [notePending, onDayNotePendingChange]);

  useEffect(() => {
    if (disabled || savingNote) return;
    // Keep edits made during a request until the shared value confirms what was saved.
    const entries = Object.entries(noteDrafts);
    const drafts = entries.filter(([date, draft]) => draft.text !== (dayNotes[date] ?? ""));
    if (drafts.length !== entries.length) {
      setNoteDrafts((current) => current === noteDrafts ? Object.fromEntries(drafts) : current);
      return;
    }

    if (!queuedNote) return;
    const [date, draft] = queuedNote;
    const timeout = window.setTimeout(() => {
      const text = draft.text.trim();
      setSavingNote(true);
      const finish = (saved: boolean) => {
        if (!saved) {
          const saveAt = performance.now() + NOTE_RETRY_DELAY_MS;
          setNoteDrafts((current) => current[date] === draft ? { ...current, [date]: { ...draft, saveAt } } : current);
        }
        setSavingNote(false);
      };
      void onSaveDayNote(date, text).then(finish, () => finish(false));
    }, Math.max(0, draft.saveAt - performance.now()));
    return () => window.clearTimeout(timeout);
  }, [dayNotes, disabled, noteDrafts, onSaveDayNote, queuedNote, savingNote]);

  useLayoutEffect(() => {
    if (agendaScroll.current) agendaScroll.current.scrollTop = 0;
    setHoveredExam(null);
    setFocusedExam(null);
  }, [month, day]);

  useLayoutEffect(() => {
    if (!pendingMonth) return;
    const exit = active ? agendaScroll.current?.getAnimations() : undefined;
    if (!exit?.length) {
      showMonth(pendingMonth);
      return;
    }
    // Let rapid clicks replace the destination while the current agenda exits.
    let superseded = false;
    void Promise.allSettled(exit.map((animation) => animation.finished)).then(() => {
      if (!superseded) showMonth(pendingMonth);
    });
    return () => { superseded = true; };
  }, [active, pendingMonth, showMonth]);

  useLayoutEffect(() => {
    const dates = agendaDates.current;
    const line = agendaLine.current;
    if (!active || !showAgendaLine || !dates || !line) return;
    const measure = () => {
      const first = dates.firstElementChild as HTMLLIElement;
      const last = dates.lastElementChild as HTMLLIElement;
      line.style.setProperty("--agenda-line-length", `${last.offsetTop - first.offsetTop}px`);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(dates);
    return () => resize.disconnect();
  }, [active, agenda, month, showAgendaLine]);

  return (
    <section className="exam-roadmap" aria-labelledby="exam-roadmap-title">
      <header className="exam-roadmap-header">
        <h2 id="exam-roadmap-title">{copy.title}</h2>
        <Button type="button" label={copy.today} variant="secondary"
          className="secondary-icon-button calendar-reset-button exam-roadmap-today" onClick={() => chooseMonth(currentMonth)} />
        <CalendarNavigation dateParts={monthParts} periodKey={month} copy={messages.monthNavigation}
          onPrevious={previous ? () => chooseMonth(previous) : undefined}
          onNext={next ? () => chooseMonth(next) : undefined} />
      </header>
      <div className="exam-roadmap-layout" inert={changingMonth}>
        <div className="exam-roadmap-grid">
          <table>
            <caption className="sr-only">{monthName}</caption>
            <thead>
              <tr>{orderedWeekdays(messages.activityWeekdays, weekStart).map((weekday) => <th key={weekday} scope="col">{weekday}</th>)}</tr>
            </thead>
            <tbody>
              {weeks.map((week, row) => <tr key={row}>
                {week.map((date, column) => {
                  if (date === null) return <td key={column} />;
                  const entries = days?.get(date);
                  const number = Number(date.slice(-2));
                  const sharedDate = entries && entries.length > 1;
                  const hasNote = Boolean(dayNotes[date]);
                  const label = [fullDate(date), hasNote ? copy.dayNotes : null, entries && messages.planning.examCount(entries.length)]
                    .filter(Boolean).join(" · ");
                  return <td key={date} data-today={date === today || undefined}>
                    <button type="button" className="exam-roadmap-day" data-date={date} tabIndex={date === tabDate ? 0 : -1}
                      aria-label={label}
                      aria-current={date === today ? "date" : undefined} aria-pressed={day === date}
                      title={sharedDate ? copy.sharedDate : undefined}
                      data-has-exams={Boolean(entries) || undefined} data-has-note={hasNote || undefined}
                      data-shared-date={sharedDate || undefined}
                      data-agenda-highlight={highlightedDay === date || undefined}
                      onKeyDown={(event) => focusAdjacentDate(event, date)} onFocus={() => setFocusedDate(date)}
                      onClick={() => {
                        setFocusedDate(date);
                        setPickedDay(day === date ? null : date);
                      }}>
                      <time dateTime={date} aria-hidden="true">{number}</time>
                      {entries && <>
                        <span className="exam-roadmap-day-count" aria-hidden="true">{entries.length}</span>
                        <span className="exam-roadmap-day-names" aria-hidden="true">
                          {entries.slice(0, 2).map((exam) => <span key={exam.id}>{exam.name}</span>)}
                        </span>
                      </>}
                    </button>
                  </td>;
                })}
              </tr>)}
            </tbody>
          </table>
        </div>
        <section className="exam-roadmap-agenda" aria-labelledby="exam-roadmap-agenda-title">
          <header className="exam-roadmap-agenda-header">
            <h3 id="exam-roadmap-agenda-title" ref={agendaHeading} tabIndex={-1} aria-live="polite">{day ? fullDate(day) : copy.agenda}</h3>
            {day && <Button type="button" label={copy.showMonth} variant="secondary"
              className="secondary-icon-button exam-roadmap-show-month" onClick={() => {
                setPickedDay(null);
                agendaHeading.current?.focus({ preventScroll: true });
              }} />}
          </header>
          <div className="exam-roadmap-agenda-scroll" ref={agendaScroll} role="group" aria-labelledby="exam-roadmap-agenda-title" tabIndex={0}
            data-leaving={changingMonth || undefined}>
            <span className="exam-roadmap-agenda-line" ref={agendaLine} data-visible={showAgendaLine && !changingMonth || undefined} aria-hidden="true" />
            <div key={day ?? month} className="exam-roadmap-agenda-content" data-full-month={!day || undefined}>
              {agenda.length ? (
                <ol className="exam-roadmap-dates" ref={agendaDates} role="list">
                  {agenda.map(([date, entries]) => <li key={date}>
                    <time dateTime={date} title={fullDate(date)}>{formatExamDate(date, dateFormat)}</time>
                    {entries.length > 1 && <p className="exam-date-warning">{copy.sharedDate}</p>}
                    <ExamList exams={entries} messages={messages} disabled={disabled} onEdit={editExam}
                      onHoverExam={setHoveredExam} onFocusExam={setFocusedExam} />
                  </li>)}
                </ol>
              ) : <>
                <p className="dashboard-empty">{day ? copy.noExamsOnDay : copy.noExams}</p>
                {!day && <p className="dashboard-empty">{copy.dayNoteHint}</p>}
              </>}
              {day && <div className="exam-day-note">
                <label className="field">
                  <span>{copy.dayNotes}</span>
                  <span className="exam-day-note-input" data-note-text={note}>
                    <textarea rows={1} maxLength={MAX_EXAM_DAY_NOTE_LENGTH} placeholder={copy.dayNotePlaceholder} value={note} onChange={(event) => {
                      const text = event.currentTarget.value;
                      const saveAt = performance.now() + NOTE_SAVE_DELAY_MS;
                      setNoteDrafts((current) => ({ ...current, [day]: { text, saveAt } }));
                    }} onBlur={() => {
                      setNoteDrafts((current) => {
                        const draft = current[day];
                        return draft ? { ...current, [day]: { text: draft.text.trim(), saveAt: 0 } } : current;
                      });
                    }} />
                  </span>
                </label>
              </div>}
            </div>
          </div>
        </section>
      </div>
      <p className="study-card-note"><Icon name="info" width="16" height="16" /><span>{copy.planningNote}</span></p>
      {active && editing && <ExamEditor key={editing.id} editor={{ exam: editing, creating: false }}
        exams={exams} currentExam={exams.find((exam) => exam.id === editing.id)} today={today} dateFormat={dateFormat}
        messages={messages} disabled={disabled} weekStart={weekStart} {...editorOptions} onDismiss={dismissEditor} />}
    </section>
  );
}
