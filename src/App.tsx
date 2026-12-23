import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { brandFaviconHref, BrandMark, Icon } from "./Icons.tsx";
import { HoldActionButton } from "./HoldActionButton.tsx";
import { ActivityHistory } from "./ActivityHistory.tsx";
import { PlanningPage } from "./PlanningPage.tsx";
import { SettingsPage, type PreferenceAction } from "./SettingsPage.tsx";
import { DashboardPage } from "./DashboardPage.tsx";
import { CycleMap } from "./CycleMap.tsx";
import { SiteFooter } from "./SiteFooter.tsx";
import { RollingDigit } from "./RollingDigit.tsx";
import { closeDialog, openDialog } from "./dialogMotion.ts";
import { ACTIVITY_DEMO_HASH, pageFromHash, STREAK_CARD_ID, STUDY_PAGES, StudyPages, type PageDirection, type StudyPage } from "./StudyPages.tsx";
import { usePomodoro } from "./usePomodoro.ts";
import { useTimerFullScreen } from "./useTimerFullScreen.ts";
import { messagesFor } from "./i18n.ts";
import { ActivityDemoPanel } from "./ActivityDemoPanel.tsx";
import { OnboardingDialog, ONBOARDING_PAGES, type OnboardingPage } from "./OnboardingDialog.tsx";
import { isSettingsTourStep, OnboardingGuide, ONBOARDING_CONTROLS, SETTINGS_TOUR_STEPS, type OnboardingStep } from "./OnboardingGuide.tsx";
import { GettingStarted } from "./GettingStarted.tsx";
import { browserStorage, ONBOARDING_SEEN_KEY, readStorage } from "./storage.ts";
import { readSampleActivitySettings, sampleActivityHistory, writeSampleActivitySettings, type SampleActivitySettings } from "./sampleActivity.ts";
import { applySampleExamAction, createSampleExams, readSampleExams, sampleExamCount, sampleExamsForGradeSystem, writeSampleExams, type SampleExamSettings } from "./sampleExams.ts";
import { activityCalendarYears, activityDays, localDayKey, weekFocusMinutes } from "./activity.ts";
import { academicYearAt, examMonthLabels, FIRST_ACADEMIC_YEAR, planningAcademicYears, type ExamAction } from "./planning.ts";
import { formatTime, MODES, nextMode, remainingAt, type TimerState } from "./timer.ts";
import { createKeyboardScroll, isPageScrollKey } from "./keyboardScroll.ts";
import { motion, REDUCED_MOTION_QUERY } from "./motion.ts";

function useSystemDark() {
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return dark;
}

const DIAL_RADIUS = 150;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;
const DIAL_TICK_START = 180 - DIAL_RADIUS - 13;
const DIAL_TICKS = Array.from({ length: 12 }, (_, index) => ({
  angle: index * 30,
  quarter: index % 3 === 0,
}));

type OnboardingTour = { steps: readonly OnboardingStep[]; index: number; opened: boolean; usedControl: boolean; preview: boolean };

function TimerFace({ timer, getNow, active, time }: {
  timer: TimerState;
  getNow: () => number;
  active: boolean;
  time: string;
}) {
  const ringRef = useRef<SVGCircleElement>(null);
  const markerRef = useRef<SVGGElement>(null);
  const { durationMs, remainingMs, endAt, status } = timer;

  useLayoutEffect(() => {
    const ring = ringRef.current;
    const marker = markerRef.current;
    if (!ring || !marker) return;

    const draw = (remaining: number) => {
      const progress = Math.max(0, Math.min(1, remaining / durationMs));
      ring.setAttribute("stroke-dashoffset", String(DIAL_CIRCUMFERENCE * (1 - progress)));
      marker.setAttribute("transform", `rotate(${progress * 360} 180 180)`);
    };

    if (endAt === null || !active) {
      draw(endAt === null ? remainingMs : endAt - getNow());
      return;
    }

    const reducedMotion = matchMedia(REDUCED_MOTION_QUERY);
    let frame = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let deadline = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
    };
    const tick = () => {
      const remaining = deadline - performance.now();
      draw(remaining);
      if (remaining <= 0) return;
      if (reducedMotion.matches) timeout = setTimeout(tick, Math.min(remaining, motion.reducedDialFrameInterval));
      else frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      stop();
      if (document.hidden) return;
      // Anchor this run to the server deadline without retargeting it on each poll.
      deadline = performance.now() + endAt - getNow();
      tick();
    };
    const adjustMotion = () => {
      stop();
      if (!document.hidden) tick();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    reducedMotion.addEventListener("change", adjustMotion);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync);
      reducedMotion.removeEventListener("change", adjustMotion);
    };
  }, [active, durationMs, endAt, getNow, remainingMs]);

  return (
    <div className="timer-face" data-running={status === "running"} data-completed={status === "completed"}>
      <svg className="timer-dial" viewBox="0 0 360 360" aria-hidden="true">
        <circle className="dial-track" cx="180" cy="180" r={DIAL_RADIUS} />
        <g className="dial-ticks">
          {DIAL_TICKS.map(({ angle, quarter }) => (
            <line
              key={angle}
              data-quarter={quarter}
              x1="180"
              x2="180"
              y1={DIAL_TICK_START}
              y2={DIAL_TICK_START - (quarter ? 7 : 4)}
              transform={`rotate(${angle} 180 180)`}
            />
          ))}
        </g>
        <circle ref={ringRef} className="dial-progress" cx="180" cy="180" r={DIAL_RADIUS}
          strokeDasharray={DIAL_CIRCUMFERENCE}
          transform="rotate(-90 180 180)" />
        <g ref={markerRef} className="dial-marker">
          <circle cx="180" cy="30" r="4" />
        </g>
      </svg>
      <div className="timer-content">
        <div className="timer-value" role="timer" aria-live="off" aria-label={time} data-testid="countdown" data-wide={time.length > 5}>
          <span className="timer-digits" aria-hidden="true">
            {Array.from(time).map((character, index) => character === ":"
              ? <span className="timer-colon" key={index}>:</span>
              : <RollingDigit key={index} digit={character} />)}
          </span>
        </div>
      </div>
    </div>
  );
}

