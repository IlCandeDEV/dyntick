import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { ExamEditor, type ExamEditorOptions } from "./ExamEditor.tsx";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import { adjacentExamMonth, examCalendarWeeks, examRoadmap, formatExamDate, type Exam } from "./planning.ts";
import { orderedWeekdays } from "./week.ts";

function ExamList({ exams, copy, disabled, onEdit, onHoverExam, onFocusExam }: {
  exams: readonly Exam[];
  copy: Messages["planning"];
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
          <Icon name={exam.completed ? "check" : "book"} width="15" height="15" />
          <span>
            <strong>{exam.name}</strong>
            {exam.session && <small>{copy.sessions[exam.session]}</small>}
          </span>
          {exam.completed && <span className="exam-roadmap-completed">{copy.completed}</span>}
        </button>
      </li>
    ))}
  </ul>;
}

export function ExamRoadmap({ exams, active, today, dateFormat, messages, disabled, weekStart, ...editorOptions }: ExamEditorOptions & {
  exams: readonly Exam[];
  active: boolean;
}) {
  const copy = messages.examRoadmap;
  const byMonth = useMemo(() => examRoadmap(exams), [exams]);
  const [pickedMonth, setPickedMonth] = useState<string | null>(null);
  const [pendingMonth, setPendingMonth] = useState<string | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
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
  const day = pickedDay && days?.has(pickedDay) ? pickedDay : null;
  const agenda = useMemo<[string, Exam[]][]>(() => {
    if (!days) return [];
    if (day) return [[day, days.get(day)!]];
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
  const monthName = monthLabel.format(new Date(`${month}-01T00:00:00Z`));
  const fullDate = (date: string) => dayLabel.format(new Date(`${date}T00:00:00Z`));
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
          className="secondary-icon-button exam-roadmap-today" onClick={() => chooseMonth(currentMonth)} />
        <div className="exam-roadmap-month">
          <Button type="button" label={copy.previousMonth} variant="secondary" isIconOnly isDisabled={!previous}
            className="secondary-icon-button exam-roadmap-prev" icon={<Icon name="chevron" />} onClick={() => chooseMonth(previous)} />
          <span className="exam-roadmap-month-label" aria-live="polite" aria-atomic="true">{monthName}</span>
          <Button type="button" label={copy.nextMonth} variant="secondary" isIconOnly isDisabled={!next}
            className="secondary-icon-button" icon={<Icon name="chevron" />} onClick={() => chooseMonth(next)} />
        </div>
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
                  if (date === null) return <td key={column} className="exam-roadmap-outside" />;
                  const entries = days?.get(date);
                  const number = Number(date.slice(-2));
                  const sharedDate = entries && entries.length > 1;
                  return <td key={date} data-today={date === today || undefined}>
                    {entries ? <button type="button" className="exam-roadmap-day"
                      aria-label={`${fullDate(date)} · ${messages.planning.examCount(entries.length)}`}
                      aria-current={date === today ? "date" : undefined} aria-pressed={day === date}
                      title={sharedDate ? copy.sharedDate : undefined}
                      data-completed={entries.every((exam) => exam.completed)}
                      data-shared-date={sharedDate || undefined}
                      data-agenda-highlight={highlightedDay === date || undefined}
                      onClick={() => setPickedDay(day === date ? null : date)}>
                      <time dateTime={date} aria-hidden="true">{number}</time>
                      <span className="exam-roadmap-day-count" aria-hidden="true">{entries.length}</span>
                      <span className="exam-roadmap-day-names" aria-hidden="true">
                        {entries.slice(0, 2).map((exam) => <span key={exam.id}>{exam.name}</span>)}
                      </span>
                    </button> : <time className="exam-roadmap-empty-day" dateTime={date}
                      aria-current={date === today ? "date" : undefined} aria-label={fullDate(date)}>{number}</time>}
                  </td>;
                })}
              </tr>)}
            </tbody>
          </table>
        </div>
        <section className="exam-roadmap-agenda" aria-labelledby="exam-roadmap-agenda-title">
          <header className="exam-roadmap-agenda-header">
            <h3 id="exam-roadmap-agenda-title" ref={agendaHeading} tabIndex={-1} aria-live="polite">{day ? fullDate(day) : copy.agenda}</h3>
            {day && <button type="button" className="exam-roadmap-show-month" onClick={() => {
              setPickedDay(null);
              agendaHeading.current?.focus({ preventScroll: true });
            }}>
              {copy.showMonth}
            </button>}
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
                    <ExamList exams={entries} copy={messages.planning} disabled={disabled} onEdit={editExam}
                      onHoverExam={setHoveredExam} onFocusExam={setFocusedExam} />
                  </li>)}
                </ol>
              ) : <p className="dashboard-empty">{copy.noExams}</p>}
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
