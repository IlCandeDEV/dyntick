import type { ReactNode } from "react";

export const STUDY_PAGES = ["dashboard", "pomodoro", "activity", "planning", "settings"] as const;
export const STREAK_CARD_ID = "streak";
export const ACTIVITY_DEMO_HASH = "#lab-demo";
export type StudyPage = typeof STUDY_PAGES[number];
export type PageDirection = "forward" | "backward";

export function pageFromHash(): StudyPage {
  if (location.hash === ACTIVITY_DEMO_HASH) return "activity";
  const value = location.hash.slice(1);
  if (value === "study-activity" || value === STREAK_CARD_ID) return "activity";
  return STUDY_PAGES.find((page) => page === value) ?? "dashboard";
}

export function StudyPages({ active, direction, pages }: {
  active: StudyPage | null;
  direction: PageDirection | null;
  pages: Record<StudyPage, ReactNode>;
}) {
  return (
    <>
      {STUDY_PAGES.map((page) => (
        <div key={page} id={`panel-${page}`} className="page-panel" role="tabpanel"
          aria-labelledby={`tab-${page}`} hidden={active !== page} inert={active !== page}
          data-enter={active === page ? direction ?? undefined : undefined}>
          {pages[page]}
        </div>
      ))}
    </>
  );
}
