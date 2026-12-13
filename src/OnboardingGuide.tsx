import { useLayoutEffect, useRef } from "react";
import { Button } from "@astryxdesign/core/Button";
import type { OnboardingPage } from "./OnboardingDialog.tsx";
import { ONBOARDING_INSET, placeOnboardingTip } from "./onboardingPosition.ts";
import type { Messages } from "./i18n.ts";

const INSTRUCTION_ID = "onboarding-guide-instruction";
const ACTIVITY_DAY = "button.activity-cell";
const ACTIVITY_YEAR = ".activity-year [role='combobox']";
export const SETTINGS_TOUR_STEPS = ["planningYear", "creditSystem", "gradeSystem", "examPeriods", "savePreferences"] as const;
type SettingsTourStep = typeof SETTINGS_TOUR_STEPS[number];
export type OnboardingStep = OnboardingPage | SettingsTourStep;

export function isSettingsTourStep(step: OnboardingStep | undefined): step is SettingsTourStep {
  return SETTINGS_TOUR_STEPS.some((setting) => setting === step);
}

export const ONBOARDING_CONTROLS = {
  pomodoro: "#pomodoro-primary-action",
  activity: `${ACTIVITY_DAY}, ${ACTIVITY_YEAR}`,
  planning: "#planning-add-exam",
  settings: "input[name='focusMinutes']",
  planningYear: ".planning-year-setting [role='combobox']",
  creditSystem: ".planning-credit-setting [role='combobox']",
  gradeSystem: ".planning-grade-setting [role='combobox']",
  examPeriods: ".settings-exam-period-list button",
  savePreferences: ".settings-footer button[type='submit']",
} as const;

function findControl(panel: HTMLElement, stepId: OnboardingStep) {
  if (stepId === "activity") {
    return panel.querySelector<HTMLElement>(`${ACTIVITY_DAY}[aria-pressed='true']`) ??
      panel.querySelector<HTMLElement>(ACTIVITY_YEAR);
  }
  return panel.querySelector<HTMLElement>(ONBOARDING_CONTROLS[stepId]);
}

function describeControl(target: HTMLElement, described: boolean) {
  const ids = (target.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id && id !== INSTRUCTION_ID);
  if (described) ids.push(INSTRUCTION_ID);
  if (ids.length) target.setAttribute("aria-describedby", ids.join(" "));
  else target.removeAttribute("aria-describedby");
  target.toggleAttribute("data-onboarding-target", described);
}

export function OnboardingGuide({ copy, page, stepId, tabLabel, opened, usedControl, timerButtonLabel, step, total, onNext, onExit }: {
  copy: Messages;
  page: OnboardingPage;
  stepId: OnboardingStep;
  tabLabel: string;
  opened: boolean;
  usedControl: boolean;
  timerButtonLabel: string;
  step: number;
  total: number;
  onNext: () => void;
  onExit: () => void;
}) {
  const guide = useRef<HTMLElement>(null);
  const halo = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLElement | null>(null);
  const labels = copy.onboarding;
  const instruction = !opened ? labels.selectTab(tabLabel) : usedControl ? labels.afterControl[stepId]
    : stepId === "pomodoro" ? labels.pomodoro(timerButtonLabel) : labels[stepId];

  const revealTarget = () => {
    const control = target.current;
    if (control instanceof HTMLButtonElement) control.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "center", behavior: "instant" });
  };

  useLayoutEffect(() => {
    const tip = guide.current;
    const highlight = halo.current;
    const panel = document.getElementById(`panel-${page}`);
    if (!tip || !highlight || !panel) return;

    let frame = 0;
    let revealed = false;
    const resize = new ResizeObserver(schedule);
    const viewport = window.visualViewport;
    const attributes = new MutationObserver(schedule);
    resize.observe(tip);
    attributes.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-pressed"] });

    function schedule() {
      if (!frame) frame = requestAnimationFrame(position);
    }

    function position() {
      frame = 0;
      if (!tip || !highlight || !panel) return;
      const control = opened ? findControl(panel, stepId) : document.getElementById(`tab-${page}`);
      if (target.current !== control) {
        if (target.current) {
          resize.unobserve(target.current);
          describeControl(target.current, false);
        }
        target.current = control;
        if (control) {
          describeControl(control, true);
          resize.observe(control);
          if (!revealed) {
            revealed = true;
            revealTarget();
          }
        }
      }

      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = Math.min(viewport?.width ?? window.innerWidth, document.documentElement.clientWidth);
      const height = viewport?.height ?? window.innerHeight;
      tip.style.width = `${Math.min(328, width - 2 * ONBOARDING_INSET)}px`;
      tip.style.setProperty("--onboarding-tip-max-height", `${height - 2 * ONBOARDING_INSET}px`);
      const bounds = control?.getBoundingClientRect() ?? new DOMRect();
      const visible = { left, top, width, height, right: left + width, bottom: top + height };
      const placement = placeOnboardingTip(bounds, visible, { width: tip.offsetWidth, height: tip.offsetHeight }, !opened);
      const radius = control && placement.anchorVisible ? getComputedStyle(control).borderRadius : null;
      const moving = opened && panel.getAnimations().some((animation) => animation.playState === "running");

      if (placement.maxHeight !== undefined) tip.style.setProperty("--onboarding-tip-max-height", `${placement.maxHeight - 2}px`);
      tip.style.setProperty("--onboarding-tip-x", `${placement.x}px`);
      tip.style.setProperty("--onboarding-tip-y", `${placement.y}px`);
      tip.dataset.placement = placement.side;
      tip.toggleAttribute("data-anchor-offscreen", !!control && !placement.anchorVisible);
      if ("arrowX" in placement) {
        tip.style.setProperty("--onboarding-arrow-x", `${placement.arrowX}px`);
        tip.style.setProperty("--onboarding-arrow-y", `${placement.arrowY}px`);
      }
      highlight.hidden = !placement.anchorVisible;
      if (radius !== null) {
        highlight.style.translate = `${bounds.left - 3}px ${bounds.top - 3}px`;
        highlight.style.width = `${bounds.width + 6}px`;
        highlight.style.height = `${bounds.height + 6}px`;
        highlight.style.borderRadius = radius;
      }
      if (moving) schedule();
    }

    position();
    schedule();
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      attributes.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      if (target.current) describeControl(target.current, false);
      target.current = null;
    };
  }, [opened, page, stepId]);

  return <>
    <div className="onboarding-highlight" ref={halo} data-used={usedControl || undefined} aria-hidden="true" />
    <section ref={guide} className="onboarding-guide" aria-labelledby="onboarding-guide-title">
      <div className="onboarding-guide-body">
        <div className="onboarding-guide-heading">
          <h2 id="onboarding-guide-title">{labels.guideTitle}</h2>
          <span>{labels.guideProgress(step, total)}</span>
        </div>
        <p id={INSTRUCTION_ID} role="status">{instruction}</p>
        <button type="button" className="onboarding-page-link onboarding-reveal" onClick={revealTarget}>{labels.showControl}</button>
        <div className="onboarding-actions">
          <Button type="button" label={labels.exitTour} variant="secondary" className="settings-secondary-action" onClick={onExit} />
          {opened && <Button type="button" label={!usedControl ? labels.skipStep : step === total ? labels.done : labels.next}
            variant="primary" className="save-button" onClick={onNext} />}
        </div>
      </div>
    </section>
  </>;
}