const CLICK_VOLUME_STORAGE_KEY = "dyntick.click-volume.v1";
const CLICK_SOUND_STORAGE_KEY = "dyntick.click-sound.v1";

export function App() {
  const pomodoro = usePomodoro();
  const syncDialog = useRef<HTMLDialogElement>(null);
  const syncDialogTitle = useRef<HTMLHeadingElement>(null);
  const updateDialog = useRef<HTMLDialogElement>(null);
  const { timer, preferences, now, getNow, savePreferences, primaryAction, reset, controlsDisabled, changePlanning } = pomodoro;
  const [{ page: activePage, direction, activityDemo }, setNavigation] = useState<{
    page: StudyPage; direction: PageDirection | null; activityDemo: boolean;
  }>(
    () => ({ page: pageFromHash(), direction: null, activityDemo: location.hash === ACTIVITY_DEMO_HASH }),
  );
  const [sampleSettings, setSampleSettings] = useState(readSampleActivitySettings);
  const [sampleExamSettings, setSampleExamSettings] = useState(readSampleExams);
  const [dayNotePending, setDayNotePending] = useState(false);
  const [onboarding, setOnboarding] = useState(() => {
    const saved = readStorage(browserStorage("localStorage"), ONBOARDING_SEEN_KEY);
    return saved === "seen" || saved === "started" ? saved : null;
  });
  const [clickSound, setClickSound] = useState(() =>
    readStorage(browserStorage("localStorage"), CLICK_SOUND_STORAGE_KEY) !== "off");
  const [clickVolume, setClickVolume] = useState(() => {
    const saved = readStorage(browserStorage("localStorage"), CLICK_VOLUME_STORAGE_KEY);
    const volume = Number(saved);
    return saved !== null && Number.isInteger(volume) && volume >= 0 && volume <= 100 && volume % 5 === 0
      ? volume : 50;
  });
  const changeClickVolume = useCallback((volume: number) => {
    setClickVolume(volume);
    try { browserStorage("localStorage")?.setItem(CLICK_VOLUME_STORAGE_KEY, String(volume)); }
    catch { /* The slider still controls sound for the current page. */ }
  }, []);
  const changeClickSound = useCallback((enabled: boolean) => {
    setClickSound(enabled);
    try { browserStorage("localStorage")?.setItem(CLICK_SOUND_STORAGE_KEY, enabled ? "on" : "off"); }
    catch { /* Sound can still be changed for the current page. */ }
  }, []);
  const { playClick, setAudioVolume } = pomodoro;
  useLayoutEffect(() => setAudioVolume(clickSound ? clickVolume / 100 : 0), [clickSound, clickVolume, setAudioVolume]);
  const clickAudible = clickSound && clickVolume > 0;
  const timerSoundAudible = clickAudible && preferences.soundEnabled;
  const toggleTimerSound = async () => {
    if (controlsDisabled || clickVolume === 0) return;
    const enabled = !timerSoundAudible;
    const saved = await savePreferences({ ...preferences, soundEnabled: enabled });
    if (saved && enabled && !clickSound) changeClickSound(true);
  };
  useEffect(() => {
    if (!clickAudible) return;
    const pressed = new Map<number, { control: Element; onset: Promise<void> }>();
    let releasedControl: Element | null = null;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const soundControl = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return null;
      const button = target.closest("button, [role='button'], [role='option'], [role='switch'], a.brand");
      return button && !button.closest(":disabled, [aria-disabled='true'], [inert], [data-click-sound-switch], [data-no-click-sound]") ? button : null;
    };
    const playRelease = (onset: Promise<void>) => {
      void onset.then(() => {
        if (!controller.signal.aborted) return playClick("release");
      });
    };
    document.addEventListener("pointerdown", (event) => {
      if (!event.isTrusted || event.button !== 0) return;
      releasedControl = null;
      const control = soundControl(event.target);
      if (control) pressed.set(event.pointerId, { control, onset: playClick("press") });
    }, options);
    const finishPress = (pointerId: number) => {
      const press = pressed.get(pointerId);
      pressed.delete(pointerId);
      if (!press) return;
      releasedControl = press.control;
      playRelease(press.onset);
    };
    document.addEventListener("pointerup", (event) => {
      if (event.isTrusted) finishPress(event.pointerId);
    }, options);
    document.addEventListener("pointercancel", (event) => { pressed.delete(event.pointerId); }, options);
    // Focusing a different button must not cancel the press in progress.
    window.addEventListener("blur", () => {
      pressed.clear();
      releasedControl = null;
    }, { signal: controller.signal });
    document.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      const control = soundControl(event.target);
      if (!control) return;
      if (event.detail !== 0) {
        const id = "pointerId" in event ? Number(event.pointerId)
          : pressed.size === 1 ? pressed.keys().next().value : undefined;
        if (id !== undefined && pressed.get(id)?.control === control) finishPress(id);
        if (releasedControl === control) {
          releasedControl = null;
          return;
        }
      }
      // A click without a matching pointer sequence still gets both notes.
      playRelease(playClick("press"));
    }, options);
    return () => controller.abort();
  }, [clickAudible, playClick]);
  const [previewOnboarding, setPreviewOnboarding] = useState(false);
  const [tour, setTour] = useState<OnboardingTour | null>(null);
  const restartTour = useCallback(() => {
    setTour(null);
    setOnboarding(null);
  }, []);
  const { exams: sampleExams } = sampleExamSettings;
  const sampleExamsEnabled = sampleExams !== null;
  const visibleExams = sampleExams ?? pomodoro.exams;
  const examCreditSystem = sampleExamsEnabled ? "CFU" : preferences.creditSystem;
  const examGradeSystem = sampleExamsEnabled ? sampleExamSettings.gradeSystem : preferences.gradeSystem;
  const { enabled: sampleEnabled } = sampleSettings;
  const visiblePage = activityDemo ? null : activePage;
  const timerFullScreen = useTimerFullScreen(visiblePage === "pomodoro");
  const tourStep = activityDemo ? undefined : tour?.steps[tour.index];
  const tourPage = isSettingsTourStep(tourStep) ? "settings" : tourStep;
  const tourOpened = Boolean(tour?.opened && visiblePage === tourPage);
  const waitingForPreferenceAction = isSettingsTourStep(tourStep) && tourStep !== "examPeriods";
  const copy = messagesFor(preferences.language);
  const monthLabels = useMemo(() => examMonthLabels(copy.locale), [copy.locale]);
  const headingDateFormat = useMemo(() => new Intl.DateTimeFormat(copy.locale, {
    weekday: "long", day: "numeric", month: "long",
  }), [copy.locale]);
  const systemDark = useSystemDark();
  const isDark = preferences.theme === "dark" || (preferences.theme === "system" && systemDark);
  const isRunning = timer.status === "running";
  const completed = timer.status === "completed";
  const isBreak = timer.mode !== "focus";
  const remaining = remainingAt(timer, now);
  const time = formatTime(remaining);
  const navCountdown = isRunning && remaining > 0 && activePage !== "pomodoro" ? time : null;
  const next = nextMode(timer, preferences);
  const days = useMemo(() => activityDays(pomodoro.activity), [pomodoro.activity]);
  const localNow = new Date(now);
  const todayKey = localDayKey(localNow);
  const currentYear = Number(todayKey.split("-")[0]);
  const sampleMonth = todayKey.slice(0, 7);
  const sample = useMemo(() => sampleSettings.enabled ? sampleActivityHistory(sampleMonth, sampleSettings) : null,
    [sampleMonth, sampleSettings]);
  const studyDays = sample?.days ?? days;
  const studyToday = sample?.today ?? todayKey;
  const studyActivity = sample?.activity ?? pomodoro.activity;
  const studyBreaks = sample?.cycleBreaks ?? pomodoro.cycleBreaks;
  const studyPreferredYear = sample ? null : preferences.activityYear;
  const activityYears = useMemo(() => activityCalendarYears(days, currentYear, preferences.activityYear),
    [days, currentYear, preferences.activityYear]);
  const studyYears = sample?.years ?? activityYears;
  const currentPlanningYear = Math.max(FIRST_ACADEMIC_YEAR, academicYearAt(localNow));
  const planningYears = useMemo(() => planningAcademicYears(currentPlanningYear, pomodoro.exams, preferences.planningYear),
    [currentPlanningYear, pomodoro.exams, preferences.planningYear]);
  const visiblePlanningYears = useMemo(() => sampleExams === null ? planningYears
    : planningAcademicYears(currentPlanningYear, sampleExams, null), [sampleExams, currentPlanningYear, planningYears]);
  const todayActivity = studyDays[studyToday] ?? { sessions: 0, minutes: 0 };
  const streakEarnedToday = todayActivity.sessions > 0;
  const cycleCount = Math.floor(todayActivity.sessions / preferences.longBreakInterval);
  const weekMinutes = useMemo(() => weekFocusMinutes(studyDays, studyToday, preferences.weekStart), [studyDays, studyToday, preferences.weekStart]);
  const activityActive = visiblePage === "activity";
  const maxBreakMinutes = sample ? 5 : Math.max(preferences.shortBreakMinutes, preferences.longBreakMinutes);
  const activityPage = useMemo(() => (
    <ActivityHistory key={sampleEnabled ? "sample" : "live"} active={activityActive} activity={studyActivity}
      days={studyDays} today={studyToday} yearChoices={studyYears}
      cycleBreaks={studyBreaks} maxBreakMinutes={maxBreakMinutes}
      preferredYear={studyPreferredYear} dateFormat={preferences.dateFormat} hourFormat={preferences.hourFormat} weekStart={preferences.weekStart} copy={copy} />
  ), [sampleEnabled, activityActive, studyActivity, studyBreaks, studyDays, studyToday, studyYears, maxBreakMinutes,
    studyPreferredYear, preferences.dateFormat, preferences.hourFormat, preferences.weekStart, copy]);
  const date = headingDateFormat.format(now);

  const changeSampleSettings = useCallback((settings: SampleActivitySettings) => {
    setSampleSettings(settings);
    writeSampleActivitySettings(settings);
  }, []);
  const changeSampleExamSettings = (enabled: boolean, { preset, count, placement }: Pick<SampleExamSettings, "preset" | "count" | "placement">) => {
    setSampleExamSettings((current) => {
      if (enabled === (current.exams !== null) && preset === current.preset && count === current.count && placement === current.placement) return current;
      const requested = sampleExamCount(preset, count);
      const { gradeSystem } = preferences;
      const exams = enabled ? createSampleExams(todayKey, currentPlanningYear, pomodoro.sessionMonths, requested, gradeSystem, { placement }) : null;
      return { ...current, preset, count, placement, gradeSystem, exams };
    });
  };
  const regenerateSampleExams = () => {
    if (sampleExams === null) return sampleExamSettings;
    const count = sampleExamCount(sampleExamSettings.preset, sampleExamSettings.count);
    const regenerated = {
      ...sampleExamSettings,
      exams: createSampleExams(todayKey, currentPlanningYear, pomodoro.sessionMonths, count, examGradeSystem,
        { placement: sampleExamSettings.placement, previousExams: sampleExams }),
    };
    setSampleExamSettings(regenerated);
    return regenerated;
  };
  const changeSampleExam = useCallback((action: ExamAction) => {
    setSampleExamSettings((current) => current.exams === null ? current : { ...current, exams: applySampleExamAction(current.exams, action) });
  }, []);
  useEffect(() => {
    if (pomodoro.ready) setSampleExamSettings((current) => sampleExamsForGradeSystem(current, preferences.gradeSystem));
  }, [pomodoro.ready, preferences.gradeSystem]);
  useEffect(() => writeSampleExams(sampleExamSettings), [sampleExamSettings]);
  const changeExam = sampleExamsEnabled ? changeSampleExam : changePlanning;
  const saveExamDayNote = useCallback(async (date: string, text: string) => {
    if (!sampleExamsEnabled) return changePlanning({ type: "agenda.note", date, text });
    setSampleExamSettings((current) => {
      const dayNotes = { ...current.dayNotes };
      if (text) dayNotes[date] = text;
      else delete dayNotes[date];
      return { ...current, dayNotes };
    });
    return true;
  }, [sampleExamsEnabled, changePlanning]);
  const examSaving = !sampleExamsEnabled && pomodoro.busy;
  const examDisabled = !sampleExamsEnabled && controlsDisabled;

  const primaryLabel = isRunning ? copy.pause : timer.status === "paused" ? copy.resume
    : completed ? copy.nextActions[next] : isBreak ? copy.startBreak : copy.startFocus;
  const status = completed ? copy.completed : isRunning
    ? isBreak ? copy.recharging : copy.focusing
    : timer.status === "paused" ? copy.paused : copy.ready;

  const tabs = {
    dashboard: { label: copy.dashboardLink, icon: "dashboard" },
    pomodoro: { label: "Pomodoro", icon: "timer" },
    activity: { label: copy.activityLink, icon: "activity" },
    planning: { label: copy.planning.title, icon: "planning" },
    settings: { label: copy.settingsLink, icon: "settings" },
  } as const;
  const syncState = pomodoro.connection === "offline" ? "offline" : !pomodoro.ready ? "loading"
    : pomodoro.busy ? "saving" : pomodoro.conflict ? "conflict" : dayNotePending ? "saving" : "saved";
  const synced = syncState === "saved";
  const syncFailed = syncState === "offline" || syncState === "conflict";
  const syncMessage = syncState === "offline" ? copy.syncOffline : syncState === "loading" ? copy.syncLoading
    : syncState === "saving" ? copy.syncSaving : syncState === "conflict" ? copy.syncConflict : "";

  const navigateTo = useCallback((page: StudyPage, activityDemo = false) => {
    setNavigation((current) => {
      if (current.page === page) return current.activityDemo === activityDemo ? current : { page, direction: null, activityDemo };
      const forward = STUDY_PAGES.indexOf(page) > STUDY_PAGES.indexOf(current.page);
      return { page, direction: forward ? "forward" : "backward", activityDemo };
    });
  }, []);

  const selectPage = useCallback((page: StudyPage) => {
    if (page === pageFromHash() && location.hash !== ACTIVITY_DEMO_HASH) return;
    history.pushState(null, "", `#${page}`);
    navigateTo(page);
  }, [navigateTo]);

  const saveOnboarding = (status: "started" | "seen") => {
    setOnboarding(status);
    try { browserStorage("localStorage")?.setItem(ONBOARDING_SEEN_KEY, status); }
    catch { /* The guide can still be dismissed when browser storage is unavailable. */ }
  };
  const openStudyPage = (destination: StudyPage) => {
    selectPage(destination);
    document.getElementById(`tab-${destination}`)?.focus({ preventScroll: true });
  };
  const startTour = (page: OnboardingPage) => {
    const [settings, ...otherPages] = ONBOARDING_PAGES;
    const remaining = page === settings ? otherPages : [page, ...otherPages.filter((section) => section !== page)];
    setTour({ steps: [settings, ...SETTINGS_TOUR_STEPS, ...remaining], index: 0, opened: visiblePage === settings, usedControl: false, preview: activityDemo });
    if (activityDemo) {
      setPreviewOnboarding(false);
      selectPage("dashboard");
    } else {
      saveOnboarding("started");
    }
  };
  const dismissOnboarding = () => {
    if (activityDemo) {
      setPreviewOnboarding(false);
    } else {
      saveOnboarding("seen");
      openStudyPage(activePage);
    }
  };
  const exitTour = () => {
    setTour(null);
    if (tour?.preview) {
      history.pushState(null, "", ACTIVITY_DEMO_HASH);
      navigateTo(pageFromHash(), true);
    } else {
      openStudyPage(activePage);
    }
  };
  const nextTourStep = () => {
    if (!tour || !tourOpened) return;
    const index = tour.index + 1;
    const next = tour.steps[index];
    if (next) setTour({ ...tour, index, opened: isSettingsTourStep(next), usedControl: false });
    else exitTour();
  };
  const activateTab = (page: StudyPage) => {
    selectPage(page);
    setTour((current) => current && !current.opened && current.steps[current.index] === page
      ? { ...current, opened: true } : current);
  };
  const acknowledgeTourControl = (target: EventTarget) => {
    if (!tour || !tourStep || !tourOpened || tour.usedControl || !(target instanceof Element)) return;
    const control = target.closest(ONBOARDING_CONTROLS[tourStep]);
    if (control?.closest(`#panel-${tourPage}`) && !control.matches(":disabled, [aria-disabled='true']")) {
      setTour({ ...tour, usedControl: true });
    }
  };
  const acknowledgePreferenceAction = useCallback((action: PreferenceAction) => {
    if (!tourOpened || tourStep !== action) return;
    setTour((current) => current && !current.usedControl && current.steps[current.index] === action
      ? { ...current, usedControl: true } : current);
  }, [tourOpened, tourStep]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const reducedMotion = matchMedia(REDUCED_MOTION_QUERY);
    const scrollingElement = document.scrollingElement;
    const keyboardScroll = scrollingElement && createKeyboardScroll(scrollingElement, reducedMotion);

    const keydown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) {
        keyboardScroll?.stop();
        return;
      }
      if (event.defaultPrevented || event.isComposing || timerFullScreen.fullScreen) return;
      if (event.shiftKey && event.key.startsWith("Arrow")) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest(
        'input, textarea, select, dialog, [role="textbox"], [role="combobox"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="slider"], [role="spinbutton"]',
      ))) return;
      const key = event.key.toLowerCase();
      if (isPageScrollKey(key)) {
        if (!keyboardScroll) return;
        if (key.startsWith("arrow") && target instanceof Element && target.closest(".exam-roadmap-agenda-scroll")) return;
        event.preventDefault();
        keyboardScroll.press(key, event.repeat);
        return;
      }
      if (event.repeat) return;
      const direction = key === "arrowleft" || key === "h" ? -1 : key === "arrowright" || key === "l" ? 1 : 0;
      if (!direction) return;
      event.preventDefault();
      const index = Math.max(0, Math.min(STUDY_PAGES.length - 1, STUDY_PAGES.indexOf(activePage) + direction));
      const nextPage = STUDY_PAGES[index];
      if (nextPage === activePage) return;
      selectPage(nextPage);
      const fromTabs = target instanceof HTMLElement && target.closest('[role="tablist"]');
      document.getElementById(fromTabs ? `tab-${nextPage}` : "main-content")?.focus({ preventScroll: true });
    };
    const keyup = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (isPageScrollKey(key)) keyboardScroll?.release(key);
    };
    window.addEventListener("keydown", keydown, { signal });
    window.addEventListener("keyup", keyup, { signal });
    if (keyboardScroll) {
      for (const type of ["blur", "focusin", "pointerdown", "wheel"]) {
        window.addEventListener(type, keyboardScroll.stop, { passive: true, signal });
      }
      document.addEventListener("visibilitychange", keyboardScroll.stop, { signal });
      reducedMotion.addEventListener("change", keyboardScroll.stop, { signal });
    }
    return () => {
      controller.abort();
      keyboardScroll?.stop();
    };
  }, [activePage, selectPage, timerFullScreen.fullScreen]);

  useEffect(() => {
    // Keep legacy activity links usable without scrolling to a hidden panel.
    const canonicalHash = `#${pageFromHash()}`;
    if (location.hash !== canonicalHash && location.hash !== `#${STREAK_CARD_ID}` && location.hash !== ACTIVITY_DEMO_HASH) {
      history.replaceState(null, "", canonicalHash);
    }
    const syncPage = () => {
      const demo = location.hash === ACTIVITY_DEMO_HASH;
      navigateTo(pageFromHash(), demo);
      setPreviewOnboarding(false);
      if (demo) setTour(null);
    };
    window.addEventListener("hashchange", syncPage);
    window.addEventListener("popstate", syncPage);
    return () => {
      window.removeEventListener("hashchange", syncPage);
      window.removeEventListener("popstate", syncPage);
    };
  }, [navigateTo]);

  useLayoutEffect(() => {
    if (!activityDemo) return;
    document.getElementById("activity-demo-title")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [activityDemo]);

  useEffect(() => {
    document.documentElement.lang = preferences.language;
    document.querySelector('meta[name="description"]')?.setAttribute("content", copy.description);
  }, [copy.description, preferences.language]);

  useEffect(() => {
    const pageTitle = activityDemo ? copy.activityDemo.title : activePage === "pomodoro" ? copy.modeLabels[timer.mode] : tabs[activePage].label;
    document.title = `${isRunning || timer.status === "paused" || completed ? `${time} · ` : ""}${pageTitle} · Dyntick`;
  }, [time, timer.mode, timer.status, isRunning, completed, copy, activePage, activityDemo]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = preferences.theme;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const brandColor = getComputedStyle(root).getPropertyValue("--button").trim();
    if (favicon && brandColor) favicon.href = brandFaviconHref(brandColor);
  }, [preferences.theme, isDark]);

  useEffect(() => {
    if (activePage !== "pomodoro") return;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.isContentEditable) return;
      if (target instanceof Element && target.closest(
        'input, textarea, select, dialog, [role="textbox"], [role="combobox"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="slider"], [role="spinbutton"]',
      )) return;
      if (event.code === "Space") {
        if (target instanceof Element && target.closest('button, a, [role="button"], [role="link"], [role="tab"], [role="switch"]')) return;
        event.preventDefault();
        primaryAction();
      } else if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        reset();
      }
    };
    globalThis.addEventListener("keydown", keydown);
    return () => globalThis.removeEventListener("keydown", keydown);
  }, [activePage, primaryAction, reset]);

  return (
    <Theme theme={neutralTheme} mode={preferences.theme}>
      <div className="app-shell" data-mode={timer.mode} data-page={activePage} data-state-ready={pomodoro.ready}
        data-revision={pomodoro.revision} data-instance={pomodoro.instanceId}>
        <a className="skip-link" href="#main-content" onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}>{copy.skipToContent}</a>
        <div className="workspace">
          <header className="topbar">
            <a className="brand" href="#dashboard" aria-label={copy.brandLabel}
              onClick={(event) => { event.preventDefault(); selectPage("dashboard"); }}>
              <span className="brand-mark"><BrandMark /></span><span className="button-label">Dyntick<span className="brand-dot">.</span></span>
            </a>
            <nav className="main-nav" role="tablist" aria-label={copy.mainNavigation} data-demo-panel={activityDemo || undefined}
              style={{ "--page-count": STUDY_PAGES.length, "--active-page": STUDY_PAGES.indexOf(activePage) } as CSSProperties}
              onKeyDown={(event) => {
                if (event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const elements = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
                const focused = elements.indexOf(document.activeElement as HTMLButtonElement);
                if (focused < 0) return;
                const nextIndex = event.key === "ArrowRight" ? Math.min(focused + 1, elements.length - 1)
                  : event.key === "ArrowLeft" ? Math.max(focused - 1, 0)
                  : event.key === "Home" ? 0 : event.key === "End" ? elements.length - 1 : null;
                if (nextIndex === null) return;
                event.preventDefault();
                activateTab(STUDY_PAGES[nextIndex]);
                elements[nextIndex].focus({ preventScroll: true });
              }}>
              {STUDY_PAGES.map((page) => {
                const countdown = page === "pomodoro" ? navCountdown : null;
                return <button type="button" key={page} id={`tab-${page}`} role="tab"
                  aria-controls={`panel-${page}`} aria-selected={visiblePage === page} aria-label={countdown ? tabs[page].label : undefined}
                  tabIndex={activePage === page ? 0 : -1} onClick={() => activateTab(page)}>
                  <Icon name={tabs[page].icon} width="18" height="18" />
                  <span className={countdown ? "button-label nav-countdown" : "button-label"}>{countdown ?? tabs[page].label}</span>
                </button>;
              })}
            </nav>
            <div className="topbar-actions">
              <Button label={isDark ? copy.lightTheme : copy.darkTheme} variant="ghost"
                isIconOnly icon={<Icon name={isDark ? "sun" : "moon"} />} className="icon-button theme-button" isDisabled={controlsDisabled}
                onClick={() => savePreferences({ ...preferences, theme: isDark ? "light" : "dark" })} />
            </div>
          </header>

          <main id="main-content" tabIndex={-1}
            onClickCapture={tourOpened && !waitingForPreferenceAction ? (event) => acknowledgeTourControl(event.target) : undefined}
            onFocusCapture={tourOpened && tourStep === "settings" ? (event) => acknowledgeTourControl(event.target) : undefined}>
            <header className="page-heading" data-compact={visiblePage !== "dashboard" || undefined}>
              <h1>{preferences.displayName ? copy.personalizedHeading(preferences.displayName) : copy.heading}</h1>
              <p className="heading-date">{date}</p>
              <p className="welcome-subtitle">{copy.subheading}</p>
              <button type="button" className="sync-status" data-testid="sync-status" data-sync-state={syncState}
                aria-haspopup="dialog" aria-controls="sync-storage" onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  openDialog(syncDialog.current);
                  syncDialogTitle.current?.focus({ preventScroll: true });
                }}>
                <Icon name={synced ? "check" : syncFailed ? "close" : "repeat"} width="15" height="15" />
                <span>{synced ? copy.syncSynced : copy.syncUnsynced}</span>
              </button>
              <span className="sr-only" role="status" aria-atomic="true">{synced ? copy.syncSynced : syncMessage}</span>
              {syncFailed && <div className="sync-alert">
                <p aria-hidden="true">{syncMessage}</p>
                {syncState === "offline" && <button type="button" onClick={() => { void pomodoro.retry(); }} disabled={pomodoro.busy}>
                  <span className="button-label">{copy.syncRetry}</span>
                </button>}
              </div>}
            </header>

            {sample && (visiblePage === "activity" || visiblePage === "pomodoro") &&
              <p className="activity-demo-notice" role="status">{copy.activityDemo.active}</p>}
            {sampleExamsEnabled && (visiblePage === "dashboard" || visiblePage === "planning") &&
              <p className="activity-demo-notice" role="status">{copy.activityDemo.examsActive}</p>}
            <StudyPages active={visiblePage} direction={direction} messages={copy} pages={{
              dashboard: <DashboardPage key={sampleExamsEnabled ? "sample" : `live-${pomodoro.instanceId ?? ""}`}
                exams={visibleExams} active={visiblePage === "dashboard"}
                dayNotes={sampleExamsEnabled ? sampleExamSettings.dayNotes : pomodoro.examDayNotes} onSaveDayNote={saveExamDayNote}
                onDayNotePendingChange={setDayNotePending}
                showGraduationBase={preferences.gradeSystem === "outOf30"}
                creditSystem={examCreditSystem} gradeSystem={examGradeSystem} dateFormat={preferences.dateFormat} weekStart={preferences.weekStart} sessionMonths={pomodoro.sessionMonths}
                today={todayKey} messages={copy} disabled={examDisabled} saving={examSaving}
                status={sampleExamsEnabled || syncState === "saving" ? "" : syncMessage} onChange={changeExam}>
                {visiblePage === "dashboard" && !tour && pomodoro.ready && onboarding === "started" && !sampleEnabled && !sampleExamsEnabled &&
                  <GettingStarted hasFocusSession={Object.keys(days).length > 0}
                    hasDatedExam={pomodoro.exams.some((exam) => exam.examDate !== null)} copy={copy} onOpen={openStudyPage}
                    onHide={() => {
                      saveOnboarding("seen");
                      openStudyPage("dashboard");
                    }} />}
              </DashboardPage>,
              pomodoro: <div className="focus-layout">
              <section ref={timerFullScreen.ref} className="timer-panel" aria-label={copy.pomodoroTimer}
                data-expanded={timerFullScreen.expanded || undefined}>
                <p className="sr-only" role="status">{status}</p>
                <div className="timer-panel-top">
                  <div className="mode-selector" role="group" aria-label={copy.timerModes}>
                    {MODES.map((mode) => (
                      <button key={mode} type="button" aria-pressed={timer.mode === mode}
                        disabled={controlsDisabled || (isRunning && timer.mode !== mode)}
                        title={isRunning && timer.mode !== mode ? copy.pauseToChangeMode : undefined}
                        onClick={() => pomodoro.changeMode(mode)}><span className="button-label">{copy.modeLabels[mode]}</span></button>
                    ))}
                  </div>
                  <Button label={timerSoundAudible ? copy.muteSound : copy.enableSound}
                    variant="secondary" size="lg" isIconOnly icon={<Icon name={timerSoundAudible ? "sound" : "muted"} />}
                    className="secondary-icon-button sound-button" aria-pressed={timerSoundAudible} isDisabled={controlsDisabled || clickVolume === 0}
                    onClick={toggleTimerSound} />
                  <Button type="button" label={timerFullScreen.fullScreen ? copy.exitFullScreen : copy.enterFullScreen}
                    variant="secondary" size="lg" isIconOnly icon={<Icon name={timerFullScreen.fullScreen ? "collapse" : "expand"} />}
                    className="secondary-icon-button timer-fullscreen-button" onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      void timerFullScreen.toggle();
                    }} />
                </div>
                <TimerFace timer={timer} getNow={getNow} active={activePage === "pomodoro"} time={time} />
                <div className="timer-actions">
                  <Button id="pomodoro-primary-action" label={primaryLabel} variant="primary" size="lg" className="primary-action" isDisabled={controlsDisabled}
                    icon={<Icon name={isRunning ? "pause" : completed ? "arrow" : "play"} width="19" height="19" />}
                    onClick={primaryAction} />
                  <HoldActionButton label={copy.holdToResetTimer} icon={<Icon name="reset" />}
                    className="reset-action secondary-icon-button" onHold={reset} disabled={controlsDisabled || activePage !== "pomodoro"} />
                </div>
              </section>

              <aside className="session-aside" aria-label={copy.studyRhythm}>
                <section className="today-panel secondary-card" aria-labelledby="today-heading">
                  <div className="section-heading">
                    <h2 id="today-heading">{copy.focusSummary}</h2>
                    <a className="today-streak" href={`#${STREAK_CARD_ID}`} data-earned={streakEarnedToday}
                      aria-label={copy.streak.openCard} aria-describedby="today-streak-status">
                      <Icon name="flame" width="26" height="26" />
                      {streakEarnedToday && <Icon name="check" className="today-streak-check" width="16" height="16" strokeWidth="3.8" />}
                    </a>
                    <span id="today-streak-status" className="sr-only" role="status">
                      {streakEarnedToday ? copy.streak.earnedToday : copy.streak.pendingToday}
                    </span>
                  </div>
                  <div className="today-total"><strong data-testid="today-sessions">{todayActivity.sessions}</strong><span>{copy.sessionUnit(todayActivity.sessions)}</span></div>
                  <dl className="today-metrics">
                    <div><dt>{copy.focusMinutesLabel}</dt><dd>{todayActivity.minutes}<span> min</span></dd></div>
                    <div><dt>{copy.weekTitle}</dt><dd>{weekMinutes}<span> min</span></dd></div>
                    <div><dt>{copy.cycleCount}</dt><dd data-testid="today-cycle-count">{cycleCount}</dd></div>
                  </dl>
                  <p className="study-card-note">
                    <Icon name="info" width="16" height="16" />
                    <span>{copy.cycleDefinition(copy.sessionsCount(preferences.longBreakInterval))}</span>
                  </p>
                </section>
                <CycleMap preferences={preferences} timer={timer} copy={copy} />
              </aside>
              </div>,
              activity: activityPage,
              planning: <PlanningPage key={sampleExamsEnabled ? "sample" : "live"} active={visiblePage === "planning"}
                exams={visibleExams} creditSystem={examCreditSystem} sessionMonths={pomodoro.sessionMonths}
                monthLabels={monthLabels} gradeSystem={examGradeSystem} dateFormat={preferences.dateFormat} weekStart={preferences.weekStart} today={todayKey} currentYear={currentPlanningYear}
                preferredYear={sampleExamsEnabled ? null : preferences.planningYear} yearChoices={visiblePlanningYears}
                disabled={examDisabled} saving={examSaving} status={sampleExamsEnabled || syncState === "saving" ? "" : syncMessage}
                copy={copy} onChange={changeExam} />,
              settings: <SettingsPage preferences={preferences} active={visiblePage === "settings"}
                busy={controlsDisabled} disabled={!pomodoro.ready || pomodoro.connection !== "online"}
                activityYears={activityYears} planningYears={planningYears} sessionMonths={pomodoro.sessionMonths} monthLabels={monthLabels}
                status={syncMessage} onSave={savePreferences}
                onRestartTour={restartTour}
                clickSound={clickSound} onClickSoundChange={changeClickSound}
                clickVolume={clickVolume} onClickVolumeChange={changeClickVolume}
                onPreviewSound={pomodoro.previewSound} onPreferenceAction={acknowledgePreferenceAction} />,
            }} />
            {activityDemo && <ActivityDemoPanel settings={sampleSettings} onChange={changeSampleSettings} copy={copy}
              examSettings={sampleExamSettings} onSampleExamsChange={changeSampleExamSettings} onRegenerateSampleExams={regenerateSampleExams}
              onPreviewOnboarding={() => setPreviewOnboarding(true)} onPreviewUpdate={() => openDialog(updateDialog.current)} />}

            <SiteFooter copy={copy} returning={onboarding !== null} updateDialog={updateDialog}
              canShowUpdate={pomodoro.ready && onboarding !== null && !tour && !activityDemo && !timerFullScreen.fullScreen && !timerFullScreen.expanded} />
          </main>
        </div>
        <dialog ref={syncDialog} id="sync-storage" className="info-dialog" aria-labelledby="sync-storage-title" onCancel={(event) => {
          event.preventDefault();
          closeDialog(event.currentTarget);
        }}>
          <h2 ref={syncDialogTitle} id="sync-storage-title" tabIndex={-1}>{copy.syncStorageTitle}</h2>
          <div className="info-dialog-content">
            <p><strong>{synced ? copy.syncUpToDate : syncMessage}</strong></p>
            <p>{copy.syncStorage}</p>
          </div>
          <div className="info-dialog-actions">
            <Button label={copy.releaseNotes.close} type="button" variant="primary" className="save-button" onClick={() => closeDialog(syncDialog.current)} />
          </div>
        </dialog>
        {tour && tourPage && tourStep && <OnboardingGuide key={`${tourStep}-${tourOpened}`} copy={copy} page={tourPage} stepId={tourStep} tabLabel={tabs[tourPage].label}
          opened={tourOpened} usedControl={tourOpened && tour.usedControl} timerButtonLabel={primaryLabel}
          step={tour.index + 1} total={tour.steps.length} onNext={nextTourStep} onExit={exitTour} />}
        {(activityDemo ? previewOnboarding : pomodoro.ready && onboarding === null && !tour) &&
          <OnboardingDialog copy={copy} onStart={startTour} onDismiss={dismissOnboarding} />}
      </div>
    </Theme>
  );
}
