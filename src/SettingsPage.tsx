import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { Icon } from "./Icons.tsx";
import { LanguagePicker } from "./LanguagePicker.tsx";
import { motion } from "./motion.ts";
import { desktopNotificationPermission, previewDesktopNotification, requestDesktopNotificationPermission } from "./notifications.ts";
import { SelectMenu } from "./SelectMenu.tsx";
import { parsePreferences } from "./storage.ts";
import { useSwitchFeedback } from "./useSwitchFeedback.ts";
import { isWeekStart, WEEK_STARTS } from "./week.ts";
import {
  DEFAULT_PREFERENCES, formatDisplayName, HOUR_FORMATS, isActivityYear, isHourFormat, isTimerMinutes,
  MAX_CYCLE_SESSIONS, MAX_DISPLAY_NAME_LENGTH, MAX_TIMER_MINUTES, sameTimerDurations, scaleBreakDurations, TIMER_DURATION_KEYS, type Preferences, type TimerDurations,
} from "./timer.ts";
import { messagesFor, type Messages } from "./i18n.ts";
import {
  CREDIT_SYSTEMS, DATE_FORMATS, DEFAULT_SESSION_MONTHS, EXAM_MONTHS, EXAM_SESSIONS, GRADE_SYSTEMS, formatAcademicYear, formatSessionMonths,
  isCreditSystem, isDateFormat, isGradeSystem, isPlanningYear, type ExamMonth, type ExamSession, type MonthLabel,
  type SessionMonths, type SessionMonthsAction,
} from "./planning.ts";

type PlanningCopy = Messages["planning"];
type SaveFeedback = "idle" | "saving" | "unconfirmed" | { savedAt: number; fading?: true };
type NotificationPreview = "pending" | Awaited<ReturnType<typeof previewDesktopNotification>>;
export type PreferenceAction = "planningYear" | "creditSystem" | "gradeSystem" | "savePreferences";

interface Props {
  preferences: Preferences;
  activityYears: readonly number[];
  planningYears: readonly number[];
  sessionMonths: Readonly<SessionMonths>;
  monthLabels: readonly MonthLabel[];
  active: boolean;
  status: string;
  onSave: (preferences: Preferences, sessionMonths?: Readonly<SessionMonths>) => Promise<boolean>;
  onSessionMonthsChange: (action: SessionMonthsAction) => void;
  disabled?: boolean;
  onPreviewSound: () => Promise<boolean>;
  onPreferenceAction: (action: PreferenceAction) => void;
}

function sameMonths(left: readonly ExamMonth[], right: readonly ExamMonth[]): boolean {
  return left.length === right.length && left.every((month, index) => month === right[index]);
}

function SessionMonthsEditor({ session, months, labels, copy, disabled, status, staged, onChange, onDismiss }: {
  session: ExamSession;
  months: readonly ExamMonth[];
  labels: readonly MonthLabel[];
  copy: PlanningCopy;
  disabled: boolean;
  status: string;
  staged: boolean;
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
          <Button label={staged ? copy.applyMonths : copy.saveMonths} type="submit" variant="primary" className="save-button" isDisabled={!canSave} />
        </footer>
      </form>
    </dialog>
  );
}

