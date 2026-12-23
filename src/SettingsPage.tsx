import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { Icon } from "./Icons.tsx";
import { LanguagePicker } from "./LanguagePicker.tsx";
import { motion } from "./motion.ts";
import { desktopNotificationPermission, previewDesktopNotification, requestDesktopNotificationPermission } from "./notifications.ts";
import { RangeSlider } from "./RangeSlider.tsx";
import { RollingDigit } from "./RollingDigit.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import { useSwitchFeedback } from "./useSwitchFeedback.ts";
import { isWeekStart, WEEK_STARTS } from "./week.ts";
import {
  DEFAULT_PREFERENCES, formatDisplayName, HOUR_FORMATS, isActivityYear, isHourFormat, isTimerMinutes,
  MAX_CYCLE_SESSIONS, MAX_DISPLAY_NAME_LENGTH, MAX_TIMER_MINUTES, scaleBreakDurations, TIMER_DURATION_KEYS, type Preferences, type TimerDurations,
} from "./timer.ts";
import { messagesFor, type Messages } from "./i18n.ts";
import {
  CREDIT_SYSTEMS, DATE_FORMATS, DEFAULT_SESSION_MONTHS, EXAM_MONTHS, EXAM_SESSIONS, GRADE_SYSTEMS, formatAcademicYear, formatSessionMonths,
  isCreditSystem, isDateFormat, isGradeSystem, isPlanningYear, type ExamMonth, type ExamSession, type MonthLabel,
  type SessionMonths, type SessionMonthsAction,
} from "./planning.ts";

type PlanningCopy = Messages["planning"];
type SaveFeedback = "idle" | "unconfirmed" | { savedAt: number; fading?: true };
type PreferenceChange = { patch: Partial<Preferences>; months?: Partial<SessionMonths> };
const NUMBER_FIELDS = [...TIMER_DURATION_KEYS, "longBreakInterval"] as const;
type NotificationPreview = "pending" | Awaited<ReturnType<typeof previewDesktopNotification>>;
export type PreferenceAction = "planningYear" | "creditSystem" | "gradeSystem";

interface Props {
  preferences: Preferences;
  activityYears: readonly number[];
  planningYears: readonly number[];
  sessionMonths: Readonly<SessionMonths>;
  monthLabels: readonly MonthLabel[];
  active: boolean;
  status: string;
  onSave: (preferences: Preferences, sessionMonths?: Readonly<SessionMonths>) => Promise<boolean>;
  busy: boolean;
  onRestartTour: () => void;
  disabled?: boolean;
  clickSound: boolean;
  clickVolume: number;
  onClickVolumeChange: (volume: number) => void;
  onClickSoundChange: (enabled: boolean) => void;
  onPreviewSound: () => Promise<boolean>;
  onPreferenceAction: (action: PreferenceAction) => void;
}

function sameMonths(left: readonly ExamMonth[], right: readonly ExamMonth[]): boolean {
  return left.length === right.length && left.every((month, index) => month === right[index]);
}

function SessionMonthsEditor({ session, months, labels, copy, disabled, status, onChange, onDismiss }: {
  session: ExamSession;
  months: readonly ExamMonth[];
  labels: readonly MonthLabel[];
  copy: PlanningCopy;
  disabled: boolean;
  status: string;
  onChange: (action: SessionMonthsAction) => void;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [initialMonths] = useState(months);
  const [selected, setSelected] = useState(months);
  const [submitted, setSubmitted] = useState<readonly ExamMonth[] | null>(null);
  const canSave = !disabled && selected.length > 0 && !sameMonths(selected, initialMonths);
  const dismiss = useCallback(() => closeDialog(dialog.current, onDismiss), [onDismiss]);

  useLayoutEffect(() => {
    const element = dialog.current;
    openDialog(element);
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (submitted && sameMonths(submitted, months)) dismiss();
  }, [months, dismiss, submitted]);

  return (
    <dialog ref={dialog} className="exam-editor session-month-editor" aria-labelledby="session-months-title" onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }}>
      <h2 id="session-months-title">{copy.sessions[session]}</h2>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        if (sameMonths(selected, months)) { dismiss(); return; }
        setSubmitted(selected);
        onChange({ type: "session.months", session, months: selected });
      }}>
        <fieldset disabled={disabled}>
          <legend>{copy.selectMonths}</legend>
          <div className="session-month-options">
            {labels.map(({ month, full }, index) => <label key={month} className="session-month-option">
              <input type="checkbox" checked={selected.includes(month)} autoFocus={index === 0} onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((current) => EXAM_MONTHS.filter((value) => value === month ? checked : current.includes(value)));
              }} />
              <span>{full}</span>
            </label>)}
          </div>
        </fieldset>
        <p className="exam-editor-status" role="status">{status}</p>
        <footer className="exam-editor-actions">
          <Button label={copy.cancel} type="button" variant="ghost" onClick={dismiss} />
          <Button label={copy.saveMonths} type="submit" variant="primary" className="save-button" isDisabled={!canSave} />
        </footer>
      </form>
    </dialog>
  );
}

