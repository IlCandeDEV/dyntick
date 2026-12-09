import { Component, Suspense, useState, type ReactNode } from "react";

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

class PageLoadBoundary extends Component<{ error: string; reload: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    return this.state.failed ? <div className="sync-alert">
      <p role="alert">{this.props.error}</p>
      <button type="button" onClick={() => location.reload()}>{this.props.reload}</button>
    </div> : this.props.children;
  }
}

export function StudyPages({ active, direction, pages, messages }: {
  active: StudyPage | null;
  direction: PageDirection | null;
  pages: Record<StudyPage, ReactNode>;
  messages: { tabLoadError: string; reloadPage: string };
}) {
  const [visited, setVisited] = useState<readonly StudyPage[]>(() => active ? [active] : []);
  if (active && !visited.includes(active)) setVisited([...visited, active]);

  // The shared boundary keeps the visible tab rendered during navigation to a lazy tab.
  return (
    <Suspense fallback={null}>
      {STUDY_PAGES.map((page) => (
        <div key={page} id={`panel-${page}`} className="page-panel" role="tabpanel"
          aria-labelledby={`tab-${page}`} hidden={active !== page} inert={active !== page}
          data-enter={active === page ? direction ?? undefined : undefined}>
          {visited.includes(page) && (
            <PageLoadBoundary error={messages.tabLoadError} reload={messages.reloadPage}>
              {pages[page]}
            </PageLoadBoundary>
          )}
        </div>
      ))}
    </Suspense>
  );
}
