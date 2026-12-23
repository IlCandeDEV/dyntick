import { useState, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "./Icons.tsx";
import { RollingDigit } from "./RollingDigit.tsx";

type Direction = "forward" | "backward";

function RollingYear({ year, direction }: { year: string; direction?: Direction }) {
  const [roll, setRoll] = useState({ year, previous: year, direction });
  if (roll.year !== year) {
    setRoll({ year, previous: roll.year, direction });
  }

  const previousDigits = Array.from(roll.previous);
  return <span className="month-navigation-year" data-direction={roll.direction}>
    {Array.from(year).map((digit, index, digits) => {
      const place = digits.length - index;
      return <span key={place} data-roll={digit !== previousDigits.at(-place) || undefined}>
        <RollingDigit digit={digit} />
      </span>;
    })}
  </span>;
}

export function CalendarNavigation({ dateParts, periodKey, copy, onPrevious, onNext }: {
  dateParts: Intl.DateTimeFormatPart[];
  periodKey: string;
  copy: { label: string; previous: string; next: string };
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  const [motion, setMotion] = useState<{ periodKey: string; direction?: Direction }>({ periodKey });
  if (motion.periodKey !== periodKey) {
    setMotion({ periodKey, direction: periodKey > motion.periodKey ? "forward" : "backward" });
  }

  return <div className="calendar-navigation" role="group" aria-label={copy.label}>
    <Button type="button" label={copy.previous} variant="secondary" isIconOnly isDisabled={!onPrevious}
      className="secondary-icon-button calendar-navigation-previous" icon={<Icon name="chevron" />} onClick={onPrevious} />
    <span className="calendar-navigation-label" aria-live="polite" aria-atomic="true">
      <span className="sr-only">{dateParts.map(({ value }) => value).join("")}</span>
      <span className="calendar-navigation-text" aria-hidden="true">
        {dateParts.map(({ type, value }) => type === "month" ? (
          <span className="month-navigation-letters" key={periodKey} data-direction={motion.direction}>
            {Array.from(value).map((letter, index) => (
              <span className="month-navigation-letter" key={index} style={{ "--letter-index": index } as CSSProperties}>{letter}</span>
            ))}
          </span>
        ) : type === "year" ? <RollingYear key="year" year={value} direction={motion.direction} /> : value)}
      </span>
    </span>
    <Button type="button" label={copy.next} variant="secondary" isIconOnly isDisabled={!onNext}
      className="secondary-icon-button" icon={<Icon name="chevron" />} onClick={onNext} />
  </div>;
}