export const SettingsPage = memo(function SettingsPage({ preferences, activityYears, planningYears, sessionMonths, monthLabels, active, status, onPreferenceAction,
  onSave, busy, onRestartTour, clickSound, onClickSoundChange, clickVolume, onClickVolumeChange, onPreviewSound, disabled = false }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const proportionFeedback = useSwitchFeedback();
  const soundFeedback = useSwitchFeedback();
  const clickSoundFeedback = useSwitchFeedback();
  const soundControlsDisabled = disabled || !clickSound || clickVolume === 0;
  const notificationFeedback = useSwitchFeedback();
  const [notificationPermission, setNotificationPermission] = useState(desktopNotificationPermission);
  const [notificationPreview, setNotificationPreview] = useState<NotificationPreview | null>(null);
  const previewAttempt = useRef(0);
  const [soundUnavailable, setSoundUnavailable] = useState(false);
  const [monthSession, setMonthSession] = useState<ExamSession | null>(null);
  const [queued, setQueued] = useState<PreferenceChange | null>(null);
  const [submitted, setSubmitted] = useState<PreferenceChange | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<SaveFeedback>("idle");
  const [invalidNumber, setInvalidNumber] = useState<string | null>(null);
  const {
    theme, language, creditSystem, gradeSystem, dateFormat, hourFormat, activityYear, weekStart, planningYear,
    durationProportions, soundEnabled: sound, notificationsEnabled: notifications, autoStartBreaks, autoStartFocus,
  } = { ...preferences, ...submitted?.patch, ...queued?.patch };
  const shownSessionMonths = { ...sessionMonths, ...submitted?.months, ...queued?.months };
  const enqueue = (patch: Partial<Preferences>, months?: Partial<SessionMonths>) => {
    setQueued((current) => ({
      patch: { ...current?.patch, ...patch },
      months: months ? { ...current?.months, ...months } : current?.months,
    }));
  };

  // Serialize writes and apply only edited fields to the latest shared preferences.
  useEffect(() => {
    if (!queued || submitted || disabled || busy) return;
    setSubmitted(queued);
    setQueued(null);
    setSaveFeedback("idle");
    const months = queued.months ? { ...sessionMonths, ...queued.months } : undefined;
    void onSave({ ...preferences, ...queued.patch }, months).then((saved) => {
      setSubmitted(null);
      setSaveFeedback(saved ? { savedAt: performance.now() } : "unconfirmed");
    });
  }, [busy, disabled, onSave, preferences, queued, sessionMonths, submitted]);

  const confirmation = typeof saveFeedback === "object" ? saveFeedback : null;
  const saving = !disabled && Boolean(queued || submitted);
  const feedbackState = disabled && status ? "unconfirmed"
    : saving ? "saving" : typeof saveFeedback === "object" ? "saved" : saveFeedback;
  const copy = messagesFor(preferences.language);
  const saveMessage = saving ? copy.preferencesSaving : feedbackState === "saved" ? copy.preferencesSaved
    : feedbackState === "unconfirmed" ? status : "";
  const notificationStatus = notifications ? (
    notificationPermission === "insecure" ? copy.notificationInsecure
      : notificationPermission === "denied" ? copy.notificationBlocked
      : notificationPermission === "unavailable" ? copy.notificationUnavailable
      : notificationPermission === "default" ? copy.notificationPermissionHint
      : notificationPreview ? copy.notificationPreviewStatus[notificationPreview] : ""
  ) : "";
  const dismissMonths = useCallback(() => setMonthSession(null), []);
  const allowNotifications = async () => {
    const permission = await requestDesktopNotificationPermission();
    setNotificationPermission(permission);
    return permission;
  };
  const clearNotificationPreview = useCallback(() => {
    previewAttempt.current++;
    setNotificationPreview(null);
  }, []);
  const previewNotification = async () => {
    if (!notifications || disabled || notificationPreview === "pending") return;
    const attempt = ++previewAttempt.current;
    setNotificationPreview("pending");
    const permission = await allowNotifications();
    if (attempt !== previewAttempt.current) return;
    const result = permission === "granted" ? await previewDesktopNotification(preferences.language) : null;
    if (attempt === previewAttempt.current) setNotificationPreview(result);
  };

  useEffect(() => { if (!active || !notifications) clearNotificationPreview(); }, [active, notifications, clearNotificationPreview]);
  useEffect(() => {
    if (!active) return;
    const sync = () => setNotificationPermission(desktopNotificationPermission());
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [active]);
  useEffect(() => { if (!active) dismissMonths(); }, [active, dismissMonths]);
  useEffect(() => {
    if (typeof saveFeedback !== "object") return;
    const { fading } = saveFeedback;
    const next: SaveFeedback = fading ? "idle" : { ...saveFeedback, fading: true };
    const timeout = window.setTimeout(() => {
      setSaveFeedback((current) => current === saveFeedback ? next : current);
    }, fading ? motion.saveConfirmation.fadeDuration : motion.saveConfirmation.visibleDuration);
    return () => window.clearTimeout(timeout);
  }, [saveFeedback]);
  const numberErrorId = (name: string) => invalidNumber === name ? `settings-${name}-error` : undefined;
  const numberError = (name: string, max: number) => {
    const id = numberErrorId(name);
    return id && <p className="settings-number-error" id={id} role="alert">{copy.timerWholeRange(max)}</p>;
  };

  const updateBreakInputs = (focusMinutes: number, baseline: TimerDurations) => {
    if (!isTimerMinutes(focusMinutes)) return;
    for (const [name, minutes] of Object.entries(scaleBreakDurations(focusMinutes, baseline))) {
      const input = form.current?.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.value = String(minutes);
    }
  };

  const changeDurationProportions = (enabled: boolean) => {
    proportionFeedback.cancel();
    if (!enabled) {
      enqueue({ durationProportions: null });
      return;
    }
    const duration = (key: keyof TimerDurations) => {
      const input = form.current?.elements.namedItem(key);
      const minutes = input instanceof HTMLInputElement ? input.valueAsNumber : NaN;
      return isTimerMinutes(minutes) ? minutes : preferences[key];
    };
    const baseline = {
      focusMinutes: duration("focusMinutes"),
      shortBreakMinutes: duration("shortBreakMinutes"),
      longBreakMinutes: duration("longBreakMinutes"),
    };
    enqueue({ ...baseline, durationProportions: baseline });
  };

  const commitInput = (input: HTMLInputElement) => {
    if (disabled || input.disabled) return;
    if (input.name === "displayName") {
      const displayName = formatDisplayName(input.value);
      input.value = displayName;
      if (displayName !== (queued?.patch.displayName ?? submitted?.patch.displayName ?? preferences.displayName)) enqueue({ displayName });
      return;
    }
    const name = NUMBER_FIELDS.find(field => field === input.name);
    if (!name) return;
    if (!input.validity.valid) {
      setInvalidNumber(name);
      return;
    }
    if (input.valueAsNumber !== (queued?.patch[name] ?? submitted?.patch[name] ?? preferences[name])) {
      enqueue({ [name]: input.valueAsNumber });
    }
  };

  const restoreDefaults = () => {
    setInvalidNumber(null);
    for (const key of [...NUMBER_FIELDS, "displayName"] as const) {
      const input = form.current?.elements.namedItem(key);
      if (input instanceof HTMLInputElement) input.value = String(DEFAULT_PREFERENCES[key]);
    }
    clearNotificationPreview();
    setSoundUnavailable(false);
    enqueue(DEFAULT_PREFERENCES, DEFAULT_SESSION_MONTHS);
  };

  return (
    <div className="settings-page" data-testid="settings-page">
      <section className="settings-surface" aria-labelledby="settings-title">
        <header className="settings-header">
          <h2 id="settings-title">{copy.settingsLink}</h2>
        </header>
        <form ref={form} noValidate onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          commitInput(event.target);
        }} onInput={(event) => {
          const input = event.target;
          if (input instanceof HTMLInputElement && input.name === invalidNumber && input.validity.valid) setInvalidNumber(null);
        }}>
          <section className="settings-category" aria-labelledby="settings-general-title">
            <h3 id="settings-general-title">{copy.settingsGeneral}</h3>
            <div className="settings-select-row">
              <SelectMenu label={copy.appearance} icon={theme === "system" ? "display" : theme === "light" ? "sun" : "moon"}
                isLabelHidden={false} isDisabled={disabled} value={theme} options={[
                  { value: "system", label: copy.systemTheme },
                  { value: "light", label: copy.light },
                  { value: "dark", label: copy.dark },
                ]} onChange={(value) => {
                  if (value === "system" || value === "light" || value === "dark") {
                    enqueue({ theme: value });

                  }
                }} />
              <SelectMenu label={copy.dateFormatLabel} icon="calendar" isLabelHidden={false} isDisabled={disabled} value={dateFormat}
                options={DATE_FORMATS.map((format) => ({ value: format, label: `${copy.dateFormatNames[format]} (${copy.datePatterns[format]})` }))}
                onChange={(value) => {
                  if (isDateFormat(value)) {
                    enqueue({ dateFormat: value });

                  }
                }} />
              <SelectMenu label={copy.hourFormatLabel} icon="timer" isLabelHidden={false} isDisabled={disabled} value={hourFormat}
                options={HOUR_FORMATS.map((format) => ({ value: format, label: copy.hourFormatNames[format] }))}
                onChange={(value) => {
                  if (isHourFormat(value)) {
                    enqueue({ hourFormat: value });

                  }
                }} />
              <LanguagePicker language={language} label={copy.languageSelector} disabled={disabled}
                onChange={(value) => {
                  enqueue({ language: value });

                }} />
              <label className="field settings-display-name">
                <span>{copy.displayNameLabel}</span>
                <input type="text" name="displayName" key={preferences.displayName} defaultValue={preferences.displayName}
                  placeholder={copy.displayNamePlaceholder}
                  maxLength={MAX_DISPLAY_NAME_LENGTH} autoComplete="nickname" autoCapitalize="sentences" disabled={disabled}
                  onBlur={(event) => commitInput(event.currentTarget)} />
              </label>
            </div>
            <div ref={clickSoundFeedback.ref} className="settings-click-sound" data-click-sound-switch="">
              <Switch label={copy.clickSoundLabel} value={clickSound} onChange={(value) => {
                clickSoundFeedback.cancel();
                onClickSoundChange(value);
              }}
                labelPosition="start" labelSpacing="spread" width="100%" />
              <div className="field settings-click-volume" {...clickSoundFeedback.lockedControlProps(!clickSound)}>
                <div className="settings-click-volume-heading">
                  <span>{copy.clickVolumeLabel}</span>
                  <strong className="settings-click-volume-value" aria-hidden="true">
                    {String(clickVolume).split("").map((digit, index, digits) => <RollingDigit key={digits.length - index} digit={digit} />)}
                    <span>%</span>
                  </strong>
                </div>
                <RangeSlider label={copy.clickVolumeLabel} min={0} max={100} step={5} value={clickVolume}
                  disabled={!clickSound} format={(value) => `${value}%`} onChange={onClickVolumeChange} />
              </div>
            </div>
          </section>
          <section className="settings-category" aria-labelledby="settings-pomodoro-title">
            <h3 id="settings-pomodoro-title">Pomodoro</h3>
            <div className="settings-pomodoro-fields">
              <fieldset className="settings-fieldset" disabled={disabled}>
                <legend>{copy.durationLegend}</legend>
                <div className="settings-select-row duration-fields">
                  {([
                    ["focusMinutes", copy.modeLabels.focus],
                    ["shortBreakMinutes", copy.modeLabels.shortBreak],
                    ["longBreakMinutes", copy.modeLabels.longBreak],
                  ] as const).map(([name, label]) => {
                    const locked = durationProportions !== null && name !== "focusMinutes";
                    return (
                      <div key={name}>
                        <label className="field" {...proportionFeedback.lockedControlProps(locked && !disabled)}>
                          <span>{label}</span>
                          <span className="number-field">
                            <input type="number" name={name} min="1" max={MAX_TIMER_MINUTES} step="1" required
                              key={preferences[name]} defaultValue={preferences[name]} inputMode="numeric" disabled={locked}
                              aria-invalid={invalidNumber === name || undefined} aria-describedby={numberErrorId(name)}
                              onBlur={(event) => commitInput(event.currentTarget)}
                              onChange={name === "focusMinutes" && durationProportions
                                ? (event) => updateBreakInputs(event.currentTarget.valueAsNumber, durationProportions)
                                : undefined} />
                            <span aria-hidden="true">min</span>
                          </span>
                        </label>
                        {numberError(name, MAX_TIMER_MINUTES)}
                      </div>
                    );
                  })}
                  <div>
                    <label className="field interval-field">
                      <span>{copy.longBreakEvery}</span>
                      <span className="number-field">
                        <input type="number" name="longBreakInterval" min="1" max={MAX_CYCLE_SESSIONS} step="1" required
                          key={preferences.longBreakInterval} defaultValue={preferences.longBreakInterval} inputMode="numeric"
                          onBlur={(event) => commitInput(event.currentTarget)}
                          aria-invalid={invalidNumber === "longBreakInterval" || undefined} aria-describedby={numberErrorId("longBreakInterval")} />
                        <span aria-hidden="true">{copy.sessionsUnit}</span>
                      </span>
                    </label>
                    {numberError("longBreakInterval", MAX_CYCLE_SESSIONS)}
                  </div>
                </div>
                <div ref={proportionFeedback.ref} className="duration-proportions-setting">
                  <Switch label={copy.keepTimeProportion} value={durationProportions !== null} onChange={changeDurationProportions}
                    labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-proportion-hint" />
                </div>
                <p className="study-card-note duration-note">
                  <Icon name="info" width="16" height="16" />
                  <span>{copy.durationHint} <span id="timer-proportion-hint">{copy.keepTimeProportionHint}</span></span>
                </p>
              </fieldset>
              <div className="settings-pomodoro-options">
                <fieldset className="settings-fieldset" disabled={disabled}>
                  <legend>{copy.autoStartLegend}</legend>
                  <div className="timer-autostart">
                    <Switch label={copy.autoStartBreaks} value={autoStartBreaks} onChange={(value) => enqueue({ autoStartBreaks: value })}
                      labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-autostart-alerts" />
                    <Switch label={copy.autoStartFocus} value={autoStartFocus} onChange={(value) => enqueue({ autoStartFocus: value })}
                      labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-autostart-alerts" />
                  </div>
                  <p className="study-card-note" id="timer-autostart-alerts">
                    <Icon name="info" width="16" height="16" /><span>{copy.autoStartAlerts}</span>
                  </p>
                </fieldset>
                <div {...clickSoundFeedback.lockedControlProps(!clickSound)}>
                  <fieldset className="settings-fieldset" disabled={soundControlsDisabled}>
                    <legend>{copy.soundLegend}</legend>
                    <div ref={soundFeedback.ref} className="sound-setting">
                      <Switch label={copy.soundLabel} value={sound} onChange={(value) => {
                        if (soundControlsDisabled) return;
                        soundFeedback.cancel();
                        enqueue({ soundEnabled: value });
                      }}
                        labelPosition="start" labelSpacing="spread" width="100%" />
                      <div className="sound-preview" data-no-click-sound="" {...soundFeedback.lockedControlProps(!sound && !soundControlsDisabled)}>
                        <Button label={copy.previewSound} type="button" variant="secondary" size="sm" isDisabled={!sound || soundControlsDisabled}
                          className="settings-secondary-action" icon={<Icon name="sound" width="16" height="16" />}
                          onClick={async () => {
                            if (!sound || soundControlsDisabled) return;
                            const available = await onPreviewSound();
                            setSoundUnavailable(!available);
                          }} />
                      </div>
                      <p className="field-hint" role="status">{soundUnavailable ? copy.soundUnavailable : ""}</p>
                      <p className="study-card-note"><Icon name="info" width="16" height="16" /><span>{copy.soundVolumeHint}</span></p>
                    </div>
                  </fieldset>
                </div>
                <fieldset className="settings-fieldset" disabled={disabled}>
                  <legend>{copy.notificationLegend}</legend>
                  <div ref={notificationFeedback.ref} className="notification-setting">
                    <Switch label={copy.notificationLabel} value={notifications} onChange={(value) => {
                      notificationFeedback.cancel();
                      clearNotificationPreview();
                      enqueue({ notificationsEnabled: value });

                      if (value) void allowNotifications();
                    }}
                      labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="notification-hint" />
                    <div className="notification-actions">
                      <div className="notification-preview" {...notificationFeedback.lockedControlProps(!notifications && !disabled)}>
                        <Button label={copy.notificationPreview} type="button" variant="secondary" size="sm"
                          isDisabled={disabled || !notifications || notificationPreview === "pending"}
                          className="settings-secondary-action" icon={<Icon name="display" width="16" height="16" />} onClick={previewNotification} />
                      </div>
                      {notifications && notificationPermission === "default" && notificationPreview !== "pending" && (
                        <Button label={copy.notificationAllow} type="button" variant="secondary" size="sm"
                          className="settings-secondary-action" onClick={() => {
                            clearNotificationPreview();
                            void allowNotifications();
                          }} />
                      )}
                    </div>
                    <p className="study-card-note" id="notification-hint">
                      <Icon name="info" width="16" height="16" />
                      <span>{copy.notificationHint}</span>
                    </p>
                    <p className="field-hint" role="status">{notificationStatus}</p>
                  </div>
                </fieldset>
              </div>
            </div>
          </section>
          <section className="settings-category" aria-labelledby="settings-activity-title">
            <h3 id="settings-activity-title">{copy.activityLink}</h3>
            <div className="settings-select-row">
              <SelectMenu label={copy.defaultActivityYear} icon="calendar"
                isLabelHidden={false} isDisabled={disabled} value={activityYear === null ? "current" : String(activityYear)}
                options={[
                  { value: "current", label: copy.currentActivityYear },
                  ...activityYears.map((year) => ({ value: String(year), label: String(year) })),
                ]} onChange={(value) => {
                  const year = Number(value);
                  if (value === "current") enqueue({ activityYear: null });
                  else if (isActivityYear(year)) enqueue({ activityYear: year });

                }} />
              <SelectMenu label={copy.weekStartLabel} icon="calendar" isLabelHidden={false} isDisabled={disabled} value={weekStart}
                options={WEEK_STARTS.map((value) => ({ value, label: copy.weekStarts[value] }))} onChange={(value) => {
                  if (!isWeekStart(value)) return;
                  enqueue({ weekStart: value });

                }} />
            </div>
          </section>
          <section className="settings-category" aria-labelledby="settings-planning-title">
            <h3 id="settings-planning-title">{copy.planning.title}</h3>
            <div className="settings-select-row">
              <SelectMenu label={copy.planning.defaultPlanningYear} icon="calendar" className="planning-year-setting"
                isLabelHidden={false} isDisabled={disabled} value={planningYear === null ? "current" : String(planningYear)}
                options={[
                  { value: "current", label: copy.planning.currentAcademicYear },
                  ...planningYears.map((year) => ({ value: String(year), label: formatAcademicYear(year) })),
                ]} onChange={(value) => {
                  const year = Number(value);
                  if (value === "current") enqueue({ planningYear: null });
                  else if (isPlanningYear(year)) enqueue({ planningYear: year });
                  else return;

                  onPreferenceAction("planningYear");
                }} />
              <SelectMenu label={copy.planning.creditSystem} icon="graduation-cap" className="planning-credit-setting"
                isLabelHidden={false} isDisabled={disabled} value={creditSystem}
                options={CREDIT_SYSTEMS.map((system) => ({ value: system, label: copy.planning.creditSystemNames[system] }))}
                onChange={(value) => {
                  if (isCreditSystem(value)) {
                    enqueue({ creditSystem: value });

                    onPreferenceAction("creditSystem");
                  }
                }} />
              <SelectMenu label={copy.planning.gradeSystem} icon="medal" className="planning-grade-setting"
                isLabelHidden={false} isDisabled={disabled} value={gradeSystem}
                options={GRADE_SYSTEMS.map((system) => ({ value: system, label: copy.planning.gradeSystemNames[system] }))}
                onChange={(value) => {
                  if (isGradeSystem(value)) {
                    enqueue({ gradeSystem: value });

                    onPreferenceAction("gradeSystem");
                  }
                }} />
            </div>
            <section className="settings-exam-periods" aria-labelledby="settings-exam-periods-title">
              <h4 id="settings-exam-periods-title">{copy.planning.examPeriods}</h4>
              <ul className="settings-exam-period-list" role="list">
                {EXAM_SESSIONS.map((session) => (
                  <li key={session}>
                    <div>
                      <h5>{copy.planning.sessions[session]}</h5>
                      <p>{formatSessionMonths(shownSessionMonths[session], monthLabels)}</p>
                    </div>
                    <Button label={copy.planning.editMonths} type="button" variant="secondary" size="sm" className="settings-secondary-action"
                      aria-label={copy.planning.editSessionMonths(copy.planning.sessions[session])} aria-haspopup="dialog"
                      isDisabled={disabled} onClick={() => setMonthSession(session)} />
                  </li>
                ))}
              </ul>
            </section>
          </section>
          <footer className="settings-footer">
            <div className="settings-save-feedback" data-saving={saving} role="status" aria-atomic="true">
              <p className="study-card-note settings-autosave-note" aria-hidden={feedbackState !== "idle" || undefined}>
                <Icon name="info" width="16" height="16" /><span>{copy.preferencesAutoSave}</span>
              </p>
              {saveMessage && <span className="settings-save-message" data-state={feedbackState}
                data-fading={confirmation?.fading} key={confirmation?.savedAt ?? feedbackState}>
                <span className="settings-save-symbol" aria-hidden="true">
                  {saving ? <span className="settings-save-spinner" />
                    : <Icon name={feedbackState === "saved" ? "check" : "info"} width="15" height="15" />}
                </span>
                <span>{saveMessage}</span>
              </span>}
            </div>
            <div className="settings-footer-actions">
              <HoldActionButton label={copy.holdToRestoreDefaults} className="settings-secondary-action"
                onHold={restoreDefaults} disabled={disabled || saving || !active || monthSession !== null} />
              <HoldActionButton label={copy.restartTutorial} className="settings-secondary-action"
                onHold={onRestartTour} disabled={!active || monthSession !== null} />
            </div>
          </footer>
        </form>
      </section>
      <aside className="keyboard-tips" aria-labelledby="keyboard-tips-title" data-testid="keyboard-tips">
        <div className="keyboard-tips-heading"><Icon name="keyboard" /><h2 id="keyboard-tips-title">{copy.keyboardTipsTitle}</h2></div>
        <dl>
          <div><dt><kbd>←</kbd><span>/</span><kbd>H</kbd></dt><dd>{copy.previousPageShortcut}</dd></div>
          <div><dt><kbd>→</kbd><span>/</span><kbd>L</kbd></dt><dd>{copy.nextPageShortcut}</dd></div>
          <div><dt><kbd>↑</kbd><span>/</span><kbd>K</kbd></dt><dd>{copy.scrollUpShortcut}</dd></div>
          <div><dt><kbd>↓</kbd><span>/</span><kbd>J</kbd></dt><dd>{copy.scrollDownShortcut}</dd></div>
          <div><dt><kbd>{copy.spaceKey}</kbd></dt><dd>{copy.startPauseShortcut}</dd></div>
          <div><dt><kbd>R</kbd></dt><dd>{copy.resetShortcut}</dd></div>
        </dl>
        <p className="study-card-note"><Icon name="info" width="16" height="16" /><span>{copy.keyboardTipsNote}</span></p>
      </aside>
      {active && monthSession && <SessionMonthsEditor key={monthSession} session={monthSession} months={sessionMonths[monthSession]}
        labels={monthLabels} copy={copy.planning} disabled={disabled || saving} status={status}
        onChange={(action) => enqueue({}, { [action.session]: action.months })} onDismiss={dismissMonths} />}
    </div>
  );
});
