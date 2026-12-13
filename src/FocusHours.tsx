import { memo, useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import type { FocusInterval, monthlyFocusTimeline } from "./activity.ts";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import type { HourFormat } from "./timer.ts";

const AXIS_HOURS = [24, 18, 12, 6, 0];
const MINUTES_PER_DAY = 1440;
const COLUMN_INSET = 0.15;
const COLUMN_WIDTH = 1 - 2 * COLUMN_INSET;

type StudyBlock = FocusInterval & { left: number; width: number };
export type FocusBlockDetails = FocusInterval & { range: string };

function placeIntervals(intervals: readonly FocusInterval[]): StudyBlock[] {
  const laneEnds: number[] = [];
  const bars = intervals.map((interval) => {
    const available = laneEnds.findIndex((end) => end <= interval.startMinute);
    const lane = available < 0 ? laneEnds.length : available;
    laneEnds[lane] = interval.endMinute;
    return { ...interval, lane };
  });
  const width = COLUMN_WIDTH / Math.max(1, laneEnds.length);
  return bars.map(({ lane, ...interval }) => ({ ...interval, left: COLUMN_INSET + lane * width, width }));
}

export const FocusHours = memo(function FocusHours({ monthKey, timeline, first, daysInMonth, tickDays, hoveredDay, onHoverDay, onHoverEnd, locale, hourFormat, copy }: {
  monthKey: string;
  timeline: ReturnType<typeof monthlyFocusTimeline>;
  first: Date;
  daysInMonth: number;
  tickDays: readonly number[];
  hoveredDay: number | null;
  onHoverDay: (day: number, event: PointerEvent<HTMLButtonElement>, block?: FocusBlockDetails) => void;
  onHoverEnd: () => void;
  locale: string;
  hourFormat: HourFormat;
  copy: Messages["timeTracking"];
}) {
  const [selectedDay, setSelectedDay] = useState<{ month: string; index: number } | null>(null);
  if (selectedDay && selectedDay.month !== monthKey) setSelectedDay(null);
  const selection = selectedDay?.month === monthKey ? selectedDay.index : null;
  const useAmPm = hourFormat === "12h";
  const { clock, date, number } = useMemo(() => ({
    clock: new Intl.DateTimeFormat(locale, {
      hour: useAmPm ? "numeric" : "2-digit", minute: "2-digit", hourCycle: useAmPm ? "h12" : "h23", timeZone: "UTC",
    }),
    date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }),
    number: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
  }), [locale, useAmPm]);
  const { days, hourlyMinutes, dailyFocusMinutes, typicalHours } = timeline;
  const columns = useMemo(() => days.map(placeIntervals), [days]);
  const hasBlocks = columns.some((column) => column.length > 0);
  const peak = Math.max(...hourlyMinutes);
  const peakHour = hourlyMinutes.indexOf(peak);
  const selected = selection ?? days.length - 1;
  const highlighted = hoveredDay ?? selected + 1;
  const dateLabel = (index: number) => date.format(new Date(first.getFullYear(), first.getMonth(), index + 1, 12));
  const time = (minute: number) => {
    const rounded = Math.round(minute);
    return rounded === MINUTES_PER_DAY && !useAmPm ? "24:00" : clock.format(rounded * 60_000);
  };
  const range = (start: number, end: number) => `${time(start)}–${time(end)}`;

  return (
    <section className="focus-hours" aria-labelledby="focus-hours-title">
      <header className="focus-hours-heading">
        <h2 id="focus-hours-title">{copy.hoursTitle}</h2>
        {peak > 0 && <p className="focus-hours-peak">{copy.peakHour} <strong>{range(peakHour * 60, (peakHour + 1) * 60)}</strong></p>}
      </header>
      {hasBlocks && <p className="sr-only" id="focus-hours-navigation">{copy.navigation}</p>}
      <div className="focus-hours-plot">
        <div className="focus-hours-scale" aria-hidden="true">
          {AXIS_HOURS.map((hour) => <span key={hour}>{time(hour * 60)}</span>)}
        </div>
        <div className="focus-hours-area">
          {typicalHours && <div className="focus-hours-typical-guides" aria-hidden="true" style={{
            insetBlockStart: `${100 * (1 - typicalHours.endMinute / MINUTES_PER_DAY)}%`,
            insetBlockEnd: `${100 * typicalHours.startMinute / MINUTES_PER_DAY}%`,
          }} />}
          <div className="focus-hours-guides" aria-hidden="true">
            {AXIS_HOURS.map((hour) => <span key={hour} />)}
          </div>
          {hasBlocks && <div className="focus-hours-columns" role="group" aria-label={copy.hoursTitle} aria-describedby="focus-hours-navigation">
            {Array.from({ length: daysInMonth }, (_, index) => {
              const column = columns[index];
              if (!column) return <span key={index} className="time-tracking-future" aria-hidden="true" />;
              const day = index + 1;
              const label = copy.dayLabel(dateLabel(index), number.format(dailyFocusMinutes[index]));
              const details = column.map((block) => ({ ...block, range: range(block.startMinute, block.endMinute) }));
              const blockLabels = details.map((block) =>
                `${block.range}. ${copy.blockSessions} ${number.format(block.sessions)}. ${copy.blockFocus} ${number.format(block.focusMinutes)} min. ${copy.blockBreaks} ${number.format(block.breakMinutes)} min`);
              const showDay = (event: PointerEvent<HTMLButtonElement>) => {
                const index = event.target instanceof HTMLElement ? event.target.dataset.focusBlock : undefined;
                onHoverDay(day, event, index === undefined ? undefined : details[Number(index)]);
              };
              const chooseDay = () => setSelectedDay({ month: monthKey, index });
              return (
                <button key={day} type="button" className="focus-hours-slot" data-focus-day={day}
                  data-highlighted={day === highlighted}
                  tabIndex={index === selected ? 0 : -1} aria-pressed={index === selected}
                  aria-label={[label, ...blockLabels].join(". ")}
                  onPointerOver={showDay}
                  onPointerMove={hoveredDay === null ? showDay : undefined}
                  onPointerLeave={onHoverEnd}
                  onFocus={chooseDay} onClick={chooseDay}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    onHoverEnd();
                    const next = day + (event.key === "ArrowLeft" ? -1 : 1);
                    if (next >= 1 && next <= days.length) {
                      event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-focus-day="${next}"]`)?.focus();
                    }
                  }}>
                  {column.map(({ startMinute, endMinute, left, width }, bar) => (
                    <span key={bar} className="focus-hours-bar" aria-hidden="true"
                      data-focus-block={bar} data-start-minute={startMinute} data-end-minute={endMinute}
                      style={{
                        insetBlockEnd: `${100 * startMinute / MINUTES_PER_DAY}%`,
                        blockSize: `${100 * (endMinute - startMinute) / MINUTES_PER_DAY}%`,
                        insetInlineStart: `${100 * left}%`,
                        inlineSize: `${100 * width}%`,
                      }} />
                  ))}
                </button>
              );
            })}
          </div>}
          {hasBlocks && hoveredDay === null && selection !== null && days[selection] && <div className="chart-day-tooltip focus-hours-selection" aria-hidden="true"
            style={{ "--day-position": `${(selection + 0.5) * 100 / daysInMonth}%` } as CSSProperties}>
            <strong>{dateLabel(selection)}</strong>
          </div>}
        </div>
        <div className="focus-hours-axis" aria-hidden="true">
          {tickDays.map((day) => <span key={day} style={{ gridColumn: day }}>{day}</span>)}
        </div>
        {!hasBlocks && <p className="chart-empty"><span>{copy.noHours}</span></p>}
      </div>
      {hasBlocks && <>
        <ul className="time-tracking-legend" role="list">
          <li><i className="time-tracking-key-bars" aria-hidden="true" />{copy.studyBlocksKey}</li>
          {typicalHours && <li className="focus-hours-typical">
            <i className="focus-hours-key-typical" aria-hidden="true" />{copy.typicalHours}
            <strong>{range(Math.floor(typicalHours.startMinute), Math.ceil(typicalHours.endMinute))}</strong>
          </li>}
        </ul>
        <p className="study-card-note focus-hours-note">
          <Icon name="info" width="16" height="16" />
          <span>{typicalHours && `${copy.studyHoursExplanation} `}{copy.hoursEstimate}</span>
        </p>
      </>}
    </section>
  );
});
