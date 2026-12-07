import { useLayoutEffect, useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { BrandMark, Icon } from "./Icons.tsx";
import type { Messages } from "./i18n.ts";

export const ONBOARDING_PAGES = ["settings", "pomodoro", "activity", "planning"] as const;
export type OnboardingPage = typeof ONBOARDING_PAGES[number];

export function OnboardingDialog({ copy, onStart, onDismiss }: {
  copy: Messages;
  onStart: (page: OnboardingPage) => void;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const labels = copy.onboarding;
  const goals = [
    { page: "settings", icon: "settings", label: labels.settingsGoal },
    { page: "pomodoro", icon: "timer", label: labels.studyGoal },
    { page: "planning", icon: "planning", label: labels.planGoal },
  ] as const;
  useLayoutEffect(() => {
    openDialog(dialog.current);
    heading.current?.focus({ preventScroll: true });
  }, []);

  const dismiss = () => closeDialog(dialog.current, onDismiss);
  return <dialog ref={dialog} className="onboarding-dialog" aria-labelledby="onboarding-title"
    onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }}>
    <header className="onboarding-header">
      <span className="brand-mark" aria-hidden="true"><BrandMark /></span>
      <h2 id="onboarding-title">{labels.title}</h2>
    </header>
    <div className="onboarding-welcome">
      <h3 ref={heading} tabIndex={-1}>{labels.chooseGoal}</h3>
      <p>{labels.settingsFirst}</p>
      <div className="onboarding-goals">
        {goals.map(({ page, icon, label }) => <Button key={page} type="button" label={label}
          variant="secondary" className="settings-secondary-action"
          icon={<Icon name={icon} width="20" height="20" />} onClick={() => closeDialog(dialog.current, () => onStart(page))} />)}
      </div>
    </div>
    <div className="onboarding-actions">
      <Button type="button" label={labels.skip} variant="secondary" className="settings-secondary-action" onClick={dismiss} />
    </div>
  </dialog>;
}