export const SettingsPage = memo(function SettingsPage({ preferences, activityYears, planningYears, sessionMonths, monthLabels, active, status, onPreferenceAction,
  onSave, onSessionMonthsChange, onPreviewSound, disabled = false }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const proportionFeedback = useSwitchFeedback();
  const soundFeedback = useSwitchFeedback();
  const notificationFeedback = useSwitchFeedback();
  const savedProportions = useRef(preferences.durationProportions);
  const [durationProportions, setDurationProportions] = useState(preferences.durationProportions);
  const [sound, setSound] = useState(preferences.soundEnabled);
  const [notifications, setNotifications] = useState(preferences.notificationsEnabled);
  const [notificationPermission, setNotificationPermission] = useState(desktopNotificationPermission);
  const [notificationPreview, setNotificationPreview] = useState<NotificationPreview | null>(null);
  const previewAttempt = useRef(0);
  const [autoStartBreaks, setAutoStartBreaks] = useState(preferences.autoStartBreaks);
  const [autoStartFocus, setAutoStartFocus] = useState(preferences.autoStartFocus);
  const [theme, setTheme] = useState(preferences.theme);
  const [language, setLanguage] = useState(preferences.language);
  const [creditSystem, setCreditSystem] = useState(preferences.creditSystem);
  const [gradeSystem, setGradeSystem] = useState(preferences.gradeSystem);
  const [dateFormat, setDateFormat] = useState(preferences.dateFormat);
  const [hourFormat, setHourFormat] = useState(preferences.hourFormat);
  const [activityYear, setActivityYear] = useState(preferences.activityYear);
  const [weekStart, setWeekStart] = useState(preferences.weekStart);
  const [planningYear, setPlanningYear] = useState(preferences.planningYear);
  const [soundUnavailable, setSoundUnavailable] = useState(false);
  const [monthSession, setMonthSession] = useState<ExamSession | null>(null);
  const [sessionMonthsDraft, setSessionMonthsDraft] = useState<Readonly<SessionMonths> | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<SaveFeedback>("idle");
  const [invalidNumber, setInvalidNumber] = useState<string | null>(null);
  const confirmation = typeof saveFeedback === "object" ? saveFeedback : null;
  const feedbackState = typeof saveFeedback === "object" ? "saved" : saveFeedback;
  const saving = feedbackState === "saving";
  const shownSessionMonths = sessionMonthsDraft ?? sessionMonths;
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
  const clearSaveFeedback = () => setSaveFeedback("idle");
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

  useEffect(() => {
    if (sameTimerDurations(savedProportions.current, preferences.durationProportions)) return;
    savedProportions.current = preferences.durationProportions;
    setDurationProportions(preferences.durationProportions);
  }, [preferences.durationProportions]);
  useEffect(() => setSound(preferences.soundEnabled), [preferences.soundEnabled]);
  useEffect(() => setNotifications(preferences.notificationsEnabled), [preferences.notificationsEnabled]);
  useEffect(() => { if (!active || !notifications) clearNotificationPreview(); }, [active, notifications, clearNotificationPreview]);
  useEffect(() => setAutoStartBreaks(preferences.autoStartBreaks), [preferences.autoStartBreaks]);
  useEffect(() => setAutoStartFocus(preferences.autoStartFocus), [preferences.autoStartFocus]);
  useEffect(() => {
    if (!active) return;
    const sync = () => setNotificationPermission(desktopNotificationPermission());
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [active]);
  useEffect(() => setTheme(preferences.theme), [preferences.theme]);
  useEffect(() => setLanguage(preferences.language), [preferences.language]);
  useEffect(() => setCreditSystem(preferences.creditSystem), [preferences.creditSystem]);
  useEffect(() => setGradeSystem(preferences.gradeSystem), [preferences.gradeSystem]);
  useEffect(() => setDateFormat(preferences.dateFormat), [preferences.dateFormat]);
  useEffect(() => setHourFormat(preferences.hourFormat), [preferences.hourFormat]);
  useEffect(() => setActivityYear(preferences.activityYear), [preferences.activityYear]);
  useEffect(() => setWeekStart(preferences.weekStart), [preferences.weekStart]);
  useEffect(() => setPlanningYear(preferences.planningYear), [preferences.planningYear]);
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
  useEffect(() => {
    if (sessionMonthsDraft && EXAM_SESSIONS.every((session) => sameMonths(sessionMonthsDraft[session], sessionMonths[session]))) {
      setSessionMonthsDraft(null);
    }
  }, [sessionMonths, sessionMonthsDraft]);

  useEffect(() => {
    if (!invalidNumber) return;
    const input = form.current?.elements.namedItem(invalidNumber);
    if (!(input instanceof HTMLInputElement) || !input.willValidate || input.validity.valid) setInvalidNumber(null);
  }, [invalidNumber, disabled, durationProportions, preferences.focusMinutes, preferences.shortBreakMinutes,
    preferences.longBreakMinutes, preferences.longBreakInterval]);

  const showNumberError = (event: FormEvent<HTMLFormElement>) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number") return;
    event.preventDefault();
    if (input !== event.currentTarget.querySelector('input[type="number"]:invalid')) return;
    input.focus();
    setInvalidNumber(input.name);
  };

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
    clearSaveFeedback();
    proportionFeedback.cancel();
    if (!enabled) {
      setDurationProportions(null);
      return;
    }
    const data = new FormData(form.current ?? undefined);
    const duration = (key: keyof TimerDurations) => {
      const minutes = Number(data.get(key));
      return isTimerMinutes(minutes) ? minutes : preferences[key];
    };
    const baseline = {
      focusMinutes: duration("focusMinutes"),
      shortBreakMinutes: duration("shortBreakMinutes"),
      longBreakMinutes: duration("longBreakMinutes"),
    };
    updateBreakInputs(baseline.focusMinutes, baseline);
    setDurationProportions(baseline);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || saving) return;
    const data = new FormData(event.currentTarget);
    setSaveFeedback("saving");
    const saved = await onSave(parsePreferences(JSON.stringify({
      ...preferences,
      displayName: data.get("displayName"),
      focusMinutes: Number(data.get("focusMinutes")),
      // Linked breaks are calculated from Focus and the proportions.
      ...(!durationProportions && {
        shortBreakMinutes: Number(data.get("shortBreakMinutes")),
        longBreakMinutes: Number(data.get("longBreakMinutes")),
      }),
      longBreakInterval: Number(data.get("longBreakInterval")),
      durationProportions,
      soundEnabled: sound,
      notificationsEnabled: notifications,
      autoStartBreaks,
      autoStartFocus,
      theme,
      language,
      creditSystem,
      gradeSystem,
      dateFormat,
      hourFormat,
      activityYear,
      weekStart,
      planningYear,
    })), sessionMonthsDraft ?? undefined);
    setSaveFeedback(saved ? { savedAt: performance.now() } : "unconfirmed");
    if (saved) onPreferenceAction("savePreferences");
  };

  const restoreDefaults = () => {
    const element = form.current;
    if (!element) return;
    clearSaveFeedback();
    setInvalidNumber(null);
    for (const key of [...TIMER_DURATION_KEYS, "longBreakInterval", "displayName"] as const) {
      const input = element.elements.namedItem(key);
      if (input instanceof HTMLInputElement) {
        input.value = String(DEFAULT_PREFERENCES[key]);
      }
    }
    setDurationProportions(DEFAULT_PREFERENCES.durationProportions);
    setSound(DEFAULT_PREFERENCES.soundEnabled);
    setNotifications(DEFAULT_PREFERENCES.notificationsEnabled);
    clearNotificationPreview();
    setAutoStartBreaks(DEFAULT_PREFERENCES.autoStartBreaks);
    setAutoStartFocus(DEFAULT_PREFERENCES.autoStartFocus);
    setTheme(DEFAULT_PREFERENCES.theme);
    setLanguage(DEFAULT_PREFERENCES.language);
    setCreditSystem(DEFAULT_PREFERENCES.creditSystem);
    setGradeSystem(DEFAULT_PREFERENCES.gradeSystem);
    setDateFormat(DEFAULT_PREFERENCES.dateFormat);
    setHourFormat(DEFAULT_PREFERENCES.hourFormat);
    setActivityYear(DEFAULT_PREFERENCES.activityYear);
    setWeekStart(DEFAULT_PREFERENCES.weekStart);
    setPlanningYear(DEFAULT_PREFERENCES.planningYear);
    setSoundUnavailable(false);
    setSessionMonthsDraft(DEFAULT_SESSION_MONTHS);
  };

  return (
    <div className="settings-page" data-testid="settings-page">
      <section className="settings-surface" aria-labelledby="settings-title">
        <header className="settings-header">
          <h2 id="settings-title">{copy.settingsLink}</h2>
        </header>
        <form ref={form} onSubmit={submit} onInvalid={showNumberError} onInput={(event) => {
          clearSaveFeedback();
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
                    setTheme(value);
                    clearSaveFeedback();
                  }
                }} />
              <SelectMenu label={copy.dateFormatLabel} icon="calendar" isLabelHidden={false} isDisabled={disabled} value={dateFormat}
                options={DATE_FORMATS.map((format) => ({ value: format, label: `${copy.dateFormatNames[format]} (${copy.datePatterns[format]})` }))}
                onChange={(value) => {
                  if (isDateFormat(value)) {
                    setDateFormat(value);
                    clearSaveFeedback();
                  }
                }} />
              <SelectMenu label={copy.hourFormatLabel} icon="timer" isLabelHidden={false} isDisabled={disabled} value={hourFormat}
                options={HOUR_FORMATS.map((format) => ({ value: format, label: copy.hourFormatNames[format] }))}
                onChange={(value) => {
                  if (isHourFormat(value)) {
                    setHourFormat(value);
                    clearSaveFeedback();
                  }
                }} />
              <LanguagePicker language={language} label={copy.languageSelector} disabled={disabled}
                onChange={(value) => {
                  setLanguage(value);
                  clearSaveFeedback();
                }} />
              <label className="field settings-display-name">
                <span>{copy.displayNameLabel}</span>
                <input type="text" name="displayName" key={preferences.displayName} defaultValue={preferences.displayName}
                  maxLength={MAX_DISPLAY_NAME_LENGTH} autoComplete="nickname" autoCapitalize="sentences" disabled={disabled}
                  onBlur={(event) => { event.currentTarget.value = formatDisplayName(event.currentTarget.value); }} />
              </label>
            </div>
          </section>
          <section className="settings-category" aria-labelledby="settings-pomodoro-title">
            <h3 id="settings-pomodoro-title">Pomodoro</h3>
            <div className="settings-pomodoro-fields">
              <fieldset className="settings-fieldset" disabled={disabled}>
                <legend>{copy.durationLegend}</legend>
                <div ref={proportionFeedback.ref} className="duration-proportions-setting">
                  <Switch label={copy.keepTimeProportion} value={durationProportions !== null} onChange={changeDurationProportions}
                    labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-proportion-hint" />
                </div>
                <div className="duration-fields">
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
                </div>
                <label className="field interval-field">
                  <span>{copy.longBreakEvery}</span>
                  <span className="number-field">
                    <input type="number" name="longBreakInterval" min="1" max={MAX_CYCLE_SESSIONS} step="1" required
                      key={preferences.longBreakInterval} defaultValue={preferences.longBreakInterval} inputMode="numeric"
                      aria-invalid={invalidNumber === "longBreakInterval" || undefined} aria-describedby={numberErrorId("longBreakInterval")} />
                    <span aria-hidden="true">{copy.sessionsUnit}</span>
                  </span>
                </label>
                {numberError("longBreakInterval", MAX_CYCLE_SESSIONS)}
                <p className="study-card-note duration-note">
                  <Icon name="info" width="16" height="16" />
                  <span>{copy.durationHint} <span id="timer-proportion-hint">{copy.keepTimeProportionHint}</span></span>
                </p>
                <div className="timer-autostart">
                  <Switch label={copy.autoStartBreaks} value={autoStartBreaks} onChange={(value) => {
                    setAutoStartBreaks(value);
                    clearSaveFeedback();
                  }} labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-autostart-alerts" />
                  <Switch label={copy.autoStartFocus} value={autoStartFocus} onChange={(value) => {
                    setAutoStartFocus(value);
                    clearSaveFeedback();
                  }} labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="timer-autostart-alerts" />
                </div>
                <p className="study-card-note" id="timer-autostart-alerts">
                  <Icon name="info" width="16" height="16" /><span>{copy.autoStartAlerts}</span>
                </p>
              </fieldset>
              <div className="settings-pomodoro-alerts">
                <fieldset className="settings-fieldset" disabled={disabled}>
                  <legend>{copy.soundLegend}</legend>
                  <div ref={soundFeedback.ref} className="sound-setting">
                    <Switch label={copy.soundLabel} value={sound} onChange={(value) => {
                      soundFeedback.cancel();
                      setSound(value);
                      clearSaveFeedback();
                    }}
                      labelPosition="start" labelSpacing="spread" width="100%" />
                    <div className="sound-preview" {...soundFeedback.lockedControlProps(!sound && !disabled)}>
                      <Button label={copy.previewSound} type="button" variant="secondary" size="sm" isDisabled={!sound || disabled}
                        className="settings-secondary-action" icon={<Icon name="sound" width="16" height="16" />}
                        onClick={async () => {
                          if (!sound || disabled) return;
                          const available = await onPreviewSound();
                          setSoundUnavailable(!available);
                        }} />
                    </div>
                    <p className="field-hint" role="status">{soundUnavailable ? copy.soundUnavailable : ""}</p>
                    <p className="study-card-note"><Icon name="info" width="16" height="16" /><span>{copy.soundVolumeHint}</span></p>
                  </div>
                </fieldset>
                <fieldset className="settings-fieldset" disabled={disabled}>
                  <legend>{copy.notificationLegend}</legend>
                  <div ref={notificationFeedback.ref} className="notification-setting">
                    <Switch label={copy.notificationLabel} value={notifications} onChange={(value) => {
                      notificationFeedback.cancel();
                      clearNotificationPreview();
                      setNotifications(value);
                      clearSaveFeedback();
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
                  if (value === "current") setActivityYear(null);
                  else if (isActivityYear(year)) setActivityYear(year);
                  clearSaveFeedback();
                }} />
              <SelectMenu label={copy.weekStartLabel} icon="calendar" isLabelHidden={false} isDisabled={disabled} value={weekStart}
                options={WEEK_STARTS.map((value) => ({ value, label: copy.weekStarts[value] }))} onChange={(value) => {
                  if (!isWeekStart(value)) return;
                  setWeekStart(value);
                  clearSaveFeedback();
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
                  if (value === "current") setPlanningYear(null);
                  else if (isPlanningYear(year)) setPlanningYear(year);
                  else return;
                  clearSaveFeedback();
                  onPreferenceAction("planningYear");
                }} />
              <SelectMenu label={copy.planning.creditSystem} icon="graduation-cap" className="planning-credit-setting"
                isLabelHidden={false} isDisabled={disabled} value={creditSystem}
                options={CREDIT_SYSTEMS.map((system) => ({ value: system, label: copy.planning.creditSystemNames[system] }))}
                onChange={(value) => {
                  if (isCreditSystem(value)) {
                    setCreditSystem(value);
                    clearSaveFeedback();
                    onPreferenceAction("creditSystem");
                  }
                }} />
              <SelectMenu label={copy.planning.gradeSystem} icon="medal" className="planning-grade-setting"
                isLabelHidden={false} isDisabled={disabled} value={gradeSystem}
                options={GRADE_SYSTEMS.map((system) => ({ value: system, label: copy.planning.gradeSystemNames[system] }))}
                onChange={(value) => {
                  if (isGradeSystem(value)) {
                    setGradeSystem(value);
                    clearSaveFeedback();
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
            <HoldActionButton label={copy.holdToRestoreDefaults} className="settings-secondary-action"
              onHold={restoreDefaults} disabled={disabled || saving || !active || monthSession !== null} />
            <div className="settings-save-actions">
              <div className="settings-save-feedback" role="status" aria-atomic="true">
                {saveMessage && <span className="settings-save-message" data-state={feedbackState}
                  data-fading={confirmation?.fading} key={confirmation?.savedAt ?? feedbackState}>
                  <span className="settings-save-symbol" aria-hidden="true">
                    {saving ? <span className="settings-save-spinner" />
                      : <Icon name={feedbackState === "saved" ? "check" : "info"} width="15" height="15" />}
                  </span>
                  <span>{saveMessage}</span>
                </span>}
              </div>
              <Button label={copy.savePreferences} type="submit" variant="primary" className="save-button" isDisabled={disabled || saving} />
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
      {active && monthSession && <SessionMonthsEditor key={monthSession} session={monthSession} months={shownSessionMonths[monthSession]}
        labels={monthLabels} copy={copy.planning} disabled={disabled} status={status} staged={sessionMonthsDraft !== null}
        onChange={(action) => {
          clearSaveFeedback();
          if (sessionMonthsDraft) setSessionMonthsDraft({ ...sessionMonthsDraft, [action.session]: action.months });
          else onSessionMonthsChange(action);
        }} onDismiss={dismissMonths} />}
    </div>
  );
});
