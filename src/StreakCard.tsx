import { useEffect, useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import { studyStreakMilestones } from "./activity.ts";
import type { Messages } from "./i18n.ts";
import { Icon } from "./Icons.tsx";
import { STREAK_CARD_ID } from "./StudyPages.tsx";

const milestoneIcons = {
  5: "seed",
  7: "germinating-seed",
  14: "sprout",
  30: "leafy-plant",
  60: "flower-bud",
  180: "flower",
  360: "radiant-bloom",
} as const;

export function StreakCard({ active, streak, longestStreak, earnedToday, copy }: {
  active: boolean;
  streak: number;
  longestStreak: number;
  earnedToday: boolean;
  copy: Messages["streak"];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { milestones, next } = studyStreakMilestones(longestStreak);
  const progress = next === null ? undefined : copy.milestoneProgress(streak, next);

  useEffect(() => {
    if (!active) dialog.current?.close();
  }, [active]);

  return (
    <section id={STREAK_CARD_ID} className="streak-card secondary-card" aria-labelledby="streak-title" tabIndex={-1}>
      <header className="streak-heading">
        <h2 id="streak-title">{copy.title}</h2>
        <Button label={copy.milestones} type="button" variant="secondary" size="lg" isIconOnly className="secondary-icon-button streak-milestones-button"
          icon={<Icon name="trophy" />} aria-haspopup="dialog" aria-controls="streak-milestones" onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            const panel = dialog.current;
            panel?.showModal();
            panel?.querySelector("h2")?.focus();
          }} />
      </header>
      <strong className="streak-count" aria-live="polite" aria-atomic="true">
        <span className="streak-flame"><Icon name="flame" width="26" height="26" /></span>
        {copy.days(streak)}
      </strong>
      {next === null ? <p className="streak-milestones-complete"><Icon name="check" width="16" height="16" />{copy.allMilestones}</p> : (
        <div className="streak-milestone-progress">
          <p className="streak-milestone-label">
            <span id="streak-next-milestone">{copy.nextMilestone}</span><span>{progress}</span>
          </p>
          <progress aria-labelledby="streak-next-milestone" aria-valuetext={progress} value={streak} max={next} />
        </div>
      )}
      <div className="streak-details">
        {earnedToday && <p className="streak-celebration">
          <Icon name="check" width="14" height="14" />{copy.celebration}
        </p>}
        <p className="activity-card-note"><Icon name="info" width="14" height="14" />{copy.rule}</p>
      </div>
      <dialog ref={dialog} id="streak-milestones" className="exam-editor" aria-labelledby="streak-milestones-title">
        <h2 id="streak-milestones-title" tabIndex={-1}>{copy.milestones}</h2>
        <ul className="streak-milestone-list" role="list">
          {milestones.map(({ days, earned }) => {
            const label = `${copy.days(days)} · ${earned ? copy.milestoneEarned : copy.milestoneLocked}`;
            return (
              <li key={days} data-earned={earned} data-next={days === next}>
                <button type="button" className="streak-milestone-emblem" aria-label={label}
                  onClick={(event) => event.currentTarget.focus({ preventScroll: true })}>
                  <span className="streak-milestone-glyph">
                    <Icon name={milestoneIcons[days]} width="36" height="36" strokeWidth="1.65" />
                  </span>
                </button>
                <span className="streak-milestone-caption" aria-hidden="true">{label}</span>
                {!earned && <Icon name="lock" className="streak-milestone-lock" width="14" height="14" />}
              </li>
            );
          })}
        </ul>
        <form method="dialog">
          <footer className="exam-editor-actions">
            <Button label={copy.close} type="submit" variant="primary" className="save-button" />
          </footer>
        </form>
      </dialog>
    </section>
  );
}
