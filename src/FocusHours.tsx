import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import type { FocusInterval, monthlyFocusTimeline } from "./activity.ts";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import type { HourFormat } from "./timer.ts";

const AXIS_HOURS = [24, 18, 12, 6, 0];
const MINUTES_PER_DAY = 1440;

function placeIntervals(intervals: readonly FocusInterval[]) {
  const laneEnds: number[] = [];
  const bars = intervals.map((interval) => {
    const available = laneEnds.findIndex((end) => end <= interval.startMinute);
    const lane = available < 0 ? laneEnds.length : available;
    laneEnds[lane] = interval.endMinute;
    return { ...interval, lane };
  });
  return { bars, lanes: laneEnds.length };
}

export function FocusHours({ timeline, first, daysInMonth, tickDays, hoveredDay, onHoverDay, onHoverEnd, locale, hourFormat, copy }: {
  timeline: ReturnType<typeof monthlyFocusTimeline>;
  first: Date;
  daysInMonth: number;
  tickDays: readonly number[];
  hoveredDay: number | null;
  onHoverDay: (day: number, event: PointerEvent<HTMLButtonElement>) => void;
  onHoverEnd: () => void;
  locale: string;
  hourFormat: HourFormat;
  copy: Messages["timeTracking"];
}) {
  const [selection, setSelection] = useState<number | null>(null);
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
  const hasBlocks = columns.some(({ bars }) => bars.length > 0);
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
      {hasBlocks ? <>
        <p className="sr-only" id="focus-hours-navigation">{copy.navigation}</p>
        <div className="focus-hours-plot">
          <div className="focus-hours-scale" aria-hidden="true">
            {AXIS_HOURS.map((hour) => <span key={hour}>{time(hour * 60)}</span>)}
          </div>
          <div className="focus-hours-area">
            <div className="focus-hours-guides" aria-hidden="true">
              {AXIS_HOURS.map((hour) => <span key={hour} />)}
            </div>
            {typicalHours && <div className="focus-hours-band" aria-hidden="true" style={{
              insetBlockEnd: `${100 * typicalHours.startMinute / MINUTES_PER_DAY}%`,
              blockSize: `${100 * (typicalHours.endMinute - typicalHours.startMinute) / MINUTES_PER_DAY}%`,
            }} />}
            <div className="focus-hours-columns" role="group" aria-label={copy.hoursTitle} aria-describedby="focus-hours-navigation">
              {Array.from({ length: daysInMonth }, (_, index) => {
                const column = columns[index];
                if (!column) return <span key={index} className="time-tracking-future" aria-hidden="true" />;
                const day = index + 1;
                const label = copy.dayLabel(dateLabel(index), number.format(dailyFocusMinutes[index]));
                const ranges = column.bars.map(({ startMinute, endMinute }) => range(startMinute, endMinute));
                return (
                  <button key={day} type="button" className="focus-hours-slot" data-focus-day={day}
                    data-highlighted={day === highlighted}
                    tabIndex={index === selected ? 0 : -1} aria-pressed={index === selected}
                    aria-label={ranges.length ? `${label}. ${ranges.join(", ")}` : label}
                    onPointerEnter={(event) => onHoverDay(day, event)}
                    onPointerMove={(event) => onHoverDay(day, event)}
                    onPointerLeave={onHoverEnd}
                    onFocus={() => setSelection(index)} onClick={() => setSelection(index)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                      event.preventDefault();
                      onHoverEnd();
                      const next = day + (event.key === "ArrowLeft" ? -1 : 1);
                      if (next >= 1 && next <= days.length) {
                        event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-focus-day="${next}"]`)?.focus();
                      }
                    }}>
                    {column.bars.map(({ startMinute, endMinute, lane }, bar) => (
                      <span key={bar} className="focus-hours-bar" aria-hidden="true" title={ranges[bar]}
                        data-start-minute={startMinute} data-end-minute={endMinute}
                        style={{
                          insetBlockEnd: `${100 * startMinute / MINUTES_PER_DAY}%`,
                          blockSize: `${100 * (endMinute - startMinute) / MINUTES_PER_DAY}%`,
                          insetInlineStart: `${15 + 70 * lane / column.lanes}%`,
                          inlineSize: `${70 / column.lanes}%`,
                        }} />
                    ))}
                  </button>
                );
              })}
            </div>
            {hoveredDay === null && selection !== null && days[selection] && <div className="chart-day-tooltip focus-hours-selection" aria-hidden="true"
              style={{ "--day-position": `${(selection + 0.5) * 100 / daysInMonth}%` } as CSSProperties}>
              <strong>{dateLabel(selection)}</strong>
            </div>}
          </div>
          <div className="focus-hours-axis" aria-hidden="true">
            {tickDays.map((day) => <span key={day} style={{ gridColumn: day }}>{day}</span>)}
          </div>
        </div>
        <ul className="time-tracking-legend" role="list">
          <li><i className="time-tracking-key-bars" aria-hidden="true" />{copy.studyBlocksKey}</li>
          {typicalHours && <li className="focus-hours-band-legend">
            <i className="focus-hours-key-band" aria-hidden="true" />{copy.typicalHours}
            <strong>{range(Math.floor(typicalHours.startMinute), Math.ceil(typicalHours.endMinute))}</strong>
          </li>}
        </ul>
        <p className="study-card-note focus-hours-note">
          <Icon name="info" width="16" height="16" />
          <span>{typicalHours && `${copy.typicalHoursExplanation} `}{copy.hoursEstimate}</span>
        </p>
      </> : <p className="focus-hours-empty">{copy.noHours}</p>}
    </section>
  );
}
