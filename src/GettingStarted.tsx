import { Button } from "@astryxdesign/core/Button";
import { Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";
import type { StudyPage } from "./StudyPages.tsx";

export function GettingStarted({ hasFocusSession, hasDatedExam, copy, onOpen, onHide }: {
  hasFocusSession: boolean;
  hasDatedExam: boolean;
  copy: Messages;
  onOpen: (page: StudyPage) => void;
  onHide: () => void;
}) {
  const labels = copy.onboarding;
  const tasks = [
    { page: "pomodoro", icon: "timer", done: hasFocusSession, label: labels.firstFocus, action: labels.openPomodoro },
    { page: "planning", icon: "planning", done: hasDatedExam, label: labels.firstExam, action: labels.openPlanning },
  ] as const;
  const completed = tasks.filter((task) => task.done).length;

  return <section className="getting-started" aria-labelledby="getting-started-title">
    <header className="getting-started-header">
      <h2 id="getting-started-title">{labels.gettingStarted}</h2>
      <Button type="button" label={labels.hideChecklist} variant="secondary" className="settings-secondary-action"
        size="sm" onClick={onHide} />
    </header>
    <div className="getting-started-progress">
      <progress value={completed} max={tasks.length} aria-label={labels.checklistProgress(completed, tasks.length)} />
      <span>{labels.checklistProgress(completed, tasks.length)}</span>
    </div>
    <ul className="getting-started-tasks" role="list">
      {tasks.map(({ page, icon, done, label, action }) => <li key={page} data-completed={done}>
        <Icon name={done ? "check" : icon} width="20" height="20" />
        <span>{label}{done && <span className="sr-only">. {labels.done}</span>}</span>
        {!done && <button type="button" className="onboarding-page-link" onClick={() => onOpen(page)}>{action}</button>}
      </li>)}
    </ul>
  </section>;
}
