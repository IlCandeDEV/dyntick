// Runs only on a GitHub runner against the real production container and SQLite volume.
import { deepEqual, equal, match, notDeepEqual, ok } from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "playwright";
import packageInfo from "../package.json";
import { localDayKey } from "../src/activity.ts";
import { messagesFor } from "../src/i18n.ts";
import { adjacentExamMonth, DEFAULT_SESSION_MONTHS, examDestination, formatExamDate, MAX_EXAM_NAME_LENGTH, type Exam, type ExamZone } from "../src/planning.ts";
import { snapshotVersion, SYNC_REVISION_HEADER, SYNC_TIME_HEADER, type Snapshot } from "../src/protocol.ts";
import { sampleActivityHistory } from "../src/sampleActivity.ts";
import { ONBOARDING_SEEN_KEY, RELEASE_NOTES_VERSION_KEY, UPDATE_NOTICE_VERSION_KEY } from "../src/storage.ts";
import { ACTIVITY_DEMO_HASH, type StudyPage } from "../src/StudyPages.tsx";
import { DEFAULT_PREFERENCES, FIRST_ACTIVITY_YEAR, MAX_CYCLE_SESSIONS } from "../src/timer.ts";
import { checkPomodoro, tracePomodoro } from "./pomodoro-theme.ts";
import { sliderPreviewBurst } from "./slider-preview.ts";

const base = process.env.DYNTICK_TEST_URL ?? "http://127.0.0.1:18080";
const installedBuild = process.env.DYNTICK_VERSION ?? packageInfo.version;
const latestReleaseRoute = "**/api/latest-release";
const output = ".ci-output/screenshots";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const errors: string[] = [];
const languageLabels: Record<string, string> = { en: "English", it: "Italiano", de: "Deutsch", es: "Español" };

async function createTestContext(options?: BrowserContextOptions) {
  const context = await browser.newContext(options);
  await context.route(latestReleaseRoute, (route) => route.fulfill({ json: {
    version: installedBuild, tag: installedBuild, notes: null,
  } }));
  return context;
}

function observe(context: BrowserContext) {
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  context.on("request", request => {
    if (request.url().startsWith("http") && new URL(request.url()).origin !== new URL(base).origin) {
      errors.push(`Unexpected external resource: ${request.url()}`);
    }
  });
}

async function snapshot(): Promise<Snapshot> {
  const response = await fetch(`${base}/api/state`);
  equal(response.status, 200);
  return await response.json() as Snapshot;
}

async function post(path: string, body: unknown): Promise<Snapshot> {
  const response = await fetch(`${base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Dyntick-Request": "1", Origin: new URL(base).origin },
    body: JSON.stringify(body),
  });
  equal(response.status, 200, await response.clone().text());
  return await response.json() as Snapshot;
}

async function action(value: unknown) {
  return await post("/api/action", { requestId: crypto.randomUUID(), revision: (await snapshot()).revision, action: value });
}

async function ready(page: Page) {
  await page.locator('.app-shell[data-state-ready="true"]').waitFor();
  // A second device receives changes on its next poll. A previously saved view can
  // still be one revision behind; wait for the rendered server revision before a
  // controlled test action instead of accidentally exercising a stale command.
  const { instanceId, revision } = await snapshot();
  await page.waitForFunction(({ instanceId, revision }) => {
    const shell = document.querySelector<HTMLElement>(".app-shell");
    return shell?.dataset.instance === instanceId && Number(shell.dataset.revision) >= revision;
  }, { instanceId, revision });
  await page.locator('[data-testid="sync-status"][data-sync-state="saved"]').waitFor();
}

function onboardingDialog(page: Page) {
  return page.getByRole("dialog", { name: "Welcome to Dyntick", exact: true });
}

async function skipOnboarding(page: Page) {
  const onboarding = onboardingDialog(page);
  await onboarding.getByRole("button", { name: "Skip tutorial", exact: true }).click();
  await onboarding.waitFor({ state: "hidden" });
}

async function startExamDrag(page: Page, source: Locator, target: Locator) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const sourceBounds = await source.boundingBox();
  const targetBounds = await target.boundingBox();
  ok(sourceBounds && targetBounds);
  const targetX = targetBounds.x + targetBounds.width / 2;
  const targetY = targetBounds.y + targetBounds.height / 2;
  await page.mouse.move(sourceBounds.x + sourceBounds.width / 2, sourceBounds.y + sourceBounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetX, targetY, { steps: 12 });
  await page.mouse.move(targetX + 1, targetY);
}

async function dropExam(page: Page, source: Locator, target: Locator, destination: Locator) {
  const dropBox = destination.locator(":is(.exam-tiles, .exam-zone-empty)");
  equal(await dropBox.evaluate((box) => getComputedStyle(box).borderTopStyle), "dashed", "A destination has a dashed border before dragging");
  await startExamDrag(page, source, target);
  try {
    await destination.and(page.locator('[data-drop-active="true"]')).waitFor();
    equal(await dropBox.evaluate((box) => getComputedStyle(box).borderTopStyle), "dashed", "The active destination stays dashed");
  } finally {
    await page.mouse.up();
  }
}

async function verifySlowExamDrop(page: Page, examId: string, origin: ExamZone, destination: ExamZone) {
  const destinationZone = page.locator(`[data-exam-zone="${destination}"]`);
  const floatingExam = page.locator(".exam-drag-preview > .exam-tile");
  await floatingExam.waitFor();
  await destinationZone.and(page.locator('[data-drop-active="true"]')).waitFor({ timeout: 5000 });
  await floatingExam.evaluate((card, id) => {
    const preview = card.parentElement!;
    const observer = new MutationObserver(() => {
      if (!preview.hasAttribute("data-landing")) return;
      observer.disconnect();
      const target = document.getElementById(id);
      if (!target) return;
      const slide = preview.getAnimations().find((motion) => motion instanceof CSSTransition && motion.transitionProperty === "translate");
      const damping = card.getAnimations().find((motion) => motion instanceof CSSTransition && motion.transitionProperty === "--exam-drag-lift");
      const positions = (slide?.effect as KeyframeEffect | undefined)?.getKeyframes();
      const bounds = target.getBoundingClientRect();
      const previewBounds = preview.getBoundingClientRect();
      const finalPosition = String(positions?.at(-1)?.translate).split(" ").map(parseFloat);
      target.dataset.testedLanding = JSON.stringify({
        slidesToTarget: positions?.[0]?.translate !== positions?.at(-1)?.translate &&
          Math.abs(finalPosition[0] - bounds.left) < 1 && Math.abs(finalPosition[1] - bounds.top) < 1,
        naturalSize: Math.abs(previewBounds.width - bounds.width) < 1 && Math.abs(previewBounds.height - bounds.height) < 1 &&
          getComputedStyle(preview).scale === "none",
        dampsWiggle: !!damping && Number(getComputedStyle(card).getPropertyValue("--exam-drag-lift")) > 0,
        targetHidden: getComputedStyle(target).visibility === "hidden",
      });
    });
    observer.observe(preview, { attributes: true, attributeFilter: ["data-landing"] });
  }, `exam-card-${examId}`);

  let releaseDropSave!: () => void;
  const dropSaveGate = new Promise<void>((resolve) => { releaseDropSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await Promise.all([dropSaveGate, new Promise<void>((resolve) => setTimeout(resolve, 750))]);
    await route.continue();
  }, { times: 1 });
  const tile = destinationZone.locator(`[id="exam-card-${examId}"]`);
  const move = `${origin} → ${destination}`;
  let landed: Awaited<ReturnType<Locator["boundingBox"]>> = null;
  let landingMarker: string | null = null;
  try {
    await page.mouse.up();
    await floatingExam.waitFor({ state: "detached" });
    await tile.waitFor();
    await page.getByTestId("sync-status").and(page.locator('[data-sync-state="saving"]')).waitFor();
    const saved = (await snapshot()).exams.find((exam) => exam.id === examId);
    ok(saved && examDestination(saved) === origin, `${move} lands before the server saves it`);
    ok(await tile.isDisabled(), `${move} blocks a second edit while the first is saving`);
    landingMarker = await tile.getAttribute("data-tested-landing");
    deepEqual(JSON.parse(landingMarker ?? "null"), {
      slidesToTarget: true, naturalSize: true, dampsWiggle: true, targetHidden: true,
    }, `${move} slides at its natural size while the wiggle settles`);
    equal(await tile.getAttribute("data-drag-landing"), null);
    landed = await tile.boundingBox();
    ok(landed, `${move} leaves the landed card visible`);
  } finally {
    releaseDropSave();
  }
  await ready(page);
  await tile.and(page.locator("button:not(:disabled)")).waitFor();
  const saved = (await snapshot()).exams.find((exam) => exam.id === examId);
  ok(saved && examDestination(saved) === destination, `${move} persists after confirmation`);
  equal(await tile.getAttribute("data-tested-landing"), landingMarker, `${move} keeps the same landed card after confirmation`);
  deepEqual(await tile.boundingBox(), landed, `${move} does not shift on confirmation`);
  await tile.evaluate((card) => card.removeAttribute("data-tested-landing"));
  return landed;
}

async function sampleExamWiggle(page: Page) {
  return await page.locator(".exam-drag-preview > .exam-tile").evaluate((card) => {
    const { animationName, animationDuration } = getComputedStyle(card);
    const wiggle = card.getAnimations().find((animation) =>
      animation instanceof CSSAnimation && animation.animationName === "exam-drag-wiggle");
    const duration = wiggle?.effect?.getComputedTiming().activeDuration;
    if (!wiggle || !duration) return { animationName, animationDuration, first: 0, second: 0 };
    const currentTime = wiggle.currentTime;
    const sampleRotation = (time: number) => {
      wiggle.currentTime = time;
      const { transform } = getComputedStyle(card);
      return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).b;
    };
    const first = sampleRotation(65);
    const second = sampleRotation(195);
    wiggle.currentTime = currentTime;
    return { animationName, animationDuration, first, second };
  });
}

async function verifySlowExamDrops(page: Page) {
  await showStudyPage(page, "planning");
  const yearLabel = await page.getByRole("combobox", { name: "Academic year", exact: true }).textContent();
  const academicYear = Number(yearLabel?.split("–")[0]);
  ok(academicYear >= 2025);
  const examId = "browser-slow-drag-exam";
  await action({ type: "exam.create", exam: { id: examId, name: "Slow save", academicYear, session: "summer", credits: 9 } });
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ ...viewport, height: 1340 });
  // This circuit visits each ordered pair of zones once.
  const circuit: readonly ExamZone[] = [
    "summer", "winter", "summer", "resit", "unscheduled", "resit", "winter", "resit", "summer",
    "unscheduled", "winter", "unscheduled", "summer",
  ];
  let wiggle: Awaited<ReturnType<typeof sampleExamWiggle>> | undefined;
  try {
    await ready(page);
    for (const [index, destination] of circuit.slice(1).entries()) {
      const origin = circuit[index];
      const source = page.locator(`[data-exam-zone="${origin}"] [id="exam-card-${examId}"]`);
      const target = page.locator(`[data-exam-zone="${destination}"] :is(.exam-tiles, .exam-zone-empty)`);
      await startExamDrag(page, source, target);
      if (index === 0) {
        wiggle = await sampleExamWiggle(page);
        console.log("Rendered exam wiggle:", wiggle);
      }
      await verifySlowExamDrop(page, examId, origin, destination);
      console.log(`Slow exam drop passed: ${origin} → ${destination}`);
    }
  } finally {
    await page.setViewportSize(viewport);
    await action({ type: "exam.delete", id: examId });
  }
  await ready(page);
  console.log("All 12 directed planning moves landed at their natural size and stayed in place across a save delayed by at least 750ms.");
  ok(wiggle?.animationName === "exam-drag-wiggle" && wiggle.animationDuration === "0.26s" &&
    wiggle.first > 0 && wiggle.second < 0, `The elevated card wiggles in both directions on a 260ms cycle: ${JSON.stringify(wiggle)}`);
  console.log("Chromium rendered both directions of the 260ms exam wiggle.");
}

async function verifyExamReorder(page: Page) {
  const yearLabel = await page.getByRole("combobox", { name: "Academic year", exact: true }).textContent();
  const academicYear = Number(yearLabel?.split("–")[0]);
  const ids = ["browser-order-first", "browser-order-middle", "browser-order-last"];
  for (const id of ids) await action({ type: "exam.create", exam: { id, name: id, academicYear, session: null } });
  const zone = page.locator('[data-exam-zone="unscheduled"]');
  const source = zone.locator(`[id="exam-card-${ids[0]}"]`);
  const target = zone.locator(`[id="exam-card-${ids[2]}"]`);
  try {
    await ready(page);
    await startExamDrag(page, source, target);
    await target.and(page.locator('[data-reorder-target="true"]')).waitFor();
    const bounds = await target.boundingBox();
    ok(bounds);
    await page.mouse.move(bounds.x + bounds.width * .65, bounds.y + bounds.height / 2);
    await Promise.all([
      page.waitForFunction((id) => document.getElementById(`exam-card-${id}`)?.parentElement?.getAnimations().some(({ effect }) =>
        (effect as KeyframeEffect | null)?.getKeyframes().some(({ transform }) => String(transform).startsWith("translate("))),
      ids[1], { timeout: 5000 }),
      verifySlowExamDrop(page, ids[0], "unscheduled", "unscheduled"),
    ]);
    const savedOrder = (await snapshot()).exams.filter(({ id }) => ids.includes(id)).map(({ id }) => id);
    deepEqual(savedOrder, [ids[1], ids[2], ids[0]]);
    deepEqual(await zone.locator(".exam-tiles > li").evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("data-exam-id"))), savedOrder);
  } finally {
    await page.mouse.up();
    for (const id of ids) await action({ type: "exam.delete", id });
  }
  await ready(page);
}

async function verifyExamDateOrder(page: Page) {
  const yearLabel = await page.getByRole("combobox", { name: "Academic year", exact: true }).textContent();
  const academicYear = Number(yearLabel?.split("–")[0]);
  const { serverNow, preferences: { language, dateFormat } } = await snapshot();
  const dateAfter = (days: number) => {
    const date = new Date(serverNow);
    date.setDate(date.getDate() + days);
    return localDayKey(date);
  };
  const ids = ["date-undated", "date-far", "date-near", "date-moving"];
  const [undated, far, near, moving] = ids;
  const retakes = ["date-retake-later", "date-retake-sooner"];
  const completed = ["date-completed-older", "date-completed-recent"];
  const winter = page.locator('[data-exam-zone="winter"]');
  const order = (zone = winter, examIds = ids) => zone.locator(".exam-tiles > li").evaluateAll((cards, selectedIds) =>
    cards.map((card) => card.getAttribute("data-exam-id") ?? "").filter((id) => selectedIds.includes(id)), examIds);
  const viewport = page.viewportSize()!;
  const created: string[] = [];
  try {
    for (const [id, examDate, session] of [
      [undated, null, "winter"], [far, dateAfter(14), "winter"], [near, dateAfter(6), "winter"], [moving, dateAfter(3), "summer"],
    ] as const) {
      await action({ type: "exam.create", exam: { id, name: id, academicYear, examDate, session } });
      created.push(id);
    }
    await ready(page);
    deepEqual(await order(), [near, far, undated]);
    await page.setViewportSize({ ...viewport, height: 1340 });
    await startExamDrag(page, page.locator(`#exam-card-${moving}`), winter.locator(`#exam-card-${undated}`));
    await verifySlowExamDrop(page, moving, "summer", "winter");
    deepEqual(await order(), [moving, near, far, undated], "The drop lands at the date position, independent of the pointer target");

    await Promise.all([
      page.waitForFunction((id) => document.getElementById(`exam-card-${id}`)?.parentElement?.getAnimations().some(({ effect }) =>
        (effect as KeyframeEffect | null)?.getKeyframes().some(({ transform }) => String(transform).startsWith("translate("))),
      moving, { timeout: 5000 }),
      action({ type: "exam.update", id: far, patch: { examDate: dateAfter(1) } }),
    ]);
    deepEqual(await order(), [far, moving, near, undated], "Rescheduling slides the exams into date order");

    for (const [index, id] of retakes.entries()) {
      await action({
        type: "exam.create", exam: { id, name: id, academicYear, session: null },
        result: { id: `${id}-result`, date: dateAfter(-3), grade: "17/30" },
      });
      created.push(id);
      await action({ type: "exam.update", id, patch: { session: "resit", examDate: dateAfter(index === 0 ? 11 : 4) } });
    }
    for (const [index, id] of completed.entries()) {
      await action({ type: "exam.create", exam: {
        id, name: id, academicYear, session: null, completed: true, examDate: dateAfter(index === 0 ? -12 : -2),
      } });
      created.push(id);
    }
    for (const [locale, format] of [["en", "mdy"], ["it", "dmy"], ["de", "ymd"], ["es", "dmy"]] as const) {
      await action({ type: "preferences", patch: { language: locale, dateFormat: format } });
      await waitForLanguage(page, locale);
      const copy = messagesFor(locale);
      const retakeZone = page.getByRole("region", { name: copy.examAttempts.toRetake, exact: true });
      const completedZone = page.getByRole("region", { name: copy.planning.completed, exact: true });
      deepEqual(await order(), [far, moving, near, undated], `Scheduled order in ${locale}`);
      deepEqual(await order(retakeZone, retakes), [...retakes].reverse(), `Retake order in ${locale}`);
      deepEqual(await order(completedZone, completed), [...completed].reverse(), `Completed order in ${locale}`);
      await winter.locator(`#exam-card-${far}`).getByText(formatExamDate(dateAfter(1), format), { exact: true }).waitFor();
    }
  } finally {
    await page.mouse.up();
    await page.setViewportSize(viewport);
    await action({ type: "preferences", patch: { language, dateFormat } });
    for (const id of created) await action({ type: "exam.delete", id });
  }
  await ready(page);
}

async function chooseLanguage(page: Page, language: string) {
  await ready(page);
  const previous = await page.locator(".app-shell").getAttribute("data-page") as StudyPage;
  await showStudyPage(page, "settings");
  await chooseMenuOption(page, page.getByTestId("language-selector"), languageLabels[language]);
  await waitForLanguage(page, language);
  if (previous !== "settings") await showStudyPage(page, previous);
}

async function chooseMenuOption(page: Page, trigger: Locator, label: string) {
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  if (touch) await trigger.tap();
  else await trigger.click();
  const menu = page.getByRole("listbox");
  const option = menu.getByRole("option", { name: label, exact: true });
  if (touch) await option.tap();
  else await option.click();
  await menu.waitFor({ state: "hidden" });
}

async function chooseOption(page: Page, label: string, option: string, scope: Page | Locator = page) {
  await chooseMenuOption(page, scope.getByRole("combobox", { name: label, exact: true }), option);
}

async function showTrackingMonth(card: Locator, month: number) {
  const selected = await card.getAttribute("data-month");
  ok(selected);
  const [year, current] = selected.split("-").map(Number);
  const arrow = card.getByRole("button", { name: month < current ? "Previous month" : "Next month", exact: true });
  for (let step = 0; step < Math.abs(month - current); step++) await arrow.click();
  const expected = `${year}-${String(month).padStart(2, "0")}`;
  await card.and(card.page().locator(`[data-month="${expected}"]`)).waitFor();
}

function activityYearNavigation(page: Page) {
  return page.getByRole("group", { name: "Activity year", exact: true });
}

async function showActivityYear(page: Page, year: number) {
  const navigation = activityYearNavigation(page);
  const label = navigation.locator(".calendar-navigation-text");
  let current = Number(await label.textContent());
  while (current !== year) {
    const previous = year < current;
    await navigation.getByRole("button", { name: previous ? "Previous year" : "Next year", exact: true }).click();
    const next = Number(await label.filter({ hasNotText: String(current) }).textContent());
    ok(previous ? next < current && next >= year : next > current && next <= year, `The activity selector can reach ${year}`);
    current = next;
  }
}

async function showStudyPage(page: Page, target: StudyPage) {
  await page.locator(`#tab-${target}`).click();
  await waitForEntrance(page.locator(`#panel-${target}`));
}

async function waitForEntrance(locator: Locator) {
  await locator.waitFor();
  await locator.evaluate(async (element) => {
    // Measure geometry and send pointer input after the entrance has settled.
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => {})));
  });
}

async function waitForLanguage(page: Page, language: string) {
  await page.waitForFunction(value => document.documentElement.lang === value, language);
  await ready(page);
}

async function verifySoftSwitches(switches: Locator) {
  ok(await switches.evaluateAll(inputs => inputs.length > 0 && inputs.every(input => {
    const track = input.parentElement?.querySelector(".astryx-switch");
    const thumb = track?.querySelector(".astryx-switch-thumb");
    if (!track || !thumb) return false;
    const trackPaint = getComputedStyle(track);
    const thumbPaint = getComputedStyle(thumb);
    return trackPaint.borderRadius === "999px" && trackPaint.boxShadow.includes("inset") &&
      thumbPaint.borderRadius === "999px" && thumbPaint.backgroundImage.startsWith("linear-gradient(");
  })), "Astryx switches use the shared recessed track and raised thumb");
}

async function verifySwitchFeedback(surface: Locator, switchSelector?: string) {
  ok(await surface.evaluate((element, selector) => {
    const track = selector ? document.querySelector(selector)!
      : element.closest("fieldset")!.querySelector(".astryx-switch")!;
    const previous = track.getAnimations();
    const press = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" });
    element.dispatchEvent(press);
    return getComputedStyle(element.querySelector("input, button")!).pointerEvents === "none" && press.defaultPrevented &&
      track.getAnimations().some(animation => {
        if (previous.includes(animation) || !(animation.effect instanceof KeyframeEffect)) return false;
        const frames = animation.effect.getKeyframes();
        const angles = frames.map(frame => Number.parseFloat(String(frame.rotate)));
        return frames.some(frame => typeof frame.translate === "string") &&
          angles.some(angle => angle > 0) && angles.some(angle => angle < 0);
      });
  }, switchSelector), "Pressing a locked control shakes its switch clockwise and counterclockwise");
}

function countdownSeconds(text: string | null) {
  const [minutes, seconds] = (text ?? "0:0").split(":").map(Number);
  return minutes * 60 + seconds;
}

async function verifyHoldFeedbackCleared(button: Locator) {
  ok(await button.evaluate(async (element) => {
    await Promise.all(element.getAnimations().filter((animation) => animation instanceof CSSTransition)
      .map((animation) => animation.finished.catch(() => {})));
    const { animationName, backgroundImage, transform } = getComputedStyle(element);
    return element.closest(".hold-action")?.getAttribute("data-holding") === "false" &&
      animationName !== "hold-action-fill" && backgroundImage === "none" &&
      (transform === "none" || new DOMMatrixReadOnly(transform).isIdentity);
  }), "The hold fill and pressed styling clear before pointer release");
}

async function verifyButtonIconHover(control: Locator, icon?: string) {
  await control.scrollIntoViewIfNeeded();
  const before = await control.boundingBox();
  await control.hover();
  ok(await control.evaluate(async (element, icon) => {
    const glyph = element.querySelector(icon ? `[data-icon="${icon}"] .icon-motion` : ".ui-icon .icon-motion")!;
    const style = getComputedStyle(glyph);
    await Promise.all(glyph.getAnimations().map(animation => animation.finished.catch(() => {})));
    const transform = style.transform === "none" ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(style.transform);
    const ink = glyph.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const svg = glyph.closest("svg")!;
    const frame = svg.getBoundingClientRect();
    return transform.f < -.2 && transform.b < -.16 &&
      ink.left > bounds.left && ink.right < bounds.right && ink.top > bounds.top && ink.bottom < bounds.bottom &&
      (getComputedStyle(svg).overflow === "visible" ||
        (ink.left >= frame.left && ink.right <= frame.right && ink.top >= frame.top && ink.bottom <= frame.bottom));
  }, icon), "The icon lifts and tilts on hover and stays inside its control");
  deepEqual(await control.boundingBox(), before, "The control's hitbox stays fixed during icon hover");
}

async function verifyButtonLabelHover(control: Locator) {
  const mouse = control.page().mouse;
  const label = control.locator(".button-label:visible, :scope > span > span:not(:has(svg)):visible").first();
  const settledTransform = () => label.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
  });
  await mouse.move(0, 0);
  const rest = await settledTransform();
  await control.hover();
  const hovered = await settledTransform();
  ok(hovered[5] < rest[5] - .2, "The label stays raised after the hover transition ends");
  deepEqual(hovered.slice(0, 5), rest.slice(0, 5), "The label lifts straight up");
  await mouse.move(0, 0);
  deepEqual(await settledTransform(), rest, "The label returns to the center when the pointer leaves");
}

async function verifyCenteredFooterLabels(footer: Locator) {
  ok(await footer.getByRole("button").evaluateAll((buttons) => buttons.length === 2 && buttons.every((button) => {
    const label = button.querySelector(":scope > span:first-child > span:first-child")?.getBoundingClientRect();
    const bounds = button.getBoundingClientRect();
    return label && label.width > 0 &&
      Math.abs(label.x + label.width / 2 - bounds.x - bounds.width / 2) <= 1 &&
      Math.abs(label.y + label.height / 2 - bounds.y - bounds.height / 2) <= 1;
  })), "The two footer labels sit in the center of their buttons");
}

async function verifyFooterVersion(page: Page) {
  const versions = page.locator(".site-footer-versions");
  const label = await versions.locator(".site-footer-current").textContent();
  const buildVersion = process.env.DYNTICK_VERSION;
  ok(buildVersion ? label === `v${buildVersion}` : /^v\d+\.\d+\.\d+$/.test(label ?? ""), "The footer shows the build version");
  ok(await versions.evaluate((element) => {
    const version = element.getBoundingClientRect();
    const footer = element.closest("footer")!.getBoundingClientRect();
    return version.width > 0 && Math.abs(version.left + version.width / 2 - (footer.left + footer.width / 2)) <= 1;
  }), "The version labels are centered in the footer");
}

async function verifyConcentricCorners(frame: Locator, child: string) {
  ok(await frame.evaluate((element, selector) => {
    const outer = getComputedStyle(element);
    const movingSurface = selector === "::before";
    const inner = movingSurface ? getComputedStyle(element, selector) : getComputedStyle(element.querySelector(selector)!);
    const [outerX, outerY = outerX] = outer.borderTopLeftRadius.split(" ").map(parseFloat);
    const [innerX, innerY = innerX] = inner.borderTopLeftRadius.split(" ").map(parseFloat);
    const insetX = parseFloat(outer.borderLeftWidth) + parseFloat(movingSurface ? inner.left : outer.paddingLeft);
    const insetY = parseFloat(outer.borderTopWidth) + parseFloat(movingSurface ? inner.top : outer.paddingTop);
    return innerX > 0 && innerY > 0 &&
      Math.abs(innerX - (outerX - insetX)) < .05 && Math.abs(innerY - (outerY - insetY)) < .05;
  }, child), `The corners of ${child} follow the inset of ${frame}`);
}

async function cornerRadius(locator: Locator) {
  return locator.evaluate((element) => getComputedStyle(element).borderRadius);
}

async function verifyStudyCornerSizes(page: Page) {
  const timer = page.locator(".timer-panel");
  const groups = [
    [timer, ".topbar, .dashboard-overview, .exam-roadmap, .grade-trend-card, .exam-history-card, " +
      ".activity-panel, .time-tracking-card, .planning-page, .exam-tiles, .exam-zone-empty, " +
      ".settings-surface, .settings-exam-period-list li, .keyboard-tips, section.secondary-card"],
    [timer.locator(".mode-selector"), ".main-nav, .exam-roadmap-grid, .exam-roadmap-agenda, .grade-trend-chart, " +
      ".exam-history-viewport, .time-tracking-plot, .focus-hours-plot, .settings-surface > form > .settings-category"],
    [timer.locator(".primary-action"), ".exam-roadmap-day, .exam-tile, .select-trigger, .settings-exam-period-list button"],
  ] as const;
  for (const [reference, selector] of groups) {
    const expected = await cornerRadius(reference);
    const radii = await page.locator(selector).evaluateAll((elements) => elements.map((element) => getComputedStyle(element).borderRadius));
    ok(radii.length > 0 && radii.every((radius) => radius === expected), `${selector} match the ${expected} Pomodoro radius`);
  }
}

async function verifyMobileStudyPages(page: Page) {
  ok(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "The phone context uses touch input");
  const welcome = page.getByRole("heading", { name: "Welcome to Dyntick.", exact: true });
  const subtitle = page.getByText("A simple yet functional space to study.", { exact: true });
  await page.evaluate(() => document.fonts.ready);
  equal(await subtitle.evaluate((element) => getComputedStyle(element).fontStyle), "normal");
  ok(await page.evaluate(() => [...document.fonts].some((font) =>
    font.family.replaceAll('"', "") === "IBM Plex Sans Variable" && font.style === "normal" && font.status === "loaded")),
    "The subtitle uses the loaded IBM Plex Sans face");

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await page.waitForFunction((value) => matchMedia(`(width: ${value}px)`).matches, width);
    const themeButton = await page.locator(".topbar-actions .theme-button").evaluate((button) => {
      const { width, height } = button.getBoundingClientRect();
      return { width, height };
    });
    ok(Math.abs(themeButton.width - 44) < .25 && Math.abs(themeButton.height - 44) < .25,
      `The theme button stays 44×44px at ${width}px (measured ${themeButton.width}×${themeButton.height}px)`);
    await verifyConcentricCorners(page.locator(".main-nav"), "::before");
    await verifyFooterVersion(page);
    ok(await page.locator(".page-heading").evaluate((heading) => {
      const bounds = (selector: string) => heading.querySelector(selector)!.getBoundingClientRect();
      const centerY = (rect: DOMRect) => rect.top + rect.height / 2;
      const title = bounds("h1");
      const date = bounds(".heading-date");
      const subtitle = bounds(".welcome-subtitle");
      const sync = bounds(".sync-status");
      return date.width > 0 && sync.width > 0 && date.left >= title.right && sync.left >= subtitle.right
        && Math.abs(centerY(title) - centerY(date)) <= 1 && Math.abs(centerY(subtitle) - centerY(sync)) <= 1;
    }), `The date and sync status align with the welcome lines at ${width}px`);
    const sync = page.getByTestId("sync-status");
    equal(await sync.locator('svg[data-icon="info"]').count(), 0);
    await sync.tap();
    const syncDetails = page.getByRole("dialog", { name: "Sync and storage", exact: true });
    await waitForEntrance(syncDetails);
    equal(await cornerRadius(syncDetails), "19px", "Dialogs use the same mobile radius as the Pomodoro card");
    equal(await cornerRadius(syncDetails.locator(".info-dialog-actions button")), "12px", "Dialog controls match Pomodoro controls");
    await syncDetails.getByText("Your data is up to date.", { exact: true }).waitFor();
    await syncDetails.getByText(/on the server or PC running Dyntick/).waitFor();
    equal(await syncDetails.locator(".info-dialog-content p").count(), 2);
    equal(await syncDetails.getByText(/Lab demo/i).count(), 0);
    ok(await syncDetails.evaluate((details) => {
      const { left, right, top, bottom } = details.getBoundingClientRect();
      return left >= 0 && right <= document.documentElement.clientWidth && top >= 0 && bottom <= window.innerHeight;
    }), `Sync details fit the screen at ${width}px`);
    await syncDetails.getByRole("button", { name: "Close", exact: true }).tap();
    await page.locator("#sync-storage").waitFor({ state: "hidden" });
    ok(await sync.evaluate((button) => button === document.activeElement), "Closing sync details returns focus to the status button");
    await showStudyPage(page, "dashboard");
    const headingSize = () => welcome.evaluate(title => ({
      font: parseFloat(getComputedStyle(title).fontSize),
      left: title.getBoundingClientRect().left,
    }));
    const first = await headingSize();
    for (const pageName of ["dashboard", "activity", "planning", "settings", "pomodoro"] as const) {
      await showStudyPage(page, pageName);
      const size = await headingSize();
      equal(size.left, first.left, `The welcome heading keeps its alignment on ${pageName} at ${width}px`);
      ok(pageName === "dashboard" ? size.font === first.font : size.font < first.font,
        `Only internal pages use a smaller welcome heading at ${width}px`);
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        `${pageName} has no horizontal page scroll at ${width}px`);
      ok(await page.locator(".main-nav").evaluate((nav) => [...nav.querySelectorAll("button")].every((button) =>
        button.getBoundingClientRect().height >= 44 && button.scrollWidth <= button.clientWidth)),
        `All navigation tabs are touch-sized and fit at ${width}px`);
      const panel = page.locator(`#panel-${pageName}`);
      ok(await panel.isVisible(), "The selected tab panel is visible");
      const headingSizes = await panel.locator("h2:visible").evaluateAll(titles =>
        titles.map(title => getComputedStyle(title).fontSize));
      ok(headingSizes.length > 0 && headingSizes.every(size => size === "21px"),
        `Card titles share a 21px size on ${pageName} at ${width}px`);
      equal(await page.getByRole("tabpanel").count(), 1, "Only the selected tab exposes a tab panel");
      if (pageName === "dashboard") {
        const roadmap = panel.locator(".exam-roadmap");
        const month = roadmap.locator(".calendar-navigation-text");
        const initialMonth = await month.textContent();
        ok(initialMonth);
        await roadmap.getByRole("button", { name: "Next month", exact: true }).tap();
        await month.filter({ hasNotText: initialMonth }).waitFor();
        await roadmap.getByRole("button", { name: "Today", exact: true }).tap();
        await month.filter({ hasText: initialMonth }).waitFor();
        const dates = roadmap.locator(".exam-roadmap-grid tbody time");
        ok(await dates.evaluateAll((items) => items.length >= 28 && items.every((date) => {
          const target = date.closest("button") ?? date;
          const { left, right, width, height } = target.getBoundingClientRect();
          return left >= 0 && right <= document.documentElement.clientWidth && width >= 24 && height >= 44;
        })), `The exam calendar dates fit at ${width}px`);
        await roadmap.locator(".exam-roadmap-day").first().tap();
        const note = roadmap.getByRole("textbox", { name: "Day notes", exact: true });
        ok(await note.evaluate((field) => {
          const bounds = field.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= document.documentElement.clientWidth;
        }), `The day note fits the calendar panel at ${width}px`);
        await roadmap.getByRole("button", { name: "Show whole month", exact: true }).tap();
      }
      if (pageName === "activity") {
        const monthNavigation = panel.getByRole("group", { name: "Month navigation", exact: true });
        ok(await monthNavigation.getByRole("button").evaluateAll((buttons) =>
          buttons.length === 2 && buttons.every((button) => {
            const { left, right, width, height } = button.getBoundingClientRect();
            return left >= 0 && right <= document.documentElement.clientWidth && width === 44 && height === 44;
          })), `The Focus trends month buttons fit and have room to tap at ${width}px`);
      }
      if (pageName === "pomodoro") {
        const timer = panel.locator(".timer-panel");
        await verifyConcentricCorners(timer.locator(".mode-selector"), "::before");
        ok(await timer.evaluate((card) => {
          const dial = card.querySelector(".timer-face")!.getBoundingClientRect();
          const digits = card.querySelector(".timer-digits")!.getBoundingClientRect();
          const buttons = card.querySelectorAll("button");
          return digits.left >= dial.left && digits.right <= dial.right && [...buttons].every((button) => {
            const { left, right, width, height } = button.getBoundingClientRect();
            return left >= 0 && right <= document.documentElement.clientWidth && width >= 44 && height >= 44;
          });
        }), `The countdown and touch controls fit at ${width}px`);
        const phase = panel.locator(".cycle-node").last();
        await phase.tap();
        equal(await phase.getAttribute("aria-pressed"), "true");
      }
      if (pageName === "activity") {
        await verifyActivityCalendar(page, 6);
        ok(await panel.locator(".calendar-month-days .activity-cell").first().evaluate((cell) => cell.getBoundingClientRect().width >= 15),
          `The heatmap cells remain visible at ${width}px`);
        for (const [plot, axis] of [[".time-tracking-plot", ".time-tracking-dates"], [".focus-hours-plot", ".focus-hours-axis"]]) {
          ok(await panel.locator(plot).evaluate((element, selector) => {
            const labels = element.querySelectorAll(`${selector} > span`);
            return element.scrollWidth <= element.clientWidth && getComputedStyle(labels[0]).fontSize === "11px" &&
              Array.from(labels).slice(1).every((label, index) =>
                labels[index].getBoundingClientRect().right <= label.getBoundingClientRect().left);
          }, axis), `Chart axis labels fit without overlap at ${width}px`);
        }
      }
      if (pageName === "planning") {
        ok(await panel.locator(".exam-timeline").evaluate((timeline) => {
          const zones = [...timeline.querySelectorAll(":scope > li")].map((zone) => zone.getBoundingClientRect());
          return zones.length === 3 && zones.every((zone, index) =>
            zone.left === zones[0].left && zone.width === zones[0].width && (index === 0 || zone.top >= zones[index - 1].bottom));
        }), `The three Planning sessions stack without overlap at ${width}px`);
      }
      if (pageName === "settings") {
        const settings = panel.locator(".settings-surface");
        await verifyConcentricCorners(settings.locator(".settings-exam-period-list li").first(), "button");
      }
    }
    equal(await cornerRadius(page.locator(".timer-panel")), "19px");
    await verifyStudyCornerSizes(page);
  }
}

async function verifyActivityCalendar(page: Page, expectedRows: number) {
  const calendar = page.getByTestId("activity-calendar");
  const widthFits = await calendar.evaluate((element) => element.scrollWidth <= element.clientWidth);
  ok(widthFits, "The entire heatmap fits without horizontal scrolling");
  equal(await calendar.locator(".calendar-month").count(), 12);
  const weekdays = calendar.locator(".weekday-labels:visible");
  equal(await weekdays.count(), expectedRows, "Each row starts with a visible weekday axis");
  deepEqual(await weekdays.first().locator("span").allTextContents(), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
}

async function verifyDesktopNotifications() {
  const context = await createTestContext();
  observe(context);
  const original = (await snapshot()).preferences.notificationsEnabled;
  try {
    await context.addInitScript(() => {
      const log: string[] = [];
      const tags: (string | undefined)[] = [];
      let allowNotifications!: () => void;
      const permissionDecision = new Promise<void>((resolve) => { allowNotifications = resolve; });
      class TestNotification extends EventTarget {
        static permission: NotificationPermission = "default";
        static async requestPermission(): Promise<NotificationPermission> {
          Reflect.set(globalThis, "dyntickNotificationPermissionRequests", Reflect.get(globalThis, "dyntickNotificationPermissionRequests") + 1);
          await permissionDecision;
          return this.permission = "granted";
        }
        constructor(_title: string, options: NotificationOptions) {
          super();
          log.push(options.body ?? "");
          tags.push(options.tag);
          const result = Reflect.get(globalThis, "dyntickNotificationEvent");
          if (result) queueMicrotask(() => this.dispatchEvent(new Event(result)));
        }
      }
      Object.defineProperty(globalThis, "Notification", { value: TestNotification });
      Reflect.set(globalThis, "dyntickNotificationLog", log);
      Reflect.set(globalThis, "dyntickNotificationTags", tags);
      Reflect.set(globalThis, "dyntickNotificationEvent", "show");
      Reflect.set(globalThis, "dyntickNotificationPermissionRequests", 0);
      Reflect.set(globalThis, "dyntickAllowNotifications", allowNotifications);
    });
    const page = await context.newPage();
    await page.goto(new URL("#settings", base).href);
    await ready(page);
    await skipOnboarding(page);
    const notificationSettings = page.getByRole("group", { name: "Notification", exact: true });
    const notification = notificationSettings.getByRole("switch", { name: "Desktop notifications", exact: true });
    equal(await notification.isChecked(), false);
    const preview = notificationSettings.getByRole("button", { name: "Preview notification", exact: true });
    equal(await preview.isDisabled(), true, "The preview is disabled while Desktop notifications is off");
    const previewSurface = notificationSettings.locator(".notification-preview");
    await previewSurface.click();
    await verifySwitchFeedback(previewSurface);
    equal(await notification.isChecked(), false, "Clicking the locked preview leaves Desktop notifications off");
    equal(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationPermissionRequests")), 0);
    await page.getByText("Choose Allow if your browser asks for permission.").waitFor();
    await notification.click();
    await preview.click();
    await notificationSettings.getByRole("status").filter({ hasText: "permission icon in the address bar" }).waitFor();
    equal(await preview.isDisabled(), true, "The preview waits for the pending browser permission");
    equal(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationPermissionRequests")), 1);
    await page.evaluate(() => { Reflect.get(globalThis, "dyntickAllowNotifications")(); });
    await notificationSettings.getByRole("status").filter({ hasText: "Your browser showed the test notification." }).waitFor();
    const previewMessage = "This is a test notification from Dyntick.";
    deepEqual(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationLog")), [previewMessage]);
    ok(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationTags")[0] === undefined),
      "A preview is a fresh alert and cannot be suppressed by a previous preview tag");
    await page.evaluate(() => { Reflect.set(globalThis, "dyntickNotificationEvent", "error"); });
    await preview.click();
    await notificationSettings.getByRole("status").filter({ hasText: "The browser couldn’t show the preview." }).waitFor();
    await page.evaluate(() => { Reflect.set(globalThis, "dyntickNotificationEvent", null); });
    await preview.click();
    await notificationSettings.getByRole("status").filter({ hasText: "The browser didn’t confirm the preview." }).waitFor();
    await notification.click();
    equal(await preview.isDisabled(), true, "Turning off desktop notifications disables the preview immediately");
    await notification.click();
    await page.evaluate(() => {
      Reflect.set(globalThis, "dyntickNotificationEvent", "show");
      (Reflect.get(globalThis, "dyntickNotificationLog") as string[]).length = 0;
    });
    await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
    await page.getByText("Preferences saved.", { exact: true }).waitFor();
    await ready(page);
    const state = await snapshot();
    equal(state.preferences.notificationsEnabled, true);

    await page.route("**/api/state", (route) => route.fulfill({ json: state }));
    const messages = ["Focus session complete.", "Short break complete.", "Long break complete."];
    for (const [index, mode] of (["focus", "shortBreak", "longBreak"] as const).entries()) {
      state.revision++;
      state.timer = { ...state.timer, mode, status: "completed", remainingMs: 0, endAt: null,
        completionId: state.timer.completionId + 1, lastCompletedMode: mode };
      if (mode === "longBreak") {
        state.timer = { ...state.timer, mode: "focus", status: "running", remainingMs: state.timer.durationMs,
          endAt: state.serverNow + state.timer.durationMs };
      }
      await page.waitForFunction((count) => (Reflect.get(globalThis, "dyntickNotificationLog") as string[]).length === count, index + 1);
    }

    state.revision++;
    await page.waitForFunction((revision) => document.querySelector(".app-shell")?.getAttribute("data-revision") === String(revision), state.revision);
    deepEqual(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationLog")), messages, "Polling does not repeat desktop alerts");
    state.preferences.notificationsEnabled = false;
    state.revision++;
    state.timer.completionId++;
    await page.waitForFunction((revision) => document.querySelector(".app-shell")?.getAttribute("data-revision") === String(revision), state.revision);
    deepEqual(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationLog")), messages, "Opting out suppresses the next alert");

    state.preferences.notificationsEnabled = true;
    await page.reload();
    await ready(page);
    deepEqual(await page.evaluate(() => Reflect.get(globalThis, "dyntickNotificationLog")), [], "Opening Dyntick does not replay a completion");
  } finally {
    await context.close();
    if ((await snapshot()).preferences.notificationsEnabled !== original) {
      await action({ type: "preferences", patch: { notificationsEnabled: original } });
    }
  }
}

async function verifySingleBundleTabs() {
  const context = await createTestContext();
  try {
    await context.addInitScript(({ origin, onboardingKey, versionKey, version }) => {
      if (location.origin !== origin) return;
      localStorage.setItem(onboardingKey, "seen");
      localStorage.setItem(versionKey, version);
    }, { origin: new URL(base).origin, onboardingKey: ONBOARDING_SEEN_KEY, versionKey: RELEASE_NOTES_VERSION_KEY, version: installedBuild });
    const page = await context.newPage();
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "script") scripts.push(request.url());
    });
    await page.goto(base);
    const studyTabs = ["activity", "planning", "settings"] as const;
    for (const tab of studyTabs) {
      equal(await page.locator(`#panel-${tab} > *`).count(), 0, `${tab} renders only after it is visited`);
      await showStudyPage(page, tab);
    }
    equal(scripts.length, 1, `Opening each tab uses the initial bundle (requested ${scripts.join(", ")})`);
  } finally {
    await context.close();
  }
}

async function verifyAvailableUpdateNotice() {
  const context = await browser.newContext();
  observe(context);
  try {
    const [major, minor, patch] = installedBuild.split(".").map(Number);
    const firstUpdate = `${major}.${minor}.${patch + 1}`;
    const secondUpdate = `${major}.${minor}.${patch + 2}`;
    let latest = installedBuild;
    await context.route(latestReleaseRoute, (route) => route.fulfill({ json: { version: latest, tag: latest, notes: null } }));
    await context.addInitScript(({ origin, onboardingKey, versionKey, version }) => {
      if (location.origin !== origin) return;
      localStorage.setItem(onboardingKey, "seen");
      localStorage.setItem(versionKey, version);
    }, { origin: new URL(base).origin, onboardingKey: ONBOARDING_SEEN_KEY, versionKey: RELEASE_NOTES_VERSION_KEY, version: installedBuild });

    const page = await context.newPage();
    await page.goto(base);
    await ready(page);
    const footerVersion = (version: string) => page.locator(".site-footer-latest").filter({ hasText: `v${version}` });
    const notice = page.getByRole("dialog", { name: "Update available!", exact: true });
    const popup = page.locator("dialog#update-available");
    const acknowledge = notice.getByRole("button", { name: "OK", exact: true });
    const seenVersion = () => page.evaluate((key) => localStorage.getItem(key), UPDATE_NOTICE_VERSION_KEY);
    const refresh = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await footerVersion(installedBuild).waitFor();
    equal(await notice.count(), 0, "The installed version does not open an available-update notice");

    await page.evaluate((hash) => { location.hash = hash; }, ACTIVITY_DEMO_HASH);
    const preview = page.getByRole("region", { name: "Lab demo", exact: true })
      .getByRole("button", { name: "Preview update notice", exact: true });
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (text: string) => { Reflect.set(window, "copiedUpdateCommand", text); },
      } });
    });
    await preview.click();
    const command = await notice.locator("code").textContent();
    equal(command, "docker compose up -d --wait");
    await notice.getByRole("button", { name: "Copy command", exact: true }).click();
    await notice.getByRole("status").filter({ hasText: "Command copied." }).waitFor();
    equal(await page.evaluate(() => Reflect.get(window, "copiedUpdateCommand")), command);
    await acknowledge.click();
    await popup.waitFor({ state: "hidden" });
    ok(await preview.evaluate((button) => document.activeElement === button), "Dismissing the preview restores focus to its button");
    await preview.click();
    await acknowledge.click();
    await popup.waitFor({ state: "hidden" });
    equal(await seenVersion(), null, "Previewing the notice does not mark a release as seen");
    await showStudyPage(page, "dashboard");

    await page.getByTestId("sync-status").click();
    const syncDetails = page.getByRole("dialog", { name: "Sync and storage", exact: true });
    await syncDetails.waitFor();
    latest = firstUpdate;
    await refresh();
    await footerVersion(firstUpdate).waitFor();
    equal(await popup.getAttribute("open"), null, "The notice waits for the current dialog");
    await syncDetails.getByRole("button", { name: "Close", exact: true }).click();

    await notice.waitFor();
    equal(await popup.evaluate((element) => getComputedStyle(element).animationName), "dialog-opening-bounce");
    equal(await notice.getByRole("button").count(), 2);
    await acknowledge.click();
    await popup.waitFor({ state: "hidden" });
    equal(await seenVersion(), firstUpdate);

    await page.reload();
    await ready(page);
    await footerVersion(firstUpdate).waitFor();
    await showStudyPage(page, "dashboard");
    equal(await popup.getAttribute("open"), null, "Reloading does not repeat the notice for the same version");
    latest = secondUpdate;
    await refresh();
    await notice.waitFor();
    await acknowledge.click();
    await popup.waitFor({ state: "hidden" });
    equal(await seenVersion(), secondUpdate);
  } finally {
    await context.close();
  }
}

async function captureAcademicTimeline({ serverNow, instanceId }: Pick<Snapshot, "serverNow" | "instanceId">) {
  const dateAt = (days: number) => {
    const date = new Date(serverNow);
    date.setDate(date.getDate() + days);
    return localDayKey(date);
  };
  const academicYear = Number(dateAt(0).slice(0, 4));
  const exams: Exam[] = [
    { id: "history", name: "History", academicYear, session: null, credits: 6, examDate: dateAt(-9), completed: true, grade: "25/30" },
    { id: "physics", name: "Physics", academicYear, session: null, credits: 9, examDate: dateAt(-2), completed: true, grade: "28/30" },
  ];
  for (const [id, name, failedOn, nextSitting, grade] of [
    ["statistics", "Statistics", -7, 3, "17/30"],
    ["computer-science", "Computer Science", -6, 4, "16/30"],
    ["machine-learning", "Machine Learning", -5, 6, "15/30"],
  ] as const) {
    exams.push({ id, name, academicYear, session: null, credits: 6, examDate: dateAt(nextSitting),
      completed: false, grade: null, attempts: [{ id: `${id}-first`, date: dateAt(failedOn), outcome: "notPassed", grade }] });
  }
  const context = await createTestContext({ viewport: { width: 1440, height: 1024 }, colorScheme: "dark", reducedMotion: "reduce" });
  observe(context);
  try {
    await context.addInitScript(({ origin, onboardingKey, versionKey, version, instanceId, exams }) => {
      if (location.origin !== origin) return;
      localStorage.setItem(onboardingKey, "seen");
      localStorage.setItem(versionKey, version);
      // Leave the fresh SQLite volume untouched for the legacy migration test below.
      localStorage.setItem(`dyntick.migrated.v2.${instanceId}`, "done");
      sessionStorage.setItem("dyntick.sample-exams.v1", JSON.stringify({ preset: "few", count: exams.length, gradeSystem: "outOf30", exams }));
    }, { origin: new URL(base).origin, onboardingKey: ONBOARDING_SEEN_KEY, versionKey: RELEASE_NOTES_VERSION_KEY,
      version: installedBuild, instanceId, exams });
    const page = await context.newPage();
    await page.goto(`${base}/#dashboard`);
    await ready(page);
    await waitForEntrance(page.locator("#panel-dashboard"));
    const timeline = page.getByRole("region", { name: "Academic timeline", exact: true });
    equal(await timeline.locator(".exam-history-next-line").count(), 3, "The preview shows three open retake branches");
    const pendingLegend = timeline.locator('.exam-history-legend [data-legend="pending"]');
    equal(await pendingLegend.textContent(), "Still to sit");
    equal(await pendingLegend.locator(".exam-history-legend-line").evaluate((swatch) =>
      getComputedStyle(swatch).borderBlockStartStyle), "dashed", "The legend identifies unfinished retake lines");
    const viewport = timeline.locator(".exam-history-viewport");
    await viewport.evaluate((element) => { element.scrollLeft = 0; });
    await timeline.screenshot({ path: `${output}/academic-timeline-open-branches-desktop.png`, animations: "disabled" });

    await page.setViewportSize({ width: 430, height: 932 });
    await viewport.evaluate((element) => {
      const marker = element.querySelector("[data-phase='fork'] .exam-history-marker")!.getBoundingClientRect();
      element.scrollLeft += marker.left - element.getBoundingClientRect().left - 8;
    });
    await timeline.screenshot({ path: `${output}/academic-timeline-open-branches-phone.png`, animations: "disabled" });
  } finally {
    await context.close();
  }
}

async function verifyResponsiveCycle() {
  const context = await createTestContext({ viewport: { width: 1440, height: 1050 }, locale: "en-US" });
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  try {
    const page = await context.newPage();
    await page.goto(base);
    await ready(page);
    await skipOnboarding(page);
    await showStudyPage(page, "pomodoro");
    await page.locator('.cycle-panel .study-card-note svg[data-icon="info"]').waitFor();
    equal(await page.getByText("Select a step to see its duration.", { exact: true }).count(), 0);
    const todayNote = page.locator(".today-panel .study-card-note");
    await todayNote.locator('svg[data-icon="info"]').waitFor();
    for (let sessions = 1; sessions <= MAX_CYCLE_SESSIONS; sessions++) {
      await showStudyPage(page, "settings");
      await page.locator('input[name="longBreakInterval"]').fill(String(sessions));
      await page.locator('input[name="longBreakInterval"]').press("Enter");
      await ready(page);
      await showStudyPage(page, "pomodoro");
      const unit = sessions === 1 ? "session" : "sessions";
      await todayNote.getByText(`One full cycle consists of ${sessions} ${unit}.`, { exact: true }).waitFor();
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 1050 });
        await page.waitForFunction(() => {
          const map = document.querySelector(".cycle-map-canvas")!;
          const svg = map.querySelector("svg")!;
          return Math.abs(map.clientWidth - svg.viewBox.baseVal.width) <= 1;
        });
        if (sessions === 1) {
          ok(await page.locator(".timer-panel").evaluate((panel, viewportWidth) => {
            const card = panel.getBoundingClientRect();
            const controls = panel.querySelector(".timer-panel-top")!.getBoundingClientRect();
            const face = panel.querySelector(".timer-face")!.getBoundingClientRect();
            const actions = panel.querySelector(".timer-actions")!.getBoundingClientRect();
            const beforeFace = face.top - controls.bottom;
            const afterFace = actions.top - face.bottom;
            return beforeFace > 0 && afterFace > 0 && Math.abs(beforeFace - afterFace) < 1 &&
              Math.abs((controls.top - card.top) - (card.bottom - actions.bottom)) < 1 &&
              Math.abs((face.left + face.right) - (card.left + card.right)) < 2 &&
              Math.abs(face.width - face.height) < 1 &&
              (viewportWidth < 1440 || face.width >= 380);
          }, width), `Pomodoro uses balanced spacing and a centered clock at ${width}px`);
          ok(await page.locator(".timer-panel-top").evaluate((row) => {
            const bounds = row.getBoundingClientRect();
            const modes = row.querySelector(".mode-selector")!.getBoundingClientRect();
            const sound = row.querySelector(".sound-button")!.getBoundingClientRect();
            const fullScreen = row.querySelector(".timer-fullscreen-button")!.getBoundingClientRect();
            return modes.left >= bounds.left && modes.right <= sound.left && sound.right <= fullScreen.left && fullScreen.right <= bounds.right
              && modes.height === 50 && sound.height === 50
              && sound.width === fullScreen.width && sound.height === fullScreen.height
              && Math.abs((sound.top + sound.bottom) / 2 - (modes.top + modes.bottom) / 2) < 1;
          }), `The matching sound and full-screen controls fit beside the timer modes at ${width}px`);
          ok(await page.locator(".timer-colon").evaluate((colon) => {
            const before = colon.previousElementSibling!.getBoundingClientRect();
            const after = colon.nextElementSibling!.getBoundingClientRect();
            const text = document.createRange();
            text.selectNodeContents(colon);
            const glyph = text.getBoundingClientRect();
            return Math.abs((glyph.left + glyph.right) / 2 - (before.right + after.left) / 2) <= 1;
          }), `The clock separator is centered between the digit slots at ${width}px`);
        }
        const geometry = await page.getByTestId("cycle-map").evaluate((map) => {
          const canvas = map.querySelector<HTMLElement>(".cycle-map-canvas")!;
          const bounds = canvas.getBoundingClientRect();
          const targets = [...map.querySelectorAll(".cycle-node")].map((button) => {
            const r = button.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
          });
          return {
            documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
            canvasFits: canvas.scrollWidth <= canvas.clientWidth && canvas.scrollHeight <= canvas.clientHeight,
            allVisible: targets.every((r) => r.left >= bounds.left - .5 && r.right <= bounds.right + .5 && r.top >= bounds.top - .5 && r.bottom <= bounds.bottom + .5),
            targets,
          };
        });
        ok(geometry.documentFits && geometry.canvasFits && geometry.allVisible, `The complete ${sessions}-session cycle must fit at ${width}px`);
        equal(geometry.targets.length, sessions * 2);
        for (let index = 0; index < geometry.targets.length; index++) {
          const a = geometry.targets[index];
          ok(a.width >= 44 && a.height >= 44,
            `Cycle target ${index + 1} measures ${a.width}×${a.height}px for ${sessions} sessions at ${width}px, below the 44×44px minimum`);
          for (const b of geometry.targets.slice(index + 1)) {
            ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, "Cycle hitboxes must not overlap");
          }
        }
        ok(await page.getByTestId("cycle-map").evaluate((map, phases) => {
          const arrows = [...map.querySelectorAll(".cycle-map-arrow")];
          const track = map.querySelector<SVGPathElement>(".cycle-map-outline")!;
          if (arrows.length !== phases * 2) return false;
          const trackLength = track.getTotalLength();
          return arrows.every((arrow, index) => {
            const timing = arrow.getAnimations()[0]?.effect?.getTiming();
            if (!timing || typeof timing.delay !== "number" || timing.iterations !== Infinity) return false;
            const duration = Number(timing.duration);
            const phase = (index + .5) / arrows.length;
            return Math.abs(duration / trackLength - 160) < 2 &&
              Math.abs(-timing.delay / duration - phase) < 1e-5;
          });
        }, sessions * 2), `Cycle arrows move clockwise at equal intervals for ${sessions} sessions at ${width}px`);
        if (sessions === MAX_CYCLE_SESSIONS && (width === 320 || width === 1440)) {
          await page.locator(".cycle-panel").screenshot({ path: `${output}/cycle-${width}-6-sessions.png`, animations: "disabled" });
        }
      }
    }
    const cycleArrow = page.locator(".cycle-map-arrow").first();
    const movingArrowCount = await page.locator(".cycle-map-arrow:visible").count();
    equal(movingArrowCount, MAX_CYCLE_SESSIONS * 4, "The six-session cycle has two arrows per gap in total");
    const arrowStart = await cycleArrow.evaluate((arrow) => {
      const { x, y } = arrow.getBoundingClientRect();
      return { x, y };
    });
    await page.waitForFunction(({ x, y }) => {
      const arrow = document.querySelector(".cycle-map-arrow")!;
      const bounds = arrow.getBoundingClientRect();
      return Math.hypot(bounds.x - x, bounds.y - y) > 2;
    }, arrowStart);
    ok(await cycleArrow.evaluate((element) => {
      const arrow = element as SVGPathElement;
      const outline = arrow.ownerSVGElement!.querySelector<SVGPathElement>(".cycle-map-outline")!;
      const progress = (parseFloat(getComputedStyle(arrow).offsetDistance) / 100 + 1) % 1;
      const point = outline.getPointAtLength(progress * outline.getTotalLength());
      const tip = new DOMPoint().matrixTransform(arrow.getCTM()!)
        .matrixTransform(outline.getCTM()!.inverse());
      return Math.hypot(tip.x - point.x, tip.y - point.y) < 2;
    }), "The moving arrow stays on the cycle outline");
    const cycleFaces = await page.locator(".cycle-node-face").evaluateAll(faces => faces.map(face => {
      const { width, height, borderRadius } = getComputedStyle(face);
      return [width, height, borderRadius];
    }));
    ok(cycleFaces.length > 0 && cycleFaces.every(face => face.join() === "45px,45px,12px"),
      "Focus, pause and coffee buttons share the same 45 × 45 px rounded shape");
    ok(await page.locator(".cycle-map-node-cutout").evaluateAll((cutouts) => cutouts.length > 0 && cutouts.every((cutout) =>
      getComputedStyle(cutout).getPropertyValue("rx") === "12px")),
    "The arrow mask uses the same corner radius as the cycle buttons");
    const node = page.locator('.cycle-node[data-mode="shortBreak"]').first();
    const nodeBefore = await node.boundingBox();
    await node.hover();
    deepEqual(await node.boundingBox(), nodeBefore, "Hover must not move the cycle hitbox");
    equal(await node.evaluate((element) => getComputedStyle(element).boxShadow), "none", "The transparent hitbox must not acquire a rectangular shadow");
    equal(await node.evaluate((element) => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
    await page.locator(".cycle-panel").screenshot({ path: `${output}/cycle-hover.png`, animations: "disabled" });
    await verifyButtonIconHover(page.locator(".primary-action"));
    await verifyButtonIconHover(page.locator(".reset-action"));
    const soundButton = page.locator(".sound-button");
    await page.mouse.move(0, 0);
    ok(await soundButton.evaluate(async (button) => {
      const reset = document.querySelector(".reset-action")!;
      await Promise.all([button, reset].flatMap((control) =>
        control.getAnimations().map((animation) => animation.finished.catch(() => {}))));
      const { width, height } = button.getBoundingClientRect();
      const sound = getComputedStyle(button);
      const secondary = getComputedStyle(reset);
      return width === 50 && height === 50 &&
        ["background-color", "border-top-color", "border-radius", "box-shadow"].every((property) =>
          sound.getPropertyValue(property) === secondary.getPropertyValue(property));
    }), "The sound toggle matches the secondary icon buttons");
    await verifyButtonIconHover(soundButton);
    const inactiveMode = page.locator('.mode-selector button[aria-pressed="false"]').first();
    await verifyButtonLabelHover(inactiveMode);
    const modeSelector = page.locator(".mode-selector");
    await verifyConcentricCorners(modeSelector, "::before");
    equal(await modeSelector.evaluate((element) => getComputedStyle(element).overflow), "clip");
    equal(await inactiveMode.evaluate(button => getComputedStyle(button).backgroundColor), "rgba(0, 0, 0, 0)",
      "Hover lifts the timer mode label without filling the button");
    await verifyButtonIconHover(node);

    const timerCard = page.locator(".timer-panel");
    const enterFullScreen = page.getByRole("button", { name: "Enter full screen", exact: true });
    const exitFullScreen = page.getByRole("button", { name: "Exit full screen", exact: true });
    const timerBeforeFullScreen = (await snapshot()).timer;
    await enterFullScreen.click();
    await exitFullScreen.waitFor();
    await page.waitForFunction(() => {
      const card = document.querySelector(".timer-panel");
      if (!card || (document.fullscreenElement !== card && !card.hasAttribute("data-expanded"))) return false;
      const { top, left, width, height } = card.getBoundingClientRect();
      return Math.abs(top) <= 1 && Math.abs(left) <= 1 &&
        Math.abs(width - innerWidth) <= 1 && Math.abs(height - innerHeight) <= 1;
    }, undefined, { timeout: 5000 }).catch(async (cause) => {
      const layout = await timerCard.evaluate((card) => ({
        card: card.getBoundingClientRect().toJSON(), viewport: [innerWidth, innerHeight],
        nativeFullScreen: document.fullscreenElement === card,
      }));
      throw new Error(`Full-screen timer card did not fit the viewport: ${JSON.stringify(layout)}`, { cause });
    });
    await exitFullScreen.click();
    await enterFullScreen.waitFor();
    deepEqual((await snapshot()).timer, timerBeforeFullScreen, "Full screen leaves the timer unchanged");
    await page.evaluate(() => { Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: false }); });
    await enterFullScreen.click();
    await timerCard.and(page.locator("[data-expanded]")).waitFor();
    equal(await page.locator(".topbar").evaluate((bar) => (bar as HTMLElement).inert), true);
    await page.keyboard.press("Escape");
    await enterFullScreen.waitFor();
    equal(await page.locator(".topbar").evaluate((bar) => (bar as HTMLElement).inert), false);
    await page.evaluate(() => { Reflect.deleteProperty(document, "fullscreenEnabled"); });

    await verifyButtonIconHover(page.locator(".topbar-actions .theme-button"));
    await showStudyPage(page, "settings");
    await verifyButtonIconHover(page.locator(".language-picker .select-trigger"), "globe");
    await verifyButtonLabelHover(page.locator(".language-picker .select-trigger"));
    const language = page.getByTestId("language-selector");
    const trigger = await page.locator(".language-picker .select-trigger").boundingBox();
    const button = await language.boundingBox();
    ok(trigger && button && Math.abs(button.x - trigger.x) <= 2 && Math.abs(button.y - trigger.y) <= 2 && Math.abs(button.width - trigger.width) <= 2 && Math.abs(button.height - trigger.height) <= 2,
      "The language button must cover the complete visible control");
    const themeButton = await page.locator(".topbar-actions .theme-button").boundingBox();
    ok(themeButton && themeButton.width === 44 && themeButton.height === 44, "The header theme button is 44×44px");
    await page.mouse.click(trigger.x + 12, trigger.y + trigger.height / 2);
    await page.getByRole("listbox").waitFor();
    equal(await language.evaluate((element) => getComputedStyle(element).boxShadow), "none");
    await page.screenshot({ path: `${output}/controls-language-hover.png`, fullPage: true, animations: "disabled" });
    await language.press("Escape");
    await page.mouse.click(trigger.x + trigger.width - 12, trigger.y + trigger.height / 2);
    await page.getByRole("listbox").waitFor();
    await language.press("Escape");
    await showStudyPage(page, "pomodoro");

    const longBreak = page.locator('.cycle-node[data-mode="longBreak"]');
    await longBreak.locator('svg[data-icon="cup"]').waitFor();
    await longBreak.click();
    equal(await page.getByTestId("countdown").getAttribute("aria-label"), "25:00");
    await page.getByTestId("cycle-detail").getByText("Long break", { exact: true }).waitFor();
    for (const tab of await page.locator(".main-nav button").all()) {
      await verifyButtonIconHover(tab);
      await verifyButtonLabelHover(tab);
    }
    await verifyButtonLabelHover(page.getByRole("button", { name: "Start focusing", exact: true }));
    await page.locator(".topbar").screenshot({ path: `${output}/navigation-hover.png`, animations: "disabled" });
    await page.getByRole("button", { name: "Switch to dark theme", exact: true }).click();
    await ready(page);
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await page.locator(".cycle-panel").screenshot({ path: `${output}/cycle-dark-contrast.png`, animations: "disabled" });
    ok(await page.locator(".cycle-panel").evaluate((cycle) => {
      const cycleStyle = getComputedStyle(cycle);
      const todayStyle = getComputedStyle(document.querySelector(".today-panel")!);
      return ["background-color", "border-color", "border-radius", "box-shadow", "padding"].every((property) =>
        cycleStyle.getPropertyValue(property) === todayStyle.getPropertyValue(property));
    }), "Current cycle and Today use the same card styling");
    const cycleContrast = await page.locator(".cycle-panel").evaluate(element => {
      const luminance = (color: string) => {
        const values = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => color.startsWith("color(") ? value : value / 255);
        const linear = values.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
        return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
      };
      const card = luminance(getComputedStyle(element).backgroundColor);
      const canvas = luminance(getComputedStyle(document.body).backgroundColor);
      return (Math.max(card, canvas) + .05) / (Math.min(card, canvas) + .05);
    });
    ok(cycleContrast >= 1.3, "The dark cycle card must be visibly separated from the page canvas");
    console.log(`Dark cycle card contrast against canvas: ${cycleContrast.toFixed(2)}:1; navigation icon bounds passed.`);
    await page.getByRole("button", { name: "Switch to light theme", exact: true }).click();
    await ready(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    equal(await cycleArrow.evaluate((arrow) => getComputedStyle(arrow).animationName), "none",
      "Cycle arrows stay still with reduced motion");
    equal(await page.locator(".cycle-map-arrow:visible").count(), movingArrowCount, "Reduced motion shows the same arrows in fixed positions");
    const planningTab = page.locator("#tab-planning");
    await planningTab.hover();
    equal(await planningTab.locator(".icon-motion").evaluate((icon) => getComputedStyle(icon).transform), "none");
    equal(await planningTab.locator(".button-label").evaluate((label) => getComputedStyle(label).transform), "none");
    await node.hover();
    equal(await node.locator(".cycle-node-face").evaluate((element) => getComputedStyle(element).transform), "none");
    await showStudyPage(page, "activity");
    equal(await page.locator("#panel-activity").evaluate((element) => getComputedStyle(element).filter), "none");
    equal(await page.locator("#panel-activity").evaluate((element) => getComputedStyle(element).animationName), "none");
    await showStudyPage(page, "pomodoro");
    console.log("Responsive cycle checks passed: 30 viewport/session combinations, full visibility, non-overlapping 44px targets, stable hover hitboxes, complete language trigger and reduced motion.");
  } finally {
    await context.close();
  }
}

try {
  const initial = await snapshot();
  equal(initial.initialized, false, "Browser migration checks require a fresh production SQLite volume");
  equal(initial.preferences.language, "en", "The initial language must never be inferred from a browser locale");
  equal(initial.preferences.creditSystem, "CFU");
  equal(initial.preferences.gradeSystem, "outOf30");
  await captureAcademicTimeline(initial);

  // Test data belongs only to this isolated CI installation. Seed the old storage format
  // to exercise the actual 1.x -> 2.0 migration, including completion during an absence.
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1024 }, colorScheme: "light", locale: "it-IT", timezoneId: "Europe/Rome" });
  observe(desktop);
  await desktop.route(latestReleaseRoute, (route) => route.fulfill({ json: {
    version: "2.8.0",
    tag: "v2.8.0",
    notes: "Welcome to Dyntick v. 2.8.0  \nA simple yet functional space to study.\n\nThis version includes:\n\n- A sample release note.",
  } }));
  await desktop.addInitScript((origin) => {
    if (location.origin !== origin) return;
    if (localStorage.getItem("browser-legacy-seeded")) return;
    const now = Date.now();
    localStorage.setItem("browser-legacy-seeded", "true");
    localStorage.setItem("dyntick.preferences.v1", JSON.stringify({
      focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, longBreakInterval: 4,
      language: "en", theme: "light", soundEnabled: false,
    }));
    localStorage.setItem("dyntick.activity.v1", JSON.stringify({ version: 1, entries: {
      "browser-old-focus": { id: "browser-old-focus", completedAt: now - 86_400_000, minutes: 25 },
    } }));
    sessionStorage.setItem("dyntick.timer.v1", JSON.stringify({
      version: 1, mode: "focus", status: "running", durationMs: 60_000, remainingMs: 60_000,
      endAt: now - 1000, completedFocuses: 3, completionId: 3,
      focusSessionId: "browser-expired-focus", lastFocusCompletion: null,
    }));
  }, new URL(base).origin);
  const page = await desktop.newPage();
  tracePomodoro(page);
  await page.goto(base);
  await ready(page);
  const onboarding = onboardingDialog(page);
  await waitForEntrance(onboarding);
  ok(await onboarding.getByRole("heading", { level: 3 }).evaluate((heading) =>
    heading === document.activeElement && getComputedStyle(heading).outlineStyle === "none" && !window.getSelection()?.toString()),
  "The welcome heading receives initial focus without a ring or selected text");
  await page.keyboard.press("Tab");
  ok(await onboarding.getByRole("button", { name: "Customize Dyntick", exact: true }).evaluate((button) =>
    button === document.activeElement && getComputedStyle(button).outlineStyle !== "none"),
  "Tab moves to the first tutorial button and shows its focus ring");
  equal(new URL(page.url()).hash, "#dashboard", "The welcome guide opens over the initially selected tab");
  equal(await page.evaluate((key) => localStorage.getItem(key), ONBOARDING_SEEN_KEY), null);
  const beforeOnboarding = await snapshot();
  const idlePoll = await page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/state" && response.status() === 204);
  equal(idlePoll.request().headers()[SYNC_REVISION_HEADER.toLowerCase()],
    snapshotVersion(beforeOnboarding.instanceId, beforeOnboarding.revision));
  ok(Number(await idlePoll.headerValue(SYNC_TIME_HEADER)) > 0, "An unchanged sync sends the server clock");
  equal(await page.locator("#panel-activity > *, #panel-planning > *, #panel-settings > *").count(), 0,
    "Unvisited tabs leave their content unmounted");
  await onboarding.getByRole("button", { name: "Plan my exams", exact: true }).click();
  await onboarding.waitFor({ state: "hidden" });
  equal(await page.evaluate((key) => localStorage.getItem(key), RELEASE_NOTES_VERSION_KEY), installedBuild,
    "A first visit remembers the build without opening release notes over the tutorial");
  const tour = page.getByRole("region", { name: "Dyntick tour", exact: true });
  const nextStep = tour.getByRole("button", { name: "Next step", exact: true });
  const highlightedControl = page.locator("[data-onboarding-target]");
  const verifyTipPlacement = () => page.waitForFunction(() => {
    const tip = document.querySelector(".onboarding-guide")?.getBoundingClientRect();
    const control = document.querySelector("[data-onboarding-target]")?.getBoundingClientRect();
    if (!tip || !control) return false;
    const gaps = [tip.top - control.bottom, control.top - tip.bottom, tip.left - control.right, control.left - tip.right];
    return gaps.some((gap) => gap >= 0 && gap <= 18) &&
      tip.left >= 0 && tip.top >= 0 && tip.right <= document.documentElement.clientWidth && tip.bottom <= window.innerHeight;
  });
  const tourOrder = ["settings", "planning", "pomodoro", "activity"] as const;
  for (const [index, section] of tourOrder.entries()) {
    await tour.getByText(`Step ${index === 0 ? 1 : index + 5} of 8`, { exact: true }).waitFor();
    equal(new URL(page.url()).hash, `#${tourOrder[index - 1] ?? "dashboard"}`, "The tour waits for the visitor to open the tab");
    const target = page.locator(`#tab-${section}[data-onboarding-target]`);
    await target.waitFor();
    await verifyTipPlacement();
    equal(await page.locator(".onboarding-highlight").evaluate((halo) => getComputedStyle(halo, "::after").animationName),
      "onboarding-target-pulse", "The highlighted tab pulses");
    equal(await nextStep.count(), 0, "Opening the real tab unlocks the next step");
    if (section === "settings") await target.press("Enter");
    else await target.click();
    const panel = page.locator(`#panel-${section}`);
    await panel.waitFor();
    const control = panel.locator(highlightedControl);
    await control.waitFor();
    await verifyTipPlacement();
    await tour.getByRole("button", { name: "Skip step", exact: true }).waitFor();
    if (section === "pomodoro") {
      await page.route("**/api/action", async (route) => {
        await route.fulfill({ json: await snapshot() });
      }, { times: 1 });
      const start = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/action"));
      await control.click();
      equal((await start).postDataJSON().action.type, "start", "The highlighted Pomodoro button invokes the real timer action");
      await ready(page);
    } else {
      await control.click();
    }
    if (section === "planning") {
      const editor = page.getByRole("dialog", { name: "Add exam", exact: true });
      await editor.waitFor();
      await tour.waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "hidden" });
    }
    if (section === "settings") {
      const choices = [
        ["Default planning year", "2025–2026"],
        ["Credit system", "ECTS"],
        ["Grade system", "Out of 15"],
      ] as const;
      for (const [choiceIndex, [label, option]] of choices.entries()) {
        await nextStep.click();
        await tour.getByText(`Step ${choiceIndex + 2} of 8`, { exact: true }).waitFor();
        const setting = panel.getByRole("combobox", { name: label, exact: true });
        await setting.and(highlightedControl).waitFor();
        await verifyTipPlacement();
        await chooseMenuOption(page, setting, option);
      }
      await nextStep.click();
      await tour.getByText("Step 5 of 8", { exact: true }).waitFor();
      equal(new URL(page.url()).hash, "#settings", "Exam periods are explored within Settings");
      const editMonths = panel.getByRole("button", { name: "Edit months for Winter session", exact: true });
      await editMonths.and(highlightedControl).waitFor();
      await verifyTipPlacement();
      await tour.getByRole("button", { name: "Skip step", exact: true }).waitFor();
      await editMonths.click();
      const sessionEditor = page.getByRole("dialog", { name: "Winter session", exact: true });
      await sessionEditor.getByRole("checkbox", { name: "January", exact: true }).waitFor();
      await tour.waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
      await sessionEditor.waitFor({ state: "hidden" });

    }
    await (index === tourOrder.length - 1 ? tour.getByRole("button", { name: "Done", exact: true }) : nextStep).click();
  }
  await tour.waitFor({ state: "hidden" });
  equal(new URL(page.url()).hash, "#activity", "Finishing keeps the last page open");
  const afterOnboarding = await snapshot();
  deepEqual(afterOnboarding.timer, beforeOnboarding.timer, "Visiting Pomodoro leaves the timer intact");
  deepEqual(afterOnboarding.preferences, {
    ...beforeOnboarding.preferences, planningYear: 2025, creditSystem: "ECTS", gradeSystem: "outOf15",
  }, "Planning preferences are saved automatically during onboarding");
  deepEqual(afterOnboarding.sessionMonths, beforeOnboarding.sessionMonths, "Exploring Exam periods leaves saved session months intact");
  await showStudyPage(page, "dashboard");
  const graduationEstimate = page.getByTestId("dashboard-graduation-base");
  const gradeScaleExam = "browser-grade-trend-scale";
  await action({ type: "exam.create", exam: { id: gradeScaleExam, name: "Grade scale exam", academicYear: 2026,
    session: null, examDate: "2027-01-20", credits: 6, completed: true } });
  for (const [gradeSystem, grade, average] of [
    ["outOf15", "12/15", "12/15"], ["letter", "B+", "B+"], ["percentage", "77.5%", "77.5%"],
    ["free", "8,5", "8.5"], ["outOf30", "24/30", "24/30"],
  ]) {
    await action({ type: "preferences", patch: { gradeSystem } });
    await action({ type: "exam.update", id: gradeScaleExam, patch: { grade } });
    await ready(page);
    equal(await graduationEstimate.count(), gradeSystem === "outOf30" ? 1 : 0, `Graduation estimate visibility for ${gradeSystem}`);
    await page.locator(".grade-trend-chart").getByRole("img", {
      name: `20/01/2027 · Grade scale exam ${grade} · Weighted average ${average}`, exact: true,
    }).waitFor();
  }
  await action({ type: "exam.delete", id: gradeScaleExam });
  const savedBeforeTour = beforeOnboarding.preferences;
  await action({ type: "preferences", patch: {
    planningYear: savedBeforeTour.planningYear,
    creditSystem: savedBeforeTour.creditSystem,
    gradeSystem: savedBeforeTour.gradeSystem,
  } });
  await ready(page);
  equal(await page.evaluate((key) => localStorage.getItem(key), ONBOARDING_SEEN_KEY), "started");
  await page.reload();
  await ready(page);
  equal(await onboarding.count(), 0, "The guide stays dismissed after a reload");
  const checklist = page.getByRole("region", { name: "Getting started", exact: true });
  await checklist.getByRole("progressbar", { name: "1 of 2 complete", exact: true }).waitFor();
  await checklist.getByRole("button", { name: "Open Planning", exact: true }).click();
  await page.getByRole("button", { name: "Add exam", exact: true }).waitFor();
  const firstExamId = "browser-getting-started-exam";
  await action({ type: "exam.create", exam: { id: firstExamId, name: "First exam", academicYear: 2026, session: null, examDate: "2027-01-20" } });
  await showStudyPage(page, "dashboard");
  await checklist.getByRole("progressbar", { name: "2 of 2 complete", exact: true }).waitFor();
  await checklist.getByRole("button", { name: "Hide checklist", exact: true }).click();
  await action({ type: "exam.delete", id: firstExamId });
  await page.reload();
  await ready(page);
  equal(await checklist.count(), 0, "The checklist stays hidden after a reload");
  await page.getByRole("heading", { name: "Welcome to Dyntick.", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Dashboard", exact: true, selected: true }).waitFor();
  equal(new URL(page.url()).hash, "#dashboard");
  await page.getByRole("heading", { name: "Academic overview", exact: true }).waitFor();
  equal(await page.getByText("All academic years", { exact: true }).count(), 0);
  equal(await page.getByTestId("dashboard-completed").textContent(), "0");
  equal(await page.getByTestId("dashboard-average").textContent(), "No grades to average yet");
  equal(await page.getByTestId("dashboard-weighted-average").textContent(), "No graded exams with credits yet");
  await graduationEstimate.getByText("Requires a grade out of 30 with credits", { exact: true }).waitFor();
  ok(await page.locator(".dashboard-page").evaluate((dashboard) => {
    const overview = dashboard.querySelector(":scope > .dashboard-overview");
    const trend = dashboard.querySelector(":scope > .grade-trend-card");
    const roadmap = dashboard.querySelector(":scope > .exam-roadmap");
    return overview && trend && roadmap && roadmap.getBoundingClientRect().top > overview.getBoundingClientRect().bottom &&
      trend.getBoundingClientRect().top > roadmap.getBoundingClientRect().bottom &&
      overview.querySelectorAll(".dashboard-metrics > div").length === 4;
  }), "The overview is followed by the exam calendar and then the grade trend");
  const overviewViewport = page.viewportSize()!;
  await page.setViewportSize({ ...overviewViewport, width: 800 });
  try {
    ok(await page.locator(".dashboard-metrics").evaluate((grid) => {
      const cells = [...grid.children];
      const upper = cells[1].getBoundingClientRect();
      const lower = cells[3].getBoundingClientRect();
      const styles = cells.map((cell) => getComputedStyle(cell));
      return lower.top > upper.bottom && Math.abs(lower.left - upper.left) < .5 && Math.abs(lower.height - upper.height) < .5 &&
        styles.every((style) => style.borderBlockStartWidth === "0px") &&
        styles[1].borderInlineStartWidth === "1px" && styles[3].borderInlineStartWidth === "1px";
    }), "The two-column overview has separate, equal-length vertical dividers and no horizontal divider");
  } finally {
    await page.setViewportSize(overviewViewport);
  }
  const emptyTrendChart = page.locator(".grade-trend-chart");
  const trendPlaceholder = emptyTrendChart.getByText("Add a completed exam with a date, credits, and a grade in the selected system.", { exact: true });
  const timelinePlaceholder = page.getByRole("region", { name: "Academic timeline", exact: true })
    .getByText("Exams added in Planning will appear here.", { exact: true });
  for (const placeholder of [trendPlaceholder, timelinePlaceholder]) {
    await placeholder.waitFor();
    ok(await placeholder.evaluate((label) => {
      const text = label.getBoundingClientRect();
      const frame = label.closest(".chart-empty")!.parentElement!;
      const chart = frame.getBoundingClientRect();
      return Math.abs(text.x + text.width / 2 - chart.x - chart.width / 2) < 1 &&
        Math.abs(text.y + text.height / 2 - chart.y - chart.height / 2) < 1 &&
        getComputedStyle(label).backgroundColor !== getComputedStyle(frame).backgroundColor;
    }), "The empty message is centered and has a distinct background");
  }
  equal(await emptyTrendChart.locator(".grade-trend-plot line").count(), 5);
  const emptyAgenda = page.getByRole("region", { name: "Monthly agenda", exact: true });
  await emptyAgenda.getByText("No exams with dates this month.", { exact: true }).waitFor();
  await emptyAgenda.getByText("Select any day to add a note.", { exact: true }).waitFor();
  await action({ type: "preferences", patch: { gradeSystem: "free" } });
  await ready(page);
  await verifySlowExamDrops(page);
  await verifyExamReorder(page);
  await verifyExamDateOrder(page);
  const liveActivity = (await snapshot()).activity;
  await showStudyPage(page, "activity");
  const activityOverview = page.getByRole("region", { name: "Study activity", exact: true }).locator(".activity-overview strong");
  const liveSummary = await activityOverview.textContent();
  const demoPanel = page.getByRole("region", { name: "Lab demo", exact: true });
  const sampleToggle = demoPanel.getByRole("switch", { name: "Enable sample data", exact: true });
  const openDemoPanel = async () => {
    await page.evaluate((hash) => { location.hash = hash; }, ACTIVITY_DEMO_HASH);
    await sampleToggle.waitFor();
  };
  await openDemoPanel();
  const previewOnboarding = demoPanel.getByRole("button", { name: "Preview onboarding", exact: true });
  const beforeOnboardingPreview = await snapshot();
  await previewOnboarding.click();
  await onboarding.getByRole("button", { name: "Focus on studying", exact: true }).click();
  await onboarding.waitFor({ state: "hidden" });
  const tourViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator('#tab-settings[data-onboarding-target]').click();
  await page.locator("#panel-settings input[name='focusMinutes'][data-onboarding-target]").waitFor();
  await verifyTipPlacement();
  equal(await page.locator(".onboarding-highlight").evaluate((halo) => getComputedStyle(halo, "::after").animationName), "none");
  await page.locator("#panel-settings").getByRole("button", { name: "Hold to restart tutorial", exact: true }).waitFor();
  await tour.getByRole("button", { name: "Exit tour", exact: true }).click();
  await demoPanel.waitFor();
  await page.emulateMedia({ reducedMotion: null });
  await page.setViewportSize(tourViewport);
  equal(new URL(page.url()).hash, ACTIVITY_DEMO_HASH, "Exiting the preview returns to Lab demo");
  equal((await snapshot()).revision, beforeOnboardingPreview.revision, "Previewing the guide does not change synced data");
  await previewOnboarding.click();
  await onboarding.getByRole("button", { name: "Focus on studying", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await onboarding.waitFor({ state: "hidden" });
  equal(await page.evaluate((key) => localStorage.getItem(key), ONBOARDING_SEEN_KEY), "seen", "Replaying the guide preserves its first-run state");
  equal(await sampleToggle.isChecked(), false);
  const regenerate = demoPanel.getByRole("button", { name: "Regenerate sample data", exact: true });
  ok(await regenerate.isDisabled(), "Regeneration is available while sample activity is enabled");
  equal(new URL(page.url()).hash, ACTIVITY_DEMO_HASH);
  equal(await page.locator(".page-panel:visible").count(), 0, "The lab shows its settings card without the normal study views");
  await sampleToggle.click();
  await showStudyPage(page, "activity");
  await demoPanel.waitFor({ state: "hidden" });
  await page.getByText("Sample data active", { exact: true }).waitFor();
  ok(await page.getByRole("region", { name: "Focus trends", exact: true }).evaluate((chart) => {
    const [year, month] = (chart as HTMLElement).dataset.month!.split("-").map(Number);
    const days = new Date(year, month, 0).getDate();
    return chart.querySelectorAll(".time-tracking-bar").length === days &&
      chart.querySelectorAll(".focus-hours-slot:has(.focus-hours-bar)").length === days;
  }), "The normal Activity charts show every day of the sample month");
  const sampleMonth = await page.getByRole("region", { name: "Focus trends", exact: true }).getAttribute("data-month");
  ok(sampleMonth);
  const { cycleBreaks, days: demoDays } = sampleActivityHistory(sampleMonth, { preset: "many", count: 40, previousMonths: 0 });
  const firstLongBreak = cycleBreaks.find(({ mode }) => mode === "longBreak");
  ok(firstLongBreak);
  const dayKey = localDayKey(new Date(firstLongBreak.endAt));
  const dayBreaks = cycleBreaks.filter(({ endAt }) => localDayKey(new Date(endAt)) === dayKey);
  const shortBreakCount = dayBreaks.filter(({ mode }) => mode === "shortBreak").length;
  const longBreakCount = dayBreaks.filter(({ mode }) => mode === "longBreak").length;
  await page.locator(`[data-day="${dayKey}"]`).click();
  const sampleHistory = page.getByTestId("activity-day-details");
  await sampleHistory.getByRole("region", { name: "Short breaks", exact: true }).getByText("5 min", { exact: true }).first().waitFor();
  await sampleHistory.getByRole("region", { name: "Long breaks", exact: true }).getByText("15 min", { exact: true }).first().waitFor();
  const sampleTotals = sampleHistory.locator(".day-summary-metrics li");
  const expectedTotals = [new RegExp(`^${demoDays[dayKey].minutes} min$`), new RegExp(`^${demoDays[dayKey].sessions} sessions$`),
    new RegExp(`^${shortBreakCount} short breaks$`), new RegExp(`^${longBreakCount} long breaks?$`)];
  for (const [index, total] of expectedTotals.entries()) await sampleTotals.nth(index).filter({ hasText: total }).waitFor();
  equal(await sampleTotals.count(), 4, "The summary lists minutes, sessions, short breaks, and long breaks in that order");
  ok(await sampleTotals.evaluateAll(rows => rows.every((row, index) => index === 0 ||
    row.getBoundingClientRect().top > rows[index - 1].getBoundingClientRect().top)), "The summary counts are stacked vertically");
  equal(new URL(page.url()).hash, "#activity");
  await openDemoPanel();
  await chooseOption(page, "Data volume", "Custom", demoPanel);
  await demoPanel.getByRole("spinbutton", { name: "Number of sessions", exact: true }).fill("7");
  await showStudyPage(page, "activity");
  equal(await activityOverview.textContent(), "7 sessions completed");
  const sampleTrends = page.getByRole("region", { name: "Focus trends", exact: true });
  const readSampleMinutes = () => sampleTrends.locator("[data-tracking-day]")
    .evaluateAll((days) => days.map((day) => day.getAttribute("data-minutes")));
  const originalMinutes = await readSampleMinutes();
  await openDemoPanel();
  await waitForEntrance(page.locator(".lab-demo-page"));
  await page.mouse.move(0, 0);
  ok(await regenerate.evaluate((button) => {
    const standard = getComputedStyle(document.querySelector(".settings-exam-period-list button")!);
    const style = getComputedStyle(button);
    return ["background-color", "border-color", "box-shadow", "min-height", "transition-duration"].every((property) =>
      style.getPropertyValue(property) === standard.getPropertyValue(property));
  }), "Lab demo uses the shared Settings button theme and motion");
  await regenerate.click();
  await demoPanel.getByRole("status").filter({ hasText: /^Sample data regenerated\.$/ }).waitFor();
  await showStudyPage(page, "activity");
  equal(await activityOverview.textContent(), "7 sessions completed");
  const regeneratedMinutes = await readSampleMinutes();
  notDeepEqual(regeneratedMinutes, originalMinutes, "Regeneration changes the daily sample activity");
  await page.reload();
  await ready(page);
  equal(await activityOverview.textContent(), "7 sessions completed", "The sample settings stay active after reloading the same tab");
  deepEqual(await readSampleMinutes(), regeneratedMinutes, "The regenerated samples survive a reload");
  await openDemoPanel();
  const previousMonths = demoPanel.getByRole("spinbutton", { name: "Previous months", exact: true });
  equal(await previousMonths.inputValue(), "0");
  await previousMonths.fill("1");
  await showStudyPage(page, "activity");
  const [sampleYear, month] = sampleMonth.split("-").map(Number);
  const previousSampleMonth = new Date(sampleYear, month - 2, 1, 12);
  const previousSampleYear = previousSampleMonth.getFullYear();
  if (previousSampleYear !== sampleYear) await showActivityYear(page, previousSampleYear);
  await showTrackingMonth(sampleTrends, previousSampleMonth.getMonth() + 1);
  equal(await sampleTrends.getAttribute("data-month"),
    `${previousSampleYear}-${String(previousSampleMonth.getMonth() + 1).padStart(2, "0")}`);
  await sampleTrends.and(page.locator(":not([data-transitioning])")).waitFor();
  equal(await sampleTrends.locator(".time-tracking-bar").count(), 7, "The selected previous month has its own sample sessions");
  await page.reload();
  await ready(page);
  await openDemoPanel();
  equal(await previousMonths.inputValue(), "1", "The previous month setting survives a reload");
  await sampleToggle.click();
  await showStudyPage(page, "activity");
  equal(await activityOverview.textContent(), liveSummary);
  equal(await page.getByText("Sample data active", { exact: true }).count(), 0);
  deepEqual((await snapshot()).activity, liveActivity, "Viewing and toggling the demo leaves synced activity untouched");

  const { exams: liveExams, preferences: { gradeSystem: liveGradeSystem } } = await snapshot();
  await openDemoPanel();
  const sampleExamsToggle = demoPanel.getByRole("switch", { name: "Enable sample exams", exact: true });
  const regenerateExams = demoPanel.getByRole("button", { name: "Regenerate sample exams", exact: true });
  equal(await sampleExamsToggle.isChecked(), false);
  ok(await regenerateExams.isDisabled());
  await chooseOption(page, "Exam volume", "Few (5 exams)", demoPanel);
  await sampleExamsToggle.click();
  equal(await sampleToggle.isChecked(), false, "The exam and Activity switches are independent");
  await showStudyPage(page, "dashboard");
  await page.getByText("Sample exams active", { exact: true }).waitFor();
  equal(await page.getByTestId("dashboard-completed").textContent(), "4");
  equal(await page.locator(".grade-trend-point:visible").count(), 4);
  const examHistory = page.getByRole("region", { name: "Academic timeline", exact: true });
  const sampleRoadmap = page.getByRole("region", { name: "Exam calendar", exact: true });
  await examHistory.getByText(/^Passed on retake/).first().waitFor();
  const historyScrollsInsideCard = () => examHistory.locator(".exam-history-viewport").evaluate((viewport) => {
    const root = document.documentElement;
    const card = viewport.closest(".exam-history-card")!.getBoundingClientRect();
    const dashboard = viewport.closest("#panel-dashboard")!.getBoundingClientRect();
    return viewport.scrollWidth > viewport.clientWidth &&
      card.left >= dashboard.left - 1 && card.right <= dashboard.right + 1 &&
      root.scrollWidth <= root.clientWidth + 1;
  });
  const historyPoints = examHistory.locator(".exam-history-point");
  const retakeBranches = examHistory.locator(".exam-history-paths > g");
  const historyExamCount = () => historyPoints.evaluateAll((points) => new Set(points.map((point) => point.getAttribute("data-exam-id"))).size);
  const statisticsHistory = historyPoints.filter({ has: page.getByText("Statistics", { exact: true }) });
  ok(await statisticsHistory.evaluateAll((points) => {
    const [fork, passed] = points.map((point) => point.querySelector(".exam-history-marker")!.getBoundingClientRect());
    const canvas = points[0].closest(".exam-history-canvas")!;
    const trunk = canvas.querySelector(".exam-history-main-line")!;
    const branch = [...canvas.querySelectorAll(".exam-history-paths > g[data-merged]")]
      .find((group) => group.getAttribute("data-exam-id") === points[0].getAttribute("data-exam-id"));
    const retake = branch?.querySelector(".exam-history-branch-line");
    const path = branch?.querySelector<SVGPathElement>(".exam-history-merge-line");
    const matrix = path?.getScreenCTM();
    if (!retake || !path || !matrix) return false;
    const mergeStart = path.getPointAtLength(0).matrixTransform(matrix);
    const merge = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
    return fork.left < passed.left && Math.abs(fork.top - passed.top) < 1 &&
      Math.abs(mergeStart.x - (passed.left + passed.width / 2)) < 1 && getComputedStyle(path).stroke !== getComputedStyle(retake).stroke &&
      passed.right < merge.x && Math.abs(merge.y - trunk.getBoundingClientRect().top) < 1 &&
      (path.compareDocumentPosition(trunk) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && !branch?.querySelector("circle");
  }), "The successful retake starts a distinct merge beneath the main line without a merge marker");
  equal(await examHistory.locator(".exam-history-points").count(), 1);
  equal(await retakeBranches.and(examHistory.locator("[data-merged]")).count(), 3, "The small sample shows three resolved retakes");
  ok(await examHistory.evaluate((card) => {
    const failed = card.querySelector('[data-phase="fork"] .exam-history-marker')!;
    const passed = card.querySelector('[data-phase="main"] .exam-history-marker')!;
    const failedStyle = getComputedStyle(failed);
    const passedStyle = getComputedStyle(passed);
    return failed.querySelector('[data-icon="close"]') !== null &&
      ["background-color", "border-top-color", "color"].every((property) =>
        failedStyle.getPropertyValue(property) === passedStyle.getPropertyValue(property)) &&
      [...card.querySelectorAll(".exam-history-marker")].every((marker) => {
        const badge = getComputedStyle(marker);
        const icon = getComputedStyle(marker.querySelector("svg")!);
        return badge.width === "26px" && badge.height === "26px" && icon.width === "18px" && icon.height === "18px";
      });
  }), "Failed and passed markers share their appearance, and all markers use the larger size");
  ok(await examHistory.evaluate((card) => {
    const trunk = card.querySelector<SVGPathElement>(".exam-history-main-line")!;
    const marker = card.querySelector(".exam-history-point .exam-history-marker")!.getBoundingClientRect();
    const matrix = trunk.getScreenCTM();
    return matrix !== null && Math.abs(trunk.getPointAtLength(0).matrixTransform(matrix).x - (marker.left + marker.width / 2)) < 1;
  }), "The timeline begins at the first exam marker");
  equal(await historyExamCount(), 5, "Every sample exam appears in the same graph");
  await historyPoints.getByText("Calculus", { exact: true }).waitFor();
  const economicsHistory = historyPoints.filter({ has: page.getByText("Economics", { exact: true }) });
  await economicsHistory.getByText("Scheduled", { exact: true }).waitFor();
  ok(await economicsHistory.evaluate((point) => {
    const marker = point.querySelector(".exam-history-marker")!;
    const canvas = point.closest(".exam-history-canvas")!;
    const scheduled = getComputedStyle(canvas.querySelector(".exam-history-main-line[data-pending]")!);
    const main = getComputedStyle(canvas.querySelector(".exam-history-main-line:not([data-pending])")!);
    const retake = getComputedStyle(canvas.querySelector(".exam-history-branch-line")!);
    const pendingSwatch = canvas.closest(".exam-history-card")!.querySelector('[data-legend="pending"] .exam-history-legend-line')!;
    return marker.querySelector('[data-icon="slash"]') !== null && getComputedStyle(marker).borderTopStyle === "solid" &&
      scheduled.strokeDasharray !== "none" && main.strokeDasharray === "none" && scheduled.stroke !== main.stroke &&
      getComputedStyle(pendingSwatch).borderBlockStartStyle === "dashed" &&
      parseFloat(main.strokeWidth) > parseFloat(retake.strokeWidth);
  }), "Scheduled exams use a dashed main line, a matching legend key, and a slash inside a solid marker");
  ok(await examHistory.evaluate((card) => {
    const graph = card.querySelector(".exam-history-viewport")!.getBoundingClientRect();
    const legend = card.querySelector(".exam-history-legend")!.getBoundingClientRect();
    const note = card.querySelector("#exam-history-description")!.getBoundingClientRect();
    return graph.bottom <= legend.top && legend.bottom <= note.top;
  }), "The legend and explanatory note appear below the timeline");
  await examHistory.locator(".exam-history-viewport").evaluate((viewport) => { viewport.scrollLeft = 0; });
  await examHistory.screenshot({ path: `${output}/exam-history-desktop.png`, animations: "disabled" });
  const historyViewport = page.viewportSize()!;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    ok(await historyScrollsInsideCard(), "A wide exam timeline scrolls inside the card on a narrow phone");
    equal(await examHistory.locator(".exam-history-viewport").evaluate((element) => getComputedStyle(element).scrollbarWidth), "none");
    const laterArrow = examHistory.getByRole("button", { name: "Later exams", exact: true });
    await laterArrow.waitFor();
    const dimensions = (button: Locator) => button.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { width, height };
    });
    deepEqual(await dimensions(laterArrow), await dimensions(sampleRoadmap.getByRole("button", { name: "Next month", exact: true })),
      "Timeline and calendar arrows have the same size");
    const destination = await examHistory.locator(".exam-history-viewport").evaluate((viewport) =>
      Math.min(viewport.scrollWidth - viewport.clientWidth, viewport.scrollLeft + 3 * viewport.clientWidth * .8));
    await laterArrow.click({ clickCount: 3 });
    await page.waitForFunction((left) => {
      const viewport = document.querySelector(".exam-history-viewport");
      return viewport !== null && Math.abs(viewport.scrollLeft - left) <= 1;
    }, destination);
    await examHistory.screenshot({ path: `${output}/exam-history-mobile.png`, animations: "disabled" });
  } finally {
    await page.setViewportSize(historyViewport);
  }
  await sampleRoadmap.getByText("Multiple exams on this date", { exact: true }).waitFor();
  await sampleRoadmap.getByRole("button", { name: /^Economics/ }).click();
  const sampleEditor = page.getByRole("dialog", { name: "Edit exam", exact: true });
  await waitForEntrance(sampleEditor);
  await sampleEditor.getByRole("textbox", { name: "Exam name", exact: true }).fill("Lab economics");
  await sampleEditor.getByRole("button", { name: "Save exam", exact: true }).click();
  await sampleEditor.waitFor({ state: "hidden" });
  await showStudyPage(page, "planning");
  const labEconomics = page.locator("#panel-planning .exam-tile-title").filter({ hasText: /^Lab economics$/ });
  await labEconomics.waitFor();
  const examActions = page.locator("#exam-card-lab-sample-exam-3 .exam-tile-actions");
  equal(await examActions.locator(".exam-tile-edit").getAttribute("width"), "22");
  equal(await examActions.locator(".exam-tile-grip").getAttribute("width"), "22");
  await page.reload();
  await ready(page);
  await labEconomics.waitFor();
  await showStudyPage(page, "settings");
  const labSettings = page.locator("#panel-settings");
  await chooseOption(page, "Grade system", "Out of 15", labSettings);
  await labSettings.getByText("Preferences saved.", { exact: true }).waitFor();
  await ready(page);
  equal((await snapshot()).preferences.gradeSystem, "outOf15");
  await showStudyPage(page, "planning");
  await labEconomics.waitFor();
  const pointEmblem = page.locator("#exam-card-lab-sample-exam-1 .exam-tile-grade");
  const pointBadge = await pointEmblem.locator(".button-label").textContent();
  match(pointBadge ?? "", /^\d{1,2}$/);
  equal(await pointEmblem.getAttribute("title"), `Grade ${pointBadge}/15`, "The badge is compact and its tooltip shows the full grade");
  await showStudyPage(page, "dashboard");
  equal(await page.locator(".grade-trend-chart").getByRole("img", { name: /Weighted average \d+(?:\.\d+)?\/15$/ }).count(),
    4, "Saved grade-system changes refresh sample grades and their trend");
  await openDemoPanel();
  await chooseOption(page, "Exam volume", "Custom", demoPanel);
  const customExams = demoPanel.getByRole("spinbutton", { name: "Number of exams", exact: true });
  await customExams.fill("7");
  await showStudyPage(page, "planning");
  equal(await page.locator("#panel-planning .exam-tile").count(), 7);
  equal(await labEconomics.count(), 0, "Changing the quantity regenerates the sample exams");
  const calculus = page.locator("#panel-planning .exam-tile").filter({ has: page.getByText("Calculus", { exact: true }) });
  const readExamValues = () => calculus.evaluate((tile) => [tile.querySelector("time")?.dateTime,
    tile.querySelector(".exam-tile-credits")?.textContent, tile.querySelector(".exam-tile-grade")?.textContent]);
  const originalValues = await readExamValues();
  await openDemoPanel();
  await waitForEntrance(page.locator(".lab-demo-page"));
  await verifyButtonIconHover(regenerateExams, "reset");
  await regenerateExams.click();
  await demoPanel.getByRole("status").filter({ hasText: /^Sample exams regenerated\.$/ }).waitFor();
  equal(await customExams.inputValue(), "7");
  equal(await sampleToggle.isChecked(), false, "Regenerating exams leaves the study sample setting alone");
  await showStudyPage(page, "planning");
  equal(await page.locator("#panel-planning .exam-tile").count(), 7);
  const regeneratedValues = await readExamValues();
  ok(regeneratedValues.every((value, index) => value && value !== originalValues[index]), "Regeneration changes the exam's date, credits, and grade");
  await page.reload();
  await ready(page);
  deepEqual(await readExamValues(), regeneratedValues, "Regenerated exams survive a tab reload");
  match(await pointEmblem.getAttribute("title") ?? "", /\/15$/, "Regenerated exams keep the configured grade system");
  await openDemoPanel();
  await chooseOption(page, "Exam volume", "Many (24 exams)", demoPanel);
  await showStudyPage(page, "planning");
  equal(await page.locator("#panel-planning .exam-tile").count(), 24);
  ok(await page.locator("#panel-planning .exam-extra-zones .exam-tiles").evaluateAll((lists) => {
    const completed = lists.find((list) => list.closest('[data-exam-zone="completed"]'));
    const cards = [...(completed?.children ?? [])].slice(0, 5).map((card) => card.getBoundingClientRect());
    return lists.length === 3 && lists.every((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length === 4) &&
      cards.length === 5 && cards.slice(0, 4).every((card) => Math.abs(card.top - cards[0].top) < 1) &&
      cards.every((card) => Math.abs(card.height - cards[0].height) < 1) &&
      cards[4].top > cards[0].top;
  }), "The wide Planning lists fit four evenly sized cards per row on desktop");

  await showStudyPage(page, "dashboard");
  equal(await historyExamCount(), 24, "The horizontal history includes all scheduled, completed and undated exams");
  equal(await retakeBranches.locator(".exam-history-next-line").count(), 1, "The larger sample also shows an open retake");
  ok(await historyScrollsInsideCard(), "A long exam timeline stays inside the Dashboard at desktop width");
  const writingHistory = historyPoints.filter({ has: page.getByText("Academic Writing", { exact: true }) });
  const writingBranch = examHistory.locator('.exam-history-paths [data-exam-id="lab-sample-exam-9"]');
  await writingHistory.getByText("Unscheduled", { exact: true }).waitFor();
  equal(await writingHistory.locator('.exam-history-marker svg[data-icon="slash"]').count(), 1, "Undated exams share the pending marker");
  equal(await writingHistory.locator("time").count(), 0);
  await showStudyPage(page, "planning");
  await action({ type: "preferences", patch: { gradeSystem: "outOf30" } });
  await ready(page);
  const writing = page.locator("#panel-planning .exam-tile").filter({ has: page.getByText("Academic Writing", { exact: true }) });
  for (const grade of [17, 18]) {
    await writing.click();
    await waitForEntrance(sampleEditor);
    await sampleEditor.getByRole("switch", { name: "Exam taken", exact: true }).click();
    const slider = sampleEditor.getByRole("slider", { name: "Grade", exact: true });
    await slider.scrollIntoViewIfNeeded();
    const track = await sampleEditor.locator(".exam-grade-range-visual").boundingBox();
    ok(track);
    await page.mouse.click(track.x + track.width * grade / 30, track.y + track.height / 2);
    equal(await slider.getAttribute("aria-valuetext"), `${grade}/30`);
    await sampleEditor.getByRole("button", { name: "Save exam", exact: true }).click();
    await sampleEditor.waitFor({ state: "hidden" });
    const zone = page.getByRole("region", { name: grade === 17 ? "To retake" : "Completed", exact: true });
    await zone.getByText("Academic Writing", { exact: true }).waitFor();
    if (grade === 17) {
      const toggle = zone.getByRole("button", { name: "To retake", exact: true });
      await writing.getByText("17/30", { exact: true }).waitFor();
      await writing.getByText("Schedule a retake", { exact: true }).waitFor();
      await zone.screenshot({ path: `${output}/planning-to-retake.png`, animations: "disabled" });
      await toggle.click();
      equal(await toggle.getAttribute("aria-expanded"), "false");
      await writing.waitFor({ state: "hidden" });
      await toggle.press("Enter");
      equal(await toggle.getAttribute("aria-expanded"), "true");
      await writing.waitFor();
      const { serverNow, preferences: { dateFormat } } = await snapshot();
      const nextDate = localDayKey(new Date(serverNow));
      await writing.getByText("Schedule a retake", { exact: true }).click();
      await waitForEntrance(sampleEditor);
      const nextSitting = sampleEditor.getByRole("textbox", { name: "Next sitting", exact: true });
      ok(await nextSitting.evaluate((input) => input === document.activeElement));
      await nextSitting.fill(formatExamDate(nextDate, dateFormat));
      await sampleEditor.getByRole("button", { name: "Save exam", exact: true }).click();
      await sampleEditor.waitFor({ state: "hidden" });
      await zone.locator(`[datetime="${nextDate}"]`).waitFor();
      await showStudyPage(page, "dashboard");
      await sampleRoadmap.getByRole("button", { name: "Today", exact: true }).click();
      await sampleRoadmap.locator(".exam-roadmap-dates").getByRole("button", { name: /Academic Writing/ }).waitFor();
      await writingHistory.getByText("Next sitting", { exact: true }).waitFor();
      equal(await writingHistory.and(page.locator("[data-phase='fork']")).count(), 1);
      equal(await writingHistory.and(page.locator("[data-phase='pending'][data-retry='true']")).count(), 1);
      equal(await writingBranch.getAttribute("data-merged"), null);
      equal(await writingBranch.locator(".exam-history-next-line").count(), 1);
      await examHistory.screenshot({ path: `${output}/exam-history-open-retake.png`, animations: "disabled" });
      await showStudyPage(page, "planning");
      await zone.getByText("Academic Writing", { exact: true }).waitFor();
    }
  }
  const linearAlgebra = page.locator("#panel-planning .exam-tile").filter({ has: page.getByText("Linear Algebra", { exact: true }) });
  await linearAlgebra.click();
  await waitForEntrance(sampleEditor);
  await sampleEditor.getByRole("switch", { name: "Exam taken", exact: true }).click();
  const saveSampleResult = sampleEditor.getByRole("button", { name: "Save exam", exact: true });
  ok(await saveSampleResult.isDisabled(), "A graded result requires a score");
  const resultNote = sampleEditor.locator(".study-card-note.exam-result-note");
  equal(await resultNote.locator('svg[data-icon="info"]').count(), 1);
  ok((await resultNote.textContent())?.includes("below 18/30"), "The grade threshold appears in the info note");
  const ungradedResult = sampleEditor.getByRole("switch", { name: "Passed without a grade", exact: true });
  ok((await ungradedResult.getAttribute("aria-describedby"))?.split(" ").includes("exam-ungraded-pass-hint"));
  await ungradedResult.click();
  ok((await resultNote.textContent())?.includes("counts as completed and is excluded from grade averages"),
    "The info note continues to explain an ungraded pass");
  equal(await sampleEditor.getByRole("slider", { name: "Grade", exact: true }).count(), 0, "A pass without a grade has no grade controls");
  await saveSampleResult.click();
  await sampleEditor.waitFor({ state: "hidden" });
  await page.getByRole("region", { name: "Completed", exact: true }).getByText("Linear Algebra", { exact: true }).waitFor();
  await showStudyPage(page, "dashboard");
  equal(await historyExamCount(), 24, "Recording an attempt preserves every exam");
  equal(await writingHistory.count(), 2);
  equal(await writingHistory.and(page.locator("[data-phase='fork']")).count(), 1);
  equal(await writingHistory.and(page.locator("[data-phase='retake-passed'][data-retry='true']")).count(), 1);
  equal(await writingBranch.getAttribute("data-merged"), "true");
  await writingHistory.getByText("Passed on retake · 18/30", { exact: true }).waitFor();

  await openDemoPanel();
  await sampleExamsToggle.click();
  await action({ type: "preferences", patch: { gradeSystem: liveGradeSystem } });
  await ready(page);
  await showStudyPage(page, "dashboard");
  equal(await page.getByTestId("dashboard-completed").textContent(), String(liveExams.filter((exam) => exam.completed).length));
  equal(await page.getByText("Sample exams active", { exact: true }).count(), 0);
  deepEqual((await snapshot()).exams, liveExams, "Editing and disabling sample exams leaves synced exams untouched");
  await showStudyPage(page, "pomodoro");
  await page.getByRole("button", { name: "Start long break", exact: true }).waitFor();
  equal(await page.getByTestId("countdown").textContent(), "00:00");
  const imported = await snapshot();
  equal(imported.initialized, true);
  equal(imported.preferences.theme, "light", "The saved light theme survives migration");
  equal(Object.keys(imported.activity.entries).length, 2);
  equal(imported.activity.entries["browser-expired-focus"].minutes, 1);
  equal(imported.timer.completedFocuses, 4);
  const backup = await page.evaluate(() => ({ preferences: localStorage.getItem("dyntick.preferences.v1"), activity: localStorage.getItem("dyntick.activity.v1"), timer: sessionStorage.getItem("dyntick.timer.v1") }));
  await page.reload();
  await ready(page);
  equal(Object.keys((await snapshot()).activity.entries).length, 2, "Reload must not duplicate migrated sessions");
  equal((await snapshot()).timer.completionId, imported.timer.completionId);
  equal(await page.evaluate(instanceId => localStorage.getItem(`dyntick.migrated.v2.${instanceId}`), imported.instanceId), "done");

  await action({ type: "reset" });
  await action({ type: "preferences", patch: { longBreakInterval: 4, theme: "light", language: "en" } });
  await page.getByRole("button", { name: "Start focusing", exact: true }).waitFor();
  await ready(page);
  await page.evaluate(() => document.fonts.ready);
  equal(await page.getByTestId("countdown").textContent(), "25:00");
  const footerLinks = page.locator(".site-footer-actions").getByRole("link");
  deepEqual(await footerLinks.evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
    ["https://ko-fi.com/ilcandedev", "https://github.com/IlCandeDEV/dyntick"], "Ko-fi appears immediately before GitHub in the footer");
  await page.getByRole("link", { name: "Support the project", exact: true }).waitFor();
  const releaseButton = page.getByRole("button", { name: "Latest release v2.8.0", exact: true });
  const releaseDialog = page.getByRole("dialog", { name: "Release notes v2.8.0", exact: true });
  const releasePopup = page.locator("dialog#release-notes");
  equal(await releaseButton.evaluate((button) => getComputedStyle(button).textDecorationLine), "none");
  const releasePageUrl = page.url();
  ok(await releaseButton.evaluate((button) => {
    (button as HTMLButtonElement).click();
    const popup = document.querySelector("dialog#release-notes");
    return popup?.hasAttribute("open") && popup.getAnimations().some((animation) =>
      animation instanceof CSSAnimation && animation.animationName === "dialog-opening-bounce");
  }), "The release notes use the shared slide-up entrance");
  await releaseDialog.waitFor();
  await releaseDialog.getByText("Welcome to Dyntick v. 2.8.0", { exact: false }).waitFor();
  equal(await releaseDialog.getByRole("listitem").textContent(), "A sample release note.");
  equal(desktop.pages().length, 1, "The release notes open in Dyntick");
  equal(page.url(), releasePageUrl);
  await waitForEntrance(releasePopup);
  await releasePopup.evaluate((popup) => {
    popup.addEventListener("pointerup", () => {
      const { offsetWidth, offsetHeight } = popup as HTMLElement;
      const [originX, originY] = getComputedStyle(popup).transformOrigin.split(" ").map(parseFloat);
      const centered = Math.abs(originX - offsetWidth / 2) < 1 && Math.abs(originY - offsetHeight / 2) < 1;
      const shakesBothWays = popup.getAnimations().some(({ effect }) => {
        if (!(effect instanceof KeyframeEffect)) return false;
        const angles = effect.getKeyframes().map((frame) =>
          Number.parseFloat(String(frame.transform).match(/^rotate\(([^)]+)\)$/)?.[1] ?? ""));
        return angles.every(Number.isFinite) && angles.includes(3) && angles.includes(-3);
      });
      popup.setAttribute("data-tested-backdrop-shake", String(centered && shakesBothWays));
    }, { once: true });
  });
  await page.mouse.click(4, 4);
  equal(await releasePopup.getAttribute("data-tested-backdrop-shake"), "true", "The modal rocks around its center on a backdrop click");
  await releasePopup.evaluate((popup) => popup.removeAttribute("data-tested-backdrop-shake"));
  await waitForEntrance(releasePopup);
  ok(await releasePopup.evaluate((popup) => {
    const opening = getComputedStyle(popup);
    const { transitionDuration, transitionTimingFunction } = opening;
    popup.querySelector("button")!.click();
    const closing = getComputedStyle(popup);
    return popup.hasAttribute("open") && popup.hasAttribute("data-closing") &&
      closing.transitionDuration === transitionDuration && closing.transitionTimingFunction === transitionTimingFunction &&
      popup.getAnimations().some((animation) => animation instanceof CSSTransition && animation.transitionProperty === "translate");
  }), "The popup stays open while sliding down with the same timing and easing as its entrance");
  await releasePopup.waitFor({ state: "hidden" });
  ok(await releaseButton.evaluate((button) => button === document.activeElement));
  ok(await releaseButton.evaluate((button) => {
    (button as HTMLButtonElement).click();
    const popup = document.querySelector("dialog#release-notes");
    const bounce = popup?.getAnimations().find((motion) =>
      motion instanceof CSSAnimation && motion.animationName === "dialog-opening-bounce");
    const duration = bounce?.effect?.getTiming().duration;
    if (!popup || !bounce || typeof duration !== "number") return false;
    bounce.pause();
    bounce.currentTime = duration * .78;
    const offset = parseFloat(getComputedStyle(popup).translate.split(" ")[1]);
    popup.querySelector("button")!.click();
    const settle = popup.getAnimations().find((motion) =>
      motion instanceof CSSTransition && motion.transitionProperty === "translate");
    const start = settle?.effect instanceof KeyframeEffect ? settle.effect.getKeyframes()[0]?.translate : undefined;
    return offset < -14 && Math.abs(offset - parseFloat(String(start).split(" ")[1])) < .05;
  }), "Closing during the opening bounce continues smoothly from its current position");
  await releasePopup.waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await releaseButton.press("Enter");
  await releaseDialog.waitFor();
  deepEqual(await releaseDialog.evaluate((popup) => {
    const { transitionDuration, animationName } = getComputedStyle(popup);
    return [transitionDuration, animationName];
  }), ["0s", "none"]);
  await page.keyboard.press("Escape");
  await releasePopup.waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: null });
  await verifyFooterVersion(page);
  const installedReleaseRoute = "**/api/installed-release";
  let installedReleaseRequests = 0;
  await desktop.route(installedReleaseRoute, (route) => {
    installedReleaseRequests++;
    return route.fulfill({ json: { version: installedBuild, tag: installedBuild, notes: "- Changes in the installed update." } });
  });
  try {
    await page.evaluate((key) => localStorage.setItem(key, "0.0.0"), RELEASE_NOTES_VERSION_KEY);
    await page.reload();
    await ready(page);
    const installedNotes = page.getByRole("dialog", { name: `Release notes v${installedBuild}`, exact: true });
    await installedNotes.getByRole("listitem").filter({ hasText: "Changes in the installed update." }).waitFor();
    await installedNotes.getByRole("button", { name: "Close", exact: true }).click();
    await installedNotes.waitFor({ state: "hidden" });
    await page.reload();
    await ready(page);
    await releaseButton.waitFor();
    equal(await releasePopup.getAttribute("open"), null);
    equal(installedReleaseRequests, 1, "Reloading the same build does not request or reopen its update notes");
  } finally {
    await desktop.unroute(installedReleaseRoute);
  }
  await verifyAvailableUpdateNotice();
  await verifySingleBundleTabs();
  await verifyResponsiveCycle();
  await action({ type: "preferences", patch: { longBreakInterval: 4, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, theme: "light" } });
  // Keep the mock for the footer assertion, then use live release data for the previews.
  await desktop.unroute(latestReleaseRoute);
  await page.bringToFront();
  const latestReleaseUrl = new URL("/api/latest-release", base).href;
  const [latestReleaseResponse] = await Promise.all([
    page.waitForResponse((response) => response.url() === latestReleaseUrl),
    page.reload(),
  ]);
  ok(latestReleaseResponse.ok(), "The live release lookup responds before taking screenshots");
  const { version: latestRelease } = await latestReleaseResponse.json() as { version: string | null };
  await ready(page);
  await page.locator(".site-footer-latest").filter({ hasText: latestRelease ? `v${latestRelease}` : "—" }).waitFor();
  if (latestRelease && new Intl.Collator("en", { numeric: true }).compare(latestRelease, installedBuild) > 0) {
    await page.getByRole("dialog", { name: "Update available!", exact: true }).getByRole("button", { name: "OK", exact: true }).click();
    await page.locator("dialog#update-available").waitFor({ state: "hidden" });
  }
  await showStudyPage(page, "pomodoro");
  const defaultFavicon = await page.request.get(new URL("/favicon.svg", base).href);
  ok(defaultFavicon.ok(), "The default favicon is served before the app loads");
  const defaultFaviconSvg = await defaultFavicon.text();
  const brandAppearance = () => page.locator(".brand-symbol").evaluate((mark, defaultSvg) => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
    const parser = new DOMParser();
    const themedSvg = decodeURIComponent(favicon.href.slice(favicon.href.indexOf(",") + 1));
    const faviconMark = parser.parseFromString(themedSvg, "image/svg+xml").documentElement;
    const defaultMark = parser.parseFromString(defaultSvg, "image/svg+xml").documentElement;
    const outline = mark.querySelector("path")?.getAttribute("d");
    const sameShape = Boolean(outline) && [faviconMark, defaultMark].every((icon) =>
      icon.querySelector("path")?.getAttribute("d") === outline &&
      ["viewBox", "fill", "stroke-width", "stroke-linecap", "stroke-linejoin"].every((attribute) =>
        mark.getAttribute(attribute) === icon.getAttribute(attribute)));
    return [getComputedStyle(mark).color, faviconMark.getAttribute("stroke"), sameShape];
  }, defaultFaviconSvg);
  equal(await checkPomodoro(page, "light", "Before switching to dark"), "25:00");
  await page.screenshot({ path: `${output}/desktop-light.png`, fullPage: true, animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark theme", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await ready(page);
  deepEqual(await brandAppearance(), ["rgb(170, 199, 226)", "#aac7e2", true], "The header and favicon share the dark brand mark");
  equal(await checkPomodoro(page, "dark", "After switching to dark"), "25:00");
  await page.screenshot({ path: `${output}/desktop-dark.png`, fullPage: true, animations: "disabled" });
  equal(await page.locator(".brand-mark").evaluate(element => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
  await page.locator(".brand").screenshot({ path: `${output}/brand-dark.png`, animations: "disabled" });

  // Populate the isolated CI database for the public Dashboard preview.
  const previewGradeSystem = (await snapshot()).preferences.gradeSystem;
  await showStudyPage(page, "dashboard");
  const calendarToday = await page.locator(".exam-roadmap-grid td[data-today] time").getAttribute("datetime");
  ok(calendarToday);
  const previewDateAt = (offset: number) => {
    const date = new Date(`${calendarToday}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const previewAcademicYear = Number(calendarToday.slice(0, 4));
  const previewExams = [
    { id: "preview-history", name: "History", examDate: previewDateAt(-27), credits: 6, completed: true, grade: "25/30" },
    { id: "preview-statistics", name: "Statistics", examDate: null, credits: 9 },
    { id: "preview-biology", name: "Biology", examDate: previewDateAt(-11), credits: 6, completed: true, grade: "28/30" },
    { id: "preview-design", name: "Design", examDate: calendarToday, credits: 6, completed: true, grade: "27/30" },
    { id: "preview-economics", name: "Economics", examDate: previewDateAt(5), credits: 9 },
  ];
  await action({ type: "preferences", patch: { gradeSystem: "outOf30" } });
  for (const exam of previewExams) {
    await action({ type: "exam.create", exam: { academicYear: previewAcademicYear, session: null, ...exam } });
  }
  for (const [offset, grade] of [[-19, "16/30"], [-3, "24/30"]] as const) {
    await action({ type: "exam.update", id: "preview-statistics", patch: {},
      result: { id: `preview-statistics-${grade.slice(0, 2)}`, date: previewDateAt(offset), grade } });
  }
  await ready(page);
  await page.getByTestId("dashboard-graduation-base").waitFor();
  await page.locator(".exam-roadmap-dates > li").first().waitFor();
  await page.locator(".grade-trend-point").nth(1).waitFor();
  await page.locator('.exam-history-paths [data-exam-id="preview-statistics"][data-merged]').waitFor({ state: "attached" });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}/dashboard-desktop-dark.png`, fullPage: true, animations: "disabled" });
  for (const { id } of previewExams) await action({ type: "exam.delete", id });
  await action({ type: "preferences", patch: { gradeSystem: previewGradeSystem } });
  await ready(page);
  await showStudyPage(page, "pomodoro");

  await page.getByRole("button", { name: "Switch to light theme", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await ready(page);
  deepEqual(await brandAppearance(), ["rgb(60, 95, 125)", "#3c5f7d", true], "The header and favicon share the light brand mark");
  equal(await checkPomodoro(page, "light", "After switching back to light"), "25:00");
  await page.locator(".brand").screenshot({ path: `${output}/brand-light.png`, animations: "disabled" });

  const startClock = page.getByRole("button", { name: "Start focusing", exact: true });
  const pauseClock = page.getByRole("button", { name: "Pause timer", exact: true });
  await action({ type: "preferences", patch: { focusMinutes: 1 } });
  await ready(page);
  equal(await page.getByTestId("countdown").textContent(), "01:00");
  const timerFace = page.locator(".timer-face");
  equal(await timerFace.locator(".timer-content").textContent(), "01:00");
  ok(await timerFace.evaluate((face) => {
    const dial = face.getBoundingClientRect();
    const digits = face.querySelector(".timer-digits")!.getBoundingClientRect();
    return Math.abs(digits.x + digits.width / 2 - dial.x - dial.width / 2) <= 1 &&
      Math.abs(digits.y + digits.height / 2 - dial.y - dial.height / 2) <= 1;
  }), "The countdown is centered on both axes of the dial");
  await startClock.click();
  await pauseClock.waitFor();
  const motion = await page.locator(".timer-dial").evaluate(async (dial) => {
    const marker = dial.querySelector<SVGGElement>(".dial-marker")!;
    const ring = dial.querySelector<SVGCircleElement>(".dial-progress")!;
    const readAngle = () => marker.transform.baseVal.getItem(0).angle;
    const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
    const start = await nextFrame();
    const initial = readAngle();
    let previous = initial;
    let furthestFromRing = 0;
    let fastestDeviation = 0;
    let backward = 0;
    let timestamp = start;
    while (timestamp - start < 1300) {
      timestamp = await nextFrame();
      const angle = readAngle();
      const ringAngle = 360 * (1 - Number(ring.getAttribute("stroke-dashoffset")) / Number(ring.getAttribute("stroke-dasharray")));
      furthestFromRing = Math.max(furthestFromRing, Math.abs(angle - ringAngle));
      fastestDeviation = Math.max(fastestDeviation, Math.abs(angle - initial + (timestamp - start) * .006));
      backward = Math.max(backward, angle - previous);
      previous = angle;
    }
    return { moved: initial - previous, furthestFromRing, fastestDeviation, backward };
  });
  ok(motion.moved > 7 && motion.fastestDeviation < 1.2 && motion.backward < .01, "The one-minute marker moves continuously through a server refresh");
  ok(motion.furthestFromRing < .01, "The marker stays at the same angle as the ring endpoint");
  await pauseClock.click();
  await page.getByRole("button", { name: "Resume", exact: true }).waitFor();
  await ready(page);
  const timerStatus = page.locator('.timer-panel > p[role="status"]');
  equal(await timerStatus.textContent(), "Timer paused");
  ok(await timerStatus.evaluate((status) => status.classList.contains("sr-only")), "Timer state is announced without a visible tag");
  const pausedMarker = await page.locator(".dial-marker").getAttribute("transform");
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  equal(await page.locator(".dial-marker").getAttribute("transform"), pausedMarker, "Pausing freezes the running marker");
  const resetTimer = page.getByRole("button", { name: "Hold to reset timer", exact: true });
  await page.mouse.move(0, 0);
  await resetTimer.click();
  equal((await snapshot()).timer.status, "paused", "A short click does not reset a paused timer");
  await resetTimer.hover();
  await page.mouse.down();
  await startClock.waitFor();
  await ready(page);
  await verifyHoldFeedbackCleared(resetTimer);
  await page.mouse.up();
  equal((await snapshot()).timer.status, "idle");
  await action({ type: "preferences", patch: { focusMinutes: 25 } });
  await ready(page);
  await startClock.click();
  await pauseClock.waitFor();
  await ready(page);
  equal(await page.locator('.timer-face[data-running="true"] .timer-colon').evaluate(element => getComputedStyle(element).animationName), "none", "The running clock uses a fixed separator");
  await pauseClock.focus();
  await page.keyboard.press("r");
  await startClock.waitFor();
  await ready(page);
  equal((await snapshot()).timer.status, "idle", "R resets the running Clock while its button has focus");
  equal(await page.getByTestId("countdown").textContent(), "25:00");
  await startClock.click();
  await pauseClock.waitFor();
  await ready(page);
  const initialDeadline = (await snapshot()).timer.endAt;
  ok(initialDeadline);
  const pomodoroTabLabel = page.getByRole("tab", { name: "Pomodoro", exact: true }).locator(".button-label");
  equal(await pomodoroTabLabel.textContent(), "Pomodoro", "The active timer tab keeps its name");
  await showStudyPage(page, "settings");
  const navTime = await pomodoroTabLabel.textContent();
  match(navTime ?? "", /^\d{2,3}:\d{2}$/);
  await page.waitForFunction((previous) => {
    const label = document.querySelector("#tab-pomodoro .nav-countdown")?.textContent;
    return label && label !== previous;
  }, navTime);
  equal(await page.locator(".topbar .language-picker").count(), 0, "The language picker is no longer in the header");
  await page.getByRole("region", { name: "General", exact: true }).getByRole("combobox", { name: "Language", exact: true }).waitFor();
  const settingsTab = page.getByRole("tab", { name: "Settings", exact: true });
  equal(await settingsTab.getAttribute("aria-selected"), "true");
  const mainTabs = page.getByRole("tablist").getByRole("tab");
  equal(await mainTabs.count(), 5);
  equal(await mainTabs.last().getAttribute("id"), "tab-settings", "Settings is the last navigation tab");
  equal(await page.locator(".topbar-actions").getByRole("button", { name: "Settings", exact: true }).count(), 0);
  const shortcuts = page.getByTestId("keyboard-tips");
  for (const [label, keys] of [["Scroll down", ["↓", "J"]], ["Scroll up", ["↑", "K"]]] as const) {
    deepEqual(await shortcuts.locator("dl > div").filter({ hasText: label }).locator("kbd").allTextContents(), keys);
  }
  equal(await shortcuts.getByText("space", { exact: true }).evaluate((key) => getComputedStyle(key).textTransform), "uppercase");
  await page.locator("#main-content").evaluate((main) => main.focus({ preventScroll: true }));
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.keyboard.press("j");
  await page.waitForFunction(() => window.scrollY >= 100);
  await page.keyboard.down("k");
  await page.waitForFunction(() => window.scrollY === 0);
  await page.keyboard.up("k");
  await page.keyboard.down("ArrowDown");
  await page.waitForFunction(() => window.scrollY >= 180);
  await page.keyboard.up("ArrowDown");
  const releasePosition = await page.evaluate(() => window.scrollY);
  await page.waitForFunction(position => window.scrollY > position + 12, releasePosition);
  ok(await page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 400));
    const settled = window.scrollY;
    await new Promise(resolve => setTimeout(resolve, 100));
    return window.scrollY === settled;
  }), "Releasing the down arrow eases the scroll to a stop");
  await page.keyboard.down("k");
  await page.waitForFunction(() => window.scrollY === 0);
  await page.keyboard.up("k");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("j");
  equal(await page.evaluate(() => window.scrollY), 140, "Reduced motion jumps by one step immediately");
  await page.keyboard.press("ArrowUp");
  equal(await page.evaluate(() => window.scrollY), 0);
  await page.emulateMedia({ reducedMotion: null });
  await waitForEntrance(page.locator("#panel-settings"));
  await shortcuts.getByText("Start / pause the timer", { exact: true }).waitFor();
  await shortcuts.getByText("Reset the timer", { exact: true }).waitFor();
  await shortcuts.locator('.study-card-note svg[data-icon="info"]').waitFor();
  ok(await page.getByTestId("settings-page").evaluate((settings) => {
    const card = settings.querySelector(".settings-surface");
    const form = card?.querySelector("form");
    return card?.nextElementSibling === settings.querySelector(".keyboard-tips") &&
      form?.lastElementChild?.classList.contains("settings-footer") === true;
  }), "Settings end with the preference actions and the shortcuts sit outside the settings card");
  const settingsLayout = await page.locator(".settings-surface").evaluate((card) => {
    const settings = card.getBoundingClientRect();
    const topbar = document.querySelector(".topbar")!.getBoundingClientRect();
    return { width: settings.width, leftOffset: settings.left - topbar.left };
  });
  ok(settingsLayout.width === 1136 && Math.abs(settingsLayout.leftOffset) < 1,
    `Settings use the shared 1136px desktop width: ${JSON.stringify(settingsLayout)}`);
  deepEqual(await page.locator(".settings-category > h3").allTextContents(), ["General", "Pomodoro", "Activity", "Planning"]);
  await page.locator('.duration-note svg[data-icon="info"]').waitFor();
  await page.getByRole("region", { name: "General", exact: true }).getByRole("combobox", { name: "Appearance" }).waitFor();
  await page.getByRole("region", { name: "Pomodoro", exact: true }).locator('input[name="focusMinutes"]').waitFor();
  const pomodoroSettings = page.getByRole("region", { name: "Pomodoro", exact: true });
  const cycleInterval = pomodoroSettings.locator('input[name="longBreakInterval"]');
  const savedCycleInterval = (await snapshot()).preferences.longBreakInterval;
  await cycleInterval.fill(String(MAX_CYCLE_SESSIONS + 2));
  await cycleInterval.press("Enter");
  const intervalError = pomodoroSettings.getByRole("alert").filter({ hasText: `Enter a whole number from 1 to ${MAX_CYCLE_SESSIONS}.` });
  await intervalError.waitFor();
  ok(await cycleInterval.evaluate((input) => input === document.activeElement), "An invalid interval receives focus");
  equal(await cycleInterval.getAttribute("aria-invalid"), "true");
  equal(await cycleInterval.getAttribute("aria-describedby"), await intervalError.getAttribute("id"));
  equal((await snapshot()).preferences.longBreakInterval, savedCycleInterval, "Invalid settings are never saved");
  await cycleInterval.fill(String(savedCycleInterval));
  await intervalError.waitFor({ state: "hidden" });
  equal(await cycleInterval.getAttribute("aria-invalid"), null);
  ok(await pomodoroSettings.evaluate((section) => {
    const timing = [...section.querySelectorAll(".duration-fields input")].map((input) => input.getBoundingClientRect());
    const options = [...section.querySelectorAll(".settings-pomodoro-options > *")].map((group) => group.getBoundingClientRect());
    const proportion = section.querySelector(".duration-proportions-setting")!.getBoundingClientRect();
    return timing.length === 4 && timing.every((input) => Math.abs(input.top - timing[0].top) < 1 &&
      Math.abs(input.width - timing[0].width) < 1 && input.bottom <= proportion.top) &&
      options.length === 3 && options.slice(1).every((group, index) =>
        group.top > options[index].bottom && Math.abs(group.left - options[0].left) < 1) &&
      getComputedStyle(section).borderTopWidth === "0px" && getComputedStyle(section.nextElementSibling!).borderTopWidth === "0px";
  }), "Pomodoro groups timing controls in one row and stacks the remaining settings without horizontal dividers");
  deepEqual(await pomodoroSettings.locator("legend").allTextContents(), ["Timer and cycle", "Automatic start", "Sound", "Notification"]);
  await verifySoftSwitches(pomodoroSettings.getByRole("switch"));
  const soundSwitch = pomodoroSettings.getByRole("switch", { name: "Sound at the end of each interval", exact: true });
  const soundWasOn = await soundSwitch.isChecked();
  if (soundWasOn) await soundSwitch.click();
  const soundPreview = pomodoroSettings.locator(".sound-preview");
  const previewButton = soundPreview.getByRole("button", { name: "Preview sound", exact: true });
  equal(await previewButton.getAttribute("type"), "button");
  await pomodoroSettings.getByText("General sounds volume applies to button sounds and timer alerts in this browser.", { exact: true }).waitFor();
  ok(await previewButton.isDisabled(), "Sound preview is unavailable while sound is off");
  await soundPreview.click();
  equal(await soundSwitch.isChecked(), false);
  await verifySwitchFeedback(soundPreview);
  await soundSwitch.click();
  ok(await previewButton.isEnabled(), "Turning sound on enables a preview");
  ok(await previewButton.evaluate(button => getComputedStyle(button).borderTopWidth === "1px" && button.getBoundingClientRect().height >= 44),
    "Preview sound uses the same bordered button style as the other Settings actions");
  if (!soundWasOn) await soundSwitch.click();
  await page.getByRole("region", { name: "Planning", exact: true }).getByRole("combobox", { name: "Credit system" }).waitFor();
  await page.getByRole("region", { name: "Planning", exact: true }).locator('.select-trigger svg[data-icon="graduation-cap"]').waitFor();
  const planningSettings = page.getByRole("region", { name: "Planning", exact: true });
  await planningSettings.getByRole("combobox", { name: "Default planning year", exact: true })
    .filter({ hasText: "Current academic year" }).click();
  const defaultPlanningYearMenu = page.getByRole("listbox");
  await defaultPlanningYearMenu.getByRole("option", { name: "2025–2026", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await defaultPlanningYearMenu.waitFor({ state: "hidden" });
  const gradeSystemSetting = planningSettings.locator(".planning-grade-setting");
  await gradeSystemSetting.getByRole("combobox", { name: "Grade system", exact: true }).filter({ hasText: "Free text" }).waitFor();
  await gradeSystemSetting.locator('.select-trigger svg[data-icon="medal"]').waitFor();
  ok(await page.locator(".settings-surface").evaluate((surface) => {
    const controls = (category: string) => [...surface.querySelectorAll(
      `[aria-labelledby="settings-${category}-title"] .settings-select-row [role="combobox"]`,
    )].map((control) => control.getBoundingClientRect());
    const general = controls("general");
    const activity = controls("activity");
    const planning = controls("planning");
    const matchesColumn = (control: DOMRect, index: number) => (["left", "width", "height"] as const)
      .every((property) => Math.abs(control[property] - general[index][property]) < 1);
    return general.length === 4 && activity.length === 2 && planning.length === 3 &&
      general.every((control) => Math.abs(control.top - general[0].top) < 1) &&
      activity.every(matchesColumn) && planning.every(matchesColumn);
  }), "Activity and Planning match the four equal dropdown columns in General");
  const buttonVolume = page.getByRole("slider", { name: "General sounds volume", exact: true });
  const volumeReadout = page.locator(".settings-click-volume-value");
  const clickSound = page.getByRole("switch", { name: "General sounds", exact: true });
  const previousVolume = await buttonVolume.inputValue();
  equal(previousVolume, "50", "General sounds volume starts at 50% in a new browser");
  equal(await volumeReadout.textContent(), "50%");
  const trackReads = await sliderPreviewBurst(buttonVolume, 30);
  equal(trackReads, 1, "Rapid pointer input measures the slider track once per animation frame");
  await buttonVolume.locator("..").locator(".exam-grade-range-preview").filter({ hasText: /^75%$/ })
    .waitFor({ state: "attached" });
  equal(await buttonVolume.inputValue(), previousVolume, "Pointer preview leaves the slider value unchanged");
  await volumeReadout.evaluate((readout) => {
    readout.addEventListener("animationstart", (event) => {
      if (event instanceof AnimationEvent && event.animationName === "dyntick-digit-in" && readout.textContent === "100%") {
        readout.setAttribute("data-tested-digit-roll", "true");
      }
    });
  });
  await buttonVolume.press("End");
  equal(await buttonVolume.getAttribute("aria-valuetext"), "100%");
  equal(await volumeReadout.textContent(), "100%");
  await volumeReadout.and(page.locator('[data-tested-digit-roll="true"]')).waitFor({ state: "attached" });
  equal(await page.evaluate(() => localStorage.getItem("dyntick.click-volume.v1")), "100");
  await buttonVolume.press("Home");
  equal(await buttonVolume.getAttribute("aria-valuetext"), "0%");
  equal(await volumeReadout.textContent(), "0%");
  ok(await page.getByRole("button", { name: "Preview sound", exact: true }).isDisabled(),
    "General sounds volume at zero disables the Pomodoro preview");
  ok(await page.getByRole("switch", { name: "Sound at the end of each interval", exact: true }).isDisabled(),
    "General sounds volume at zero disables Pomodoro sound settings");
  await buttonVolume.press("End");
  await clickSound.click();
  ok(await buttonVolume.isDisabled(), "Muting Dyntick also locks the volume slider");
  const soundGroup = page.getByRole("group", { name: "Sound", exact: true });
  ok(await soundGroup.getByRole("button", { name: "Preview sound", exact: true }).isDisabled());
  await verifySwitchFeedback(soundGroup.locator(".."), ".settings-click-sound .astryx-switch");
  await showStudyPage(page, "pomodoro");
  const mutedTimerSound = page.locator('.sound-button[aria-pressed="false"]');
  await mutedTimerSound.locator('[data-icon="muted"]').waitFor();
  await mutedTimerSound.click();
  await page.locator('.sound-button[aria-pressed="true"] [data-icon="sound"]').waitFor();
  await showStudyPage(page, "settings");
  ok(await clickSound.isChecked(), "Enabling sound from Pomodoro also enables General sounds");
  await page.locator("#tab-settings").focus();
  await page.evaluate(() => {
    const frequencies: number[] = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
      frequencies.push(this.frequency.value);
      return start.call(this, when);
    };
    Reflect.set(window, "dyntickClickFrequencies", frequencies);
    Reflect.set(window, "dyntickRestoreOscillator", () => { OscillatorNode.prototype.start = start; });
  });
  try {
    await showStudyPage(page, "activity");
    await page.waitForFunction(() => {
      const frequencies: number[] = Reflect.get(window, "dyntickClickFrequencies");
      const press = frequencies.findIndex(value => Math.abs(value - 293.66) < .1);
      const release = frequencies.findIndex(value => Math.abs(value - 196) < .1);
      return press >= 0 && release > press;
    });
  } finally {
    await page.evaluate(() => Reflect.get(window, "dyntickRestoreOscillator")());
  }
  await showStudyPage(page, "settings");
  await buttonVolume.fill(previousVolume);
  await verifyCenteredFooterLabels(page.locator(".settings-footer"));
  await verifyButtonLabelHover(page.getByRole("button", { name: "Hold to restore defaults", exact: true }));
  const restartTutorial = page.getByRole("button", { name: "Hold to restart tutorial", exact: true });
  await verifyButtonLabelHover(restartTutorial);
  const beforeRestart = await snapshot();
  await restartTutorial.click();
  equal(await onboarding.isVisible(), false, "A short click does not restart onboarding");
  await restartTutorial.hover();
  await page.mouse.down();
  try {
    await onboarding.waitFor();
  } finally {
    await page.mouse.up();
  }
  await onboarding.getByRole("button", { name: "Focus on studying", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await onboarding.waitFor({ state: "hidden" });
  equal((await snapshot()).revision, beforeRestart.revision, "Restarting the tutorial does not change saved preferences");
  let confirmTheme!: () => void;
  const slowTheme = new Promise<void>(resolve => { confirmTheme = resolve; });
  await page.route("**/api/action", async (route) => {
    await slowTheme;
    await route.continue();
  }, { times: 1 });
  try {
    await chooseOption(page, "Appearance", "Dark");
    await page.getByText("Saving preferences…", { exact: true }).waitFor();
    await chooseOption(page, "Hour format", "12-hour AM/PM");
    equal((await snapshot()).preferences.theme, "light", "The delayed save has not reached the server");
  } finally {
    confirmTheme();
  }
  await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
  await page.locator('html[data-theme="dark"]').waitFor({ state: "attached" });
  const appearanceSaved = (await snapshot()).preferences;
  equal(appearanceSaved.theme, "dark", "Appearance applies without a separate save");
  equal(appearanceSaved.hourFormat, "12h", "A different preference is saved even if edited during a slow request");
  await chooseOption(page, "Hour format", "24-hour");
  await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
  await page.locator('input[name="focusMinutes"]').fill("29");
  await showStudyPage(page, "activity");
  const historyNote = page.getByText("Study history is stored on your Dyntick server. Devices that open the same installation share this history.", { exact: true });
  await historyNote.locator('svg[data-icon="info"]').waitFor();
  await page.locator("#main-content").focus();
  await page.keyboard.press("r");
  equal((await snapshot()).timer.endAt, initialDeadline, "Timer shortcuts must not reset from another study page");
  await showStudyPage(page, "settings");
  equal(await page.locator('input[name="focusMinutes"]').inputValue(), "29", "Numeric edits save when leaving the field");
  equal(await page.getByRole("combobox", { name: "Appearance", exact: true }).textContent(), "Dark", "The saved theme persists across pages");
  await page.locator('input[name="focusMinutes"]').focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("h");
  equal(await settingsTab.getAttribute("aria-selected"), "true", "Editing a field must not navigate");
  await showStudyPage(page, "pomodoro");
  await page.getByRole("tab", { name: "Pomodoro", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await page.locator('#tab-activity[aria-selected="true"]').waitFor();
  equal(await page.locator("#panel-activity").getAttribute("data-enter"), "forward");
  equal(await page.locator("#panel-activity").evaluate((element) => getComputedStyle(element).animationName), "page-panel-enter");
  await page.keyboard.press("ArrowLeft");
  await page.locator('#tab-pomodoro[aria-selected="true"]').waitFor();
  equal(await page.locator("#panel-pomodoro").getAttribute("data-enter"), "backward");
  equal(await page.locator("#panel-pomodoro").evaluate((element) => getComputedStyle(element).animationName), "page-panel-enter");
  await page.reload();
  await ready(page);
  equal((await snapshot()).timer.endAt, initialDeadline, "Refresh must use the server's original deadline");

  // Another browser context represents a phone. Its local clock is deliberately
  // six hours ahead; the server clock must keep both countdowns aligned.
  const secondDevice = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    locale: "de-DE", timezoneId: "Europe/Rome", colorScheme: "light" });
  observe(secondDevice);
  await secondDevice.addInitScript(() => {
    const realNow = Date.now.bind(Date);
    Date.now = () => realNow() + 6 * 60 * 60_000;
  });
  const second = await secondDevice.newPage();
  await second.route(latestReleaseRoute, (route) => route.fulfill({ json: { version: null, tag: null, notes: null } }));
  await second.goto(base);
  await ready(second);
  await skipOnboarding(second);
  await second.getByRole("tab", { name: "Dashboard", exact: true, selected: true }).waitFor();
  await showStudyPage(second, "pomodoro");
  await second.getByRole("button", { name: "Pause timer", exact: true }).waitFor();
  await verifyMobileStudyPages(second);
  equal(await second.locator(".site-footer-latest").textContent(), "—", "An unavailable release keeps the installed build visible");
  equal(await second.locator("html").getAttribute("lang"), "en", "A new device uses server language, never browser language");
  ok(Math.abs(countdownSeconds(await page.getByTestId("countdown").textContent()) - countdownSeconds(await second.getByTestId("countdown").textContent())) <= 2,
    "The same session stays aligned across devices despite client clock skew");
  await showStudyPage(page, "dashboard");
  match(await pomodoroTabLabel.textContent() ?? "", /^\d{2,3}:\d{2}$/);
  await second.getByRole("button", { name: "Pause timer", exact: true }).click();
  await second.getByRole("button", { name: "Resume", exact: true }).waitFor();
  await pomodoroTabLabel.filter({ hasText: /^Pomodoro$/ }).waitFor();
  await showStudyPage(page, "pomodoro");
  await page.getByRole("button", { name: "Resume", exact: true }).waitFor();
  let paused = (await snapshot()).timer.remainingMs;
  await page.reload();
  await ready(page);
  equal((await snapshot()).timer.remainingMs, paused);
  equal(await page.getByTestId("countdown").textContent(), await second.getByTestId("countdown").textContent());

  await action({ type: "preferences", patch: { theme: "light" } });
  await ready(page);
  const locales = [
    { code: "it", heading: "Benvenuto su Dyntick.", activity: "Attività di studio", pause: "Metti in pausa", resume: "Riprendi", saved: "Preferenze salvate.", sound: "Suono a fine intervallo", dark: "Passa al tema scuro", light: "Passa al tema chiaro", year: "Anno attività" },
    { code: "de", heading: "Willkommen bei Dyntick.", activity: "Lernaktivität", pause: "Timer pausieren", resume: "Fortsetzen", saved: "Einstellungen gespeichert.", sound: "Ton am Ende jedes Intervalls", dark: "Zum dunklen Design wechseln", light: "Zum hellen Design wechseln", year: "Aktivitätsjahr" },
    { code: "es", heading: "Te damos la bienvenida a Dyntick.", activity: "Actividad de estudio", pause: "Pausar el temporizador", resume: "Continuar", saved: "Preferencias guardadas.", sound: "Sonido al terminar cada intervalo", dark: "Cambiar al tema oscuro", light: "Cambiar al tema claro", year: "Año de actividad" },
  ];
  for (const locale of locales) {
    await chooseLanguage(second, locale.code);
    await waitForLanguage(page, locale.code);
    await page.getByRole("heading", { name: locale.heading, exact: true }).waitFor();
    equal((await snapshot()).timer.remainingMs, paused, "Language changes preserve paused time");
    await page.getByRole("button", { name: locale.resume, exact: true }).click();
    await page.getByRole("button", { name: locale.pause, exact: true }).waitFor();
    await ready(page);
    const deadline = (await snapshot()).timer.endAt;
    await chooseLanguage(second, "en");
    await page.getByRole("button", { name: "Pause timer", exact: true }).waitFor();
    equal((await snapshot()).timer.endAt, deadline, "Language changes preserve an active deadline");
    await chooseLanguage(second, locale.code);
    await waitForLanguage(page, locale.code);
    await showStudyPage(page, "settings");
    await page.getByRole("switch", { name: locale.sound, exact: true }).waitFor();
    const focusMinutes = (await snapshot()).preferences.focusMinutes === 30 ? 31 : 30;
    const focusInput = page.locator('input[name="focusMinutes"]');
    await focusInput.fill(String(focusMinutes));
    await focusInput.press("Tab");
    await page.locator(".settings-save-feedback").getByText(locale.saved, { exact: true }).waitFor();
    await ready(page);
    equal((await snapshot()).preferences.focusMinutes, focusMinutes);
    equal((await snapshot()).timer.endAt, deadline, "Saving future durations preserves the current timer");
    await showStudyPage(page, "pomodoro");
    await ready(second);
    await second.getByRole("button", { name: locale.pause, exact: true }).click();
    await page.getByRole("button", { name: locale.resume, exact: true }).waitFor();
    const samePaused = (await snapshot()).timer.remainingMs;
    await page.reload();
    await ready(page);
    equal((await snapshot()).timer.remainingMs, samePaused);
    await page.screenshot({ path: `${output}/${locale.code}-desktop-light.png`, fullPage: true, animations: "disabled" });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByRole("button", { name: locale.dark, exact: true }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await second.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await ready(page);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${locale.code} fits at 320px`);
    await page.screenshot({ path: `${output}/${locale.code}-mobile-dark.png`, fullPage: true, animations: "disabled" });
    await showStudyPage(page, "settings");
    ok(await page.getByTestId("settings-page").evaluate(element => element.scrollWidth <= element.clientWidth), `${locale.code} settings fit at 320px`);
    ok(await page.locator(".settings-pomodoro-options > *").evaluateAll((groups) => {
      const bounds = groups.map((group) => group.getBoundingClientRect());
      return bounds.length === 3 && bounds.slice(1).every((group, index) =>
        group.top > bounds[index].bottom && Math.abs(group.left - bounds[0].left) < 1);
    }), `${locale.code} Pomodoro options stack in reading order on a narrow phone`);
    await page.locator(".settings-footer").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/${locale.code}-settings-mobile.png`, fullPage: true, animations: "disabled" });
    await showStudyPage(page, "pomodoro");
    equal((await snapshot()).timer.remainingMs, samePaused);
    await page.getByRole("button", { name: locale.light, exact: true }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
    await ready(page);
    await page.setViewportSize({ width: 1440, height: 1024 });
    paused = samePaused;
  }
  await chooseLanguage(second, "en");
  await waitForLanguage(page, "en");

  // The old browser values remain a backup and no longer change as the shared state changes.
  deepEqual(await page.evaluate(() => ({ preferences: localStorage.getItem("dyntick.preferences.v1"), activity: localStorage.getItem("dyntick.activity.v1"), timer: sessionStorage.getItem("dyntick.timer.v1") })), backup);
  equal(await second.evaluate(() => localStorage.getItem("dyntick.activity.v1")), null);
  equal(await second.evaluate(() => sessionStorage.getItem("dyntick.timer.v1")), null);

  // A later device contributes its old history but cannot replace the current timer/settings.
  const beforeLaterImport = await snapshot();
  const laterDevice = await createTestContext({ viewport: { width: 1024, height: 768 } });
  observe(laterDevice);
  await laterDevice.addInitScript((origin) => {
    if (location.origin !== origin) return;
    localStorage.setItem("dyntick.preferences.v1", JSON.stringify({ language: "it", focusMinutes: 50, theme: "dark" }));
    localStorage.setItem("dyntick.activity.v1", JSON.stringify({ version: 1, entries: {
      "browser-later-device": { id: "browser-later-device", completedAt: Date.now() - 300_000, minutes: 50 },
    } }));
  }, new URL(base).origin);
  const later = await laterDevice.newPage();
  await later.goto(base);
  await ready(later);
  await skipOnboarding(later);
  const afterLaterImport = await snapshot();
  deepEqual(afterLaterImport.preferences, beforeLaterImport.preferences);
  deepEqual(afterLaterImport.timer, beforeLaterImport.timer);
  equal(Object.keys(afterLaterImport.activity.entries).length, 3);
  await later.reload();
  await ready(later);
  equal(Object.keys((await snapshot()).activity.entries).length, 3);
  await laterDevice.close();

  // Dense calendar fixtures are imported through the normal migration endpoint;
  // they never ship in product data and never overwrite the server's current session.
  const entries: Record<string, { id: string; completedAt: number; minutes: number }> = {};
  const today = new Date();
  const previewMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1, 12);
  for (let index = 0; index < 8; index++) {
    const id = `browser-cycle-focus-${index}`;
    entries[id] = { id, completedAt: today.getTime(), minutes: 1 };
  }
  for (let offset = 1; offset <= 180; offset++) {
    if (offset % 7 === 0 || offset % 4 === 1) continue;
    const firstSessionHour = 8 + (offset * 5) % 7;
    const studyDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset, firstSessionHour);
    const isPreviewMonth = studyDay.getFullYear() === previewMonth.getFullYear() &&
      studyDay.getMonth() === previewMonth.getMonth();
    let completedAt = studyDay.getTime();
    for (let index = 0; index < 1 + offset % 4; index++) {
      const id = `browser-calendar-${offset}-${index}`;
      const minutes = isPreviewMonth ? 42 + (offset * 13 + index * 7) % 35 : 25;
      const breakMinutes = index === 0 ? 0 : index === 2 && offset % 3 === 0 ? 125 : 5;
      completedAt += (breakMinutes + minutes) * 60_000;
      entries[id] = { id, completedAt, minutes };
    }
  }
  for (let offset = 200; offset <= 204; offset++) {
    const id = `browser-streak-milestone-${offset}`;
    const completedAt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset, 12).getTime();
    entries[id] = { id, completedAt, minutes: 1 };
  }
  const recordYear = Math.max(FIRST_ACTIVITY_YEAR, today.getFullYear() - 1);
  const olderDate = `${recordYear}-01-15`;
  const fullHistoryDate = `${recordYear}-01-18`;
  for (let index = 0; index < 2; index++) {
    const id = `browser-previous-year-${index}`;
    entries[id] = { id, completedAt: new Date(recordYear, 0, 15, 12, index * 30).getTime(), minutes: index === 0 ? 5 : 45 };
    const recordId = `browser-record-${index}`;
    entries[recordId] = { id: recordId, completedAt: new Date(recordYear, 0, 20, 12, index * 30).getTime(), minutes: 180 };
  }
  const historyMorning = await page.evaluate((year) => new Date(year, 0, 18, 8).getTime(), recordYear);
  for (let index = 0; index < 12; index++) {
    const id = `browser-history-day-${index}`;
    entries[id] = { id, completedAt: historyMorning + index * 25 * 60_000, minutes: 20 };
  }
  const populated = await post("/api/import", { requestId: crypto.randomUUID(), activity: { version: 1, entries } });
  equal(populated.preferences.longBreakInterval, 4);
  await showStudyPage(page, "pomodoro");
  await page.getByTestId("today-cycle-count").filter({ hasText: /^2$/ }).waitFor();
  const todayStreak = page.getByRole("link", { name: "View streak", exact: true });
  equal(await todayStreak.getAttribute("data-earned"), "true");
  equal(await todayStreak.locator('svg[data-icon="flame"]').getAttribute("fill"), "none", "The earned badge keeps the flame outlined");
  await todayStreak.locator('svg[data-icon="check"]').waitFor();
  ok(await todayStreak.evaluate((badge) => {
    const bounds = badge.getBoundingClientRect();
    const check = badge.querySelector(".today-streak-check")!.getBoundingClientRect();
    return Math.abs(check.left - bounds.left) < 1 && Math.abs(check.bottom - bounds.bottom - 4) < 1
      && check.right < (bounds.left + bounds.right) / 2;
  }), "The streak check overlays the lower-left of the circle");
  await verifyButtonIconHover(todayStreak, "flame");
  ok(await todayStreak.evaluate((badge) => getComputedStyle(badge).backgroundColor !== "rgba(0, 0, 0, 0)"),
    "A completed focus session fills the circle");
  const todayCardWidth = await page.locator(".today-panel").evaluate(card => card.getBoundingClientRect().width);
  await todayStreak.click();
  await page.waitForFunction(() => location.hash === "#streak" && document.activeElement?.id === "streak");
  equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
  equal(await activityYearNavigation(page).getByRole("button").count(), 2);
  await page.getByRole("heading", { name: "Study activity", exact: true }).waitFor();
  equal(await page.getByText("Small sessions. Steady progress.", { exact: true }).count(), 0);
  const streakCard = page.getByRole("region", { name: "Streak", exact: true });
  const statsCard = page.getByRole("region", { name: "Stats", exact: true });
  await statsCard.getByText("Focus this month", { exact: true }).waitFor();
  const studyDays = statsCard.getByText("Study days this month", { exact: true }).locator("..");
  await studyDays.getByText(/% vs\. the same days last month|No study days in the same period last month/).waitFor();
  const streakDates = statsCard.getByText("Longest streak", { exact: true }).locator("..").locator("time");
  await streakDates.nth(1).waitFor();
  ok(await streakDates.evaluateAll(dates => dates.every(date => {
    const [year, month, day] = date.getAttribute("datetime")!.split("-");
    return date.textContent === `${day}/${month}/${year}`;
  })), "The longest streak uses the default European date format");
  ok(await statsCard.evaluate((card, todayWidth) => {
    const streak = document.getElementById("streak");
    if (card.nextElementSibling !== streak || !streak) return false;
    const statsBounds = card.getBoundingClientRect();
    const streakBounds = streak.getBoundingClientRect();
    return statsBounds.top === streakBounds.top && statsBounds.right <= streakBounds.left &&
      Math.abs(streakBounds.width - todayWidth) < 1;
  }, todayCardWidth), "Stats and Streak share a row, and Streak matches the Today card width");
  const streakCount = streakCard.locator(".streak-count");
  await streakCard.getByText("Nice work! Today counts toward your streak.", { exact: true }).waitFor();
  await streakCard.locator('.activity-card-note svg[data-icon="info"]').waitFor();
  await streakCount.filter({ hasText: /^[1-9]\d* days?$/ }).waitFor();
  const currentStreak = await streakCount.textContent();
  const progress = streakCard.getByRole("progressbar", { name: "Next milestone", exact: true });
  equal(await progress.getAttribute("max"), "7");
  equal(await progress.getAttribute("value"), currentStreak?.split(" ")[0]);
  const milestonesButton = streakCard.getByRole("button", { name: "Streak milestones", exact: true });
  const milestonesBounds = await milestonesButton.boundingBox();
  ok(milestonesBounds && milestonesBounds.width === 44 && milestonesBounds.height === 44, "The milestones button is 44×44px");
  await verifyButtonIconHover(milestonesButton, "trophy");
  await milestonesButton.press("Enter");
  const milestonesDialog = page.getByRole("dialog", { name: "Streak milestones", exact: true });
  await waitForEntrance(milestonesDialog);
  const milestoneItems = milestonesDialog.getByRole("listitem");
  const medals = milestoneItems.getByRole("button");
  deepEqual(await medals.evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label"))),
    ["5 days · Earned", ...[7, 14, 30, 60, 180, 360].map(days => `${days} days · Locked`)]);
  const medalIcons = await medals.locator("svg").evaluateAll(icons => icons.map(icon => icon.getAttribute("data-icon")));
  deepEqual(medalIcons, ["seed", "germinating-seed", "sprout", "leafy-plant", "flower-bud", "flower", "radiant-bloom"]);
  deepEqual(await medals.evaluateAll(buttons => {
    const rows = new Map<number, number>();
    const bounds = buttons.map(button => button.getBoundingClientRect());
    for (const { top: y } of bounds) {
      const top = Math.round(y);
      rows.set(top, (rows.get(top) ?? 0) + 1);
    }
    return {
      rows: [...rows.values()],
      turnsBack: bounds[0].left < bounds[1].left && bounds[1].left < bounds[2].left &&
        bounds[2].left === bounds[3].left && bounds[3].left > bounds[4].left && bounds[4].left > bounds[5].left,
      centeredFinish: bounds[6].left === bounds[1].left,
    };
  }), { rows: [3, 3, 1], turnsBack: true, centeredFinish: true }, "The medal path turns back on the second row and ends at the center");
  equal(await milestoneItems.nth(1).getAttribute("data-next"), "true", "The next milestone is highlighted");
  equal(await milestoneItems.locator('svg[data-icon="lock"]').count(), 6);
  equal(await milestoneItems.first().locator('svg[data-icon="lock"]').count(), 0);
  const captions = milestonesDialog.locator(".streak-milestone-caption");
  await page.mouse.move(0, 0);
  equal(await captions.filter({ visible: true }).count(), 0);
  await medals.first().focus();
  await captions.filter({ hasText: "5 days · Earned", visible: true }).waitFor();
  await medals.nth(1).hover();
  await captions.filter({ hasText: "7 days · Locked", visible: true }).waitFor();
  equal(await captions.filter({ visible: true }).count(), 1);
  await medals.last().hover();
  ok(await medals.last().evaluate(async (medal) => {
    const circle = medal.querySelector(".streak-milestone-glyph")!;
    const icon = circle.querySelector(".icon-motion")!;
    await Promise.all(icon.getAnimations().map(animation => animation.finished.catch(() => {})));
    const bounds = circle.getBoundingClientRect();
    const ink = icon.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const dx = Math.max(Math.abs(ink.left - x), Math.abs(ink.right - x));
    const dy = Math.max(Math.abs(ink.top - y), Math.abs(ink.bottom - y));
    return getComputedStyle(icon).transform !== "none" && getComputedStyle(circle).overflow === "hidden" &&
      Math.hypot(dx, dy) < bounds.width / 2;
  }), "The animated bloom stays within the circular medal");
  await milestonesDialog.locator(".exam-editor-actions").getByRole("button", { name: "Close", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog#streak-milestones").waitFor({ state: "hidden" });
  ok(await milestonesButton.evaluate(button => button === document.activeElement), "Closing milestones returns keyboard focus to the button");
  await verifyActivityCalendar(page, 2);
  const legend = page.locator(".activity-legend");
  const legendSummary = legend.locator("summary");
  const legendRanges = legend.getByRole("list");
  await legendSummary.click();
  await legendRanges.waitFor();
  deepEqual(await legendRanges.getByRole("listitem").allTextContents(), ["0 min", "1–24 min", "25–49 min", "50–99 min", "100+ min"]);
  ok(await legendRanges.getByRole("listitem").evaluateAll((items) => {
    const bounds = items.map((item) => item.getBoundingClientRect());
    return bounds.every((range, index) => Math.abs(range.top - bounds[0].top) < 1 &&
      (index === 0 || bounds[index - 1].right <= range.left));
  }), "The minute ranges are arranged in one horizontal row on desktop");
  await legendSummary.press("Enter");
  await legendRanges.waitFor({ state: "hidden" });
  const timeTracking = page.getByRole("region", { name: "Focus trends", exact: true });
  const chartTooltip = page.locator(".chart-pointer-tooltip");
  equal(await chartTooltip.count(), 0);
  const expectedTracking = await page.evaluate((activity) => {
    const date = new Date();
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const dailyMinutes = Array<number>(date.getDate()).fill(0);
    for (const entry of Object.values(activity.entries)) {
      const completed = new Date(entry.completedAt);
      if (completed.getFullYear() === date.getFullYear() && completed.getMonth() === date.getMonth() &&
        completed.getDate() <= date.getDate()) dailyMinutes[completed.getDate() - 1] += entry.minutes;
    }
    return { month, day: date.getDate(), minutes: dailyMinutes.at(-1), record: Math.max(...dailyMinutes) };
  }, populated.activity);
  equal(await timeTracking.getAttribute("data-month"), expectedTracking.month);
  const trackingNavigation = timeTracking.getByRole("group", { name: "Month navigation", exact: true });
  const trackingMonthLabel = new Intl.DateTimeFormat("en-US", { month: "long" })
    .format(new Date(`${expectedTracking.month}-01T12:00:00`));
  equal(await trackingNavigation.locator(".month-navigation-letters").textContent(), trackingMonthLabel);
  equal(await timeTracking.getByRole("combobox").count(), 0);
  await timeTracking.and(page.locator(":not([data-transitioning])")).waitFor();
  const trackedDays = timeTracking.locator("[data-tracking-day]");
  const todayTracking = timeTracking.locator(`[data-tracking-day="${expectedTracking.day}"][data-minutes="${expectedTracking.minutes}"]`);
  await todayTracking.waitFor();
  const focusHours = timeTracking.getByRole("region", { name: "Study patterns", exact: true });
  const timelineDays = focusHours.locator("[data-focus-day]");
  equal(await timelineDays.count(), expectedTracking.day);
  deepEqual(await focusHours.locator(".focus-hours-scale span").allTextContents(),
    ["24:00", "18:00", "12:00", "06:00", "00:00"]);
  equal(await focusHours.locator(".focus-hours-guides span").count(), 5);
  ok(await focusHours.locator(".focus-hours-guides span").evaluateAll(guides =>
    guides.every((guide) => getComputedStyle(guide).borderBlockStartStyle === "solid")), "The timeline uses solid gridlines");
  const typicalHoursLegend = focusHours.getByRole("listitem").filter({ hasText: "Typical study hours" });
  await typicalHoursLegend.waitFor();
  match(await typicalHoursLegend.locator("strong").innerText(), /^\d{2}:\d{2}–\d{2}:\d{2}$/, "The legend displays the typical study hours as a local time range");
  await focusHours.locator(".focus-hours-note").filter({
    hasText: /Typical study hours.*50%.*Busiest hour.*study blocks.*timed breaks/,
  }).waitFor();
  ok(await focusHours.locator(".focus-hours-typical-guides").evaluate((guides) => {
    const style = getComputedStyle(guides);
    const plot = guides.closest(".focus-hours-plot")!;
    const key = plot.parentElement!.querySelector(".focus-hours-key-typical")!;
    return style.borderBlockStartStyle === "dashed" && style.borderBlockEndStyle === "dashed" &&
      style.backgroundColor === getComputedStyle(key).backgroundColor &&
      style.backgroundColor !== getComputedStyle(plot).backgroundColor &&
      style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      guides.getBoundingClientRect().width === guides.parentElement!.getBoundingClientRect().width;
  }), "The shaded typical hours span the plot between two dashed guides and match the legend");
  deepEqual(await focusHours.locator(".focus-hours-axis span").allTextContents(),
    await timeTracking.locator(".time-tracking-dates span").allTextContents(), "Both charts use the same day labels");
  ok(await timeTracking.evaluate((card) => {
    const daily = card.querySelector(".time-tracking-plot")!.getBoundingClientRect();
    const timeline = card.querySelector(".focus-hours-plot")!.getBoundingClientRect();
    const centers = (selector: string) => Array.from(card.querySelectorAll(selector), (element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.left + bounds.width / 2;
    });
    const aligned = (left: string, right: string) => {
      const a = centers(left);
      const b = centers(right);
      return a.length === b.length && a.every((x, index) => Math.abs(x - b[index]) < 1);
    };
    return Math.abs(daily.width - timeline.width) < 1 && Math.abs(daily.height - timeline.height) < 1 &&
      aligned(".time-tracking-columns > *", ".focus-hours-columns > *") &&
      aligned(".time-tracking-dates > span", ".focus-hours-axis > span");
  }), "The plots are the same size and their day columns and labels line up");
  ok(await focusHours.locator(".focus-hours-bar").evaluateAll((bars) => bars.length > 0 && bars.every((bar) => {
    const start = Number(bar.getAttribute("data-start-minute"));
    const end = Number(bar.getAttribute("data-end-minute"));
    const column = bar.parentElement!.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    return end > start &&
      Math.abs(bounds.bottom - (column.bottom - column.height * start / 1440)) < 1 &&
      Math.abs(bounds.height - Math.max(2, column.height * (end - start) / 1440)) < 1;
  })), "Floating bars start at their local time and span the focus interval");
  const verifySharedDayHighlight = async (day: number) => {
    await timeTracking.locator(`[data-tracking-day="${day}"][data-highlighted="true"]`).waitFor();
    await focusHours.locator(`[data-focus-day="${day}"][data-highlighted="true"]`).waitFor();
    const highlights = await timeTracking.locator('[data-highlighted="true"]').evaluateAll(async (columns) => {
      await Promise.all(columns.flatMap((column) => column.getAnimations()
        .map((animation) => animation.finished.catch(() => {}))));
      return columns.map((column) => {
        const { backgroundColor, borderRadius } = getComputedStyle(column);
        return { backgroundColor, borderRadius };
      });
    });
    equal(highlights.length, 2);
    deepEqual(highlights[0], highlights[1]);
    equal(highlights[0].borderRadius, "0px");
    ok(highlights[0].backgroundColor !== "rgba(0, 0, 0, 0)");
  };
  const hoverChartColumn = async (column: Locator, fractions = [.4, .6]) => {
    await column.evaluate(async (element) => {
      element.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
      // Flush scroll events first so they cannot clear the subsequent hover.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    const bounds = await column.boundingBox();
    ok(bounds);
    const x = Math.round(bounds.x + bounds.width / 2);
    for (const fraction of fractions) {
      const y = Math.round(bounds.y + bounds.height * fraction);
      await page.mouse.move(x, y);
      await page.waitForFunction(({ y, left, right }) => {
        const tip = document.querySelector(".chart-pointer-tooltip")?.getBoundingClientRect();
        if (!tip) return false;
        const { clientWidth, clientHeight } = document.documentElement;
        const expectedTop = Math.max(8, Math.min(y - tip.height / 2, clientHeight - tip.height - 8));
        return (tip.left >= right || tip.right <= left) && Math.abs(tip.top - expectedTop) < 1 &&
          tip.left >= 0 && tip.right <= clientWidth;
      }, { y, left: bounds.x, right: bounds.x + bounds.width });
    }
  };
  await hoverChartColumn(trackedDays.first());
  await verifySharedDayHighlight(1);
  await chartTooltip.locator("span").filter({ hasText: /\d.* min/ }).waitFor();
  await hoverChartColumn(timelineDays.last());
  await verifySharedDayHighlight(expectedTracking.day);
  const floatingBar = timelineDays.last().locator(".focus-hours-bar").first();
  await floatingBar.hover();
  await chartTooltip.locator("strong").filter({ hasText: /\d{2}:\d{2}–\d{2}:\d{2}/ }).waitFor();
  deepEqual(await chartTooltip.locator("dt").allTextContents(), ["Sessions", "Focus", "Breaks and gaps"]);
  equal(await floatingBar.getAttribute("title"), null, "Study blocks use the shared tooltip");
  await page.mouse.move(0, 0);
  await timeTracking.and(page.locator('[data-hovering-day="false"]')).waitFor();
  await chartTooltip.waitFor({ state: "hidden" });
  if (expectedTracking.day > 1) {
    await timelineDays.last().press("ArrowLeft");
    equal(await timelineDays.nth(expectedTracking.day - 2).getAttribute("aria-pressed"), "true");
    equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
  }
  const verifyTrackingColors = async () => {
    equal(await timeTracking.locator(".time-tracking-lines path").count(), 2, "The average curve has a single outline");
    ok(await todayTracking.locator(".time-tracking-bar").evaluate((bar) => {
      const primaryButton = document.querySelector(".timer-actions .primary-action")!;
      const legend = bar.closest(".time-tracking-card")!.querySelector(".time-tracking-key-bars")!;
      const fill = getComputedStyle(primaryButton).backgroundColor;
      return getComputedStyle(bar).backgroundColor === fill && getComputedStyle(legend).backgroundColor === fill;
    }), "The histogram bars and legend use the primary button fill");
    ok(await timeTracking.evaluate((card) => {
      const curve = card.querySelector(".time-tracking-average")!;
      const outline = card.querySelector(".time-tracking-average-outline")!;
      const average = getComputedStyle(curve);
      const outlineStyle = getComputedStyle(outline);
      const plot = getComputedStyle(card.querySelector(".time-tracking-plot")!).backgroundColor;
      const averageKey = getComputedStyle(card.querySelector(".time-tracking-key-average")!);
      const bars = getComputedStyle(card.querySelector(".time-tracking-bar")!).backgroundColor;
      const columns = card.querySelector(".time-tracking-columns")!;
      const dayWidth = columns.getBoundingClientRect().width / columns.childElementCount;
      const goldenRatio = (1 + Math.sqrt(5)) / 2;
      const stroke = Math.max(1, dayWidth / goldenRatio ** 6);
      return average.stroke === averageKey.backgroundColor && average.stroke !== bars &&
        Math.abs(parseFloat(average.strokeWidth) - stroke) < 0.02 &&
        Math.abs(parseFloat(averageKey.height) - stroke) < 0.02 &&
        curve.getAttribute("d") === outline.getAttribute("d") && outlineStyle.stroke === plot &&
        Math.abs(parseFloat(outlineStyle.strokeWidth) - stroke * goldenRatio) < 0.02;
    }), "The average uses the golden ratio for the stroke and outline, with a matching legend");
  };
  await verifyTrackingColors();
  equal(await trackedDays.count(), expectedTracking.day, "Future days may appear on the axis but never have tracked totals");
  await timeTracking.getByText("7-day average", { exact: false }).waitFor();
  await timeTracking.getByText("Monthly daily high", { exact: false }).filter({ hasText: `${expectedTracking.record} min` }).waitFor();
  await timeTracking.locator(".time-tracking-record").waitFor({ state: "attached" });
  if (expectedTracking.day > 1) {
    await trackedDays.last().focus();
    await page.keyboard.press("ArrowLeft");
    equal(await trackedDays.nth(expectedTracking.day - 2).getAttribute("aria-pressed"), "true");
    equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowRight");
  }
  const currentActivityYear = Number(expectedTracking.month.slice(0, 4));
  const nextActivityYear = currentActivityYear + 1;
  const activityCalendar = page.getByTestId("activity-calendar");
  await showActivityYear(page, nextActivityYear);
  equal(await streakCount.textContent(), currentStreak, "The current streak is independent of the selected year");
  equal(await activityCalendar.locator(".calendar-month").count(), 12);
  equal(await activityCalendar.locator("button.activity-cell").count(), 0, "The next year only shows future days");
  equal(await timeTracking.getAttribute("data-month"), `${nextActivityYear}-01`);
  ok(await trackingNavigation.getByRole("button", { name: "Previous month", exact: true }).isDisabled());
  await showTrackingMonth(timeTracking, 2);
  equal(await timeTracking.getAttribute("data-month"), `${nextActivityYear}-02`);
  equal(await trackedDays.count(), 0);
  for (const frame of [timeTracking.locator(".time-tracking-plot"), focusHours.locator(".focus-hours-plot")]) {
    await frame.locator(".chart-empty").getByText("No recorded focus time this month.", { exact: true }).waitFor();
  }
  const activityYearLabel = activityYearNavigation(page).locator(".calendar-navigation-text");
  await timeTracking.getByRole("button", { name: "This month", exact: true }).click();
  await timeTracking.and(page.locator(`[data-month="${expectedTracking.month}"]`)).waitFor();
  equal(await activityYearLabel.textContent(), String(currentActivityYear));
  await showActivityYear(page, nextActivityYear);
  await page.getByRole("button", { name: "This year", exact: true }).click();
  await activityYearLabel.filter({ hasText: String(currentActivityYear) }).waitFor();
  await showActivityYear(page, recordYear);
  if (recordYear === today.getFullYear() && today.getMonth() !== 0) {
    await showTrackingMonth(timeTracking, 1);
  }
  await statsCard.getByText(`Best day in ${recordYear}`, { exact: true }).waitFor();
  await statsCard.locator(`time[datetime="${recordYear}-01-20"]`).waitFor();
  equal(await timeTracking.getAttribute("data-month"), `${recordYear}-01`);
  equal(await trackedDays.count(), 31);
  await timeTracking.getByText("Monthly daily high", { exact: false }).filter({ hasText: "360 min" }).waitFor();
  await timeTracking.locator('[data-tracking-day="15"][data-minutes="50"]').waitFor();
  const legacyBlock = focusHours.locator('[data-focus-day="18"] .focus-hours-bar');
  await legacyBlock.and(page.locator('[data-start-minute="460"][data-end-minute="755"]')).waitFor();
  await legacyBlock.evaluate(async (bar) => {
    await Promise.all(bar.getAnimations().map((animation) => animation.finished.catch(() => {})));
  });
  equal(await legacyBlock.count(), 1, "Short gaps form one continuous study block");
  ok(await legacyBlock.evaluate((bar) => {
    const key = bar.closest(".focus-hours")!.querySelector(".time-tracking-key-bars")!;
    return bar.childElementCount === 0 && getComputedStyle(bar).backgroundColor === getComputedStyle(key).backgroundColor;
  }), "The continuous study block has one fill that matches the legend");
  const legacyColumn = focusHours.locator('[data-focus-day="18"]');
  await hoverChartColumn(legacyColumn, [.25]);
  const columnBounds = await legacyColumn.boundingBox();
  const barBounds = await legacyBlock.boundingBox();
  ok(columnBounds && barBounds);
  const pointerX = barBounds.x + barBounds.width / 2;
  const dateY = columnBounds.y + columnBounds.height / 4;
  equal(await chartTooltip.locator("dl").count(), 0, "Hovering an empty part of the column shows the date");
  const compact = await chartTooltip.evaluate((tooltip) => {
    const { width, height } = tooltip.getBoundingClientRect();
    return { width, height, transition: getComputedStyle(tooltip).transitionProperty };
  });
  equal(compact.transition, "width, height");
  await chartTooltip.evaluate((tooltip) => {
    tooltip.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== "opacity" ||
        !(event.target instanceof Element) || !event.target.matches(".focus-block-tooltip-details")) return;
      const fade = getComputedStyle(event.target);
      const resize = getComputedStyle(tooltip);
      if (event.target.closest("[data-exiting]")) {
        const fadeDuration = parseFloat(fade.transitionDuration);
        const resizeDelays = resize.transitionDelay.split(",").map((delay) => parseFloat(delay));
        tooltip.setAttribute("data-fade-before-resize", String(fadeDuration > 0 && resizeDelays.every((delay) => delay >= fadeDuration)));
      } else {
        const fadeDelay = parseFloat(fade.transitionDelay);
        const resizeDurations = resize.transitionDuration.split(",").map((duration) => parseFloat(duration));
        tooltip.setAttribute("data-resize-before-fade", String(fadeDelay > 0 && resizeDurations.every((duration) => fadeDelay >= duration)));
      }
    });
  });
  await page.mouse.move(pointerX, barBounds.y + barBounds.height / 2);
  await chartTooltip.and(page.locator("[data-resize-before-fade]")).waitFor();
  equal(await chartTooltip.getAttribute("data-resize-before-fade"), "true", "The tooltip expands before revealing the details");
  await chartTooltip.locator("dl").waitFor();
  deepEqual(await chartTooltip.locator("dd").allTextContents(), ["12", "240 min", "55 min"]);
  await chartTooltip.evaluate(async (tooltip) => {
    await Promise.all(tooltip.getAnimations({ subtree: true }).map((animation) => animation.finished));
  });
  const expanded = await chartTooltip.boundingBox();
  ok(expanded && expanded.width > compact.width && expanded.height > compact.height, "The tooltip expands to fit the block details");
  await page.mouse.move(pointerX, dateY);
  await chartTooltip.and(page.locator("[data-fade-before-resize]")).waitFor();
  equal(await chartTooltip.getAttribute("data-fade-before-resize"), "true", "The tooltip fades its details before shrinking");
  await chartTooltip.locator("dl").waitFor({ state: "hidden" });
  await chartTooltip.evaluate(async (tooltip) => {
    await Promise.all(tooltip.getAnimations().map((animation) => animation.finished));
  });
  const collapsed = await chartTooltip.boundingBox();
  ok(collapsed && Math.abs(collapsed.width - compact.width) < 1 && Math.abs(collapsed.height - compact.height) < 1,
    "The tooltip returns to its compact size");
  await timeTracking.locator('[data-tracking-day="18"][data-minutes="240"]').waitFor();
  await showTrackingMonth(timeTracking, 2);
  equal(await timeTracking.getAttribute("data-month"), `${recordYear}-02`);
  equal(await trackedDays.count(), new Date(recordYear, 2, 0).getDate());
  const calendarMonths = page.getByTestId("activity-calendar").locator(".calendar-month");
  equal(await calendarMonths.count(), 12);
  equal(await calendarMonths.nth(0).locator(`[data-day="${recordYear}-01-31"]`).count(), 1);
  equal(await calendarMonths.nth(1).locator(`[data-day="${recordYear}-02-01"]`).count(), 1);
  await calendarMonths.nth(0).locator(`[data-day="${recordYear}-01-31"]`).focus();
  await page.keyboard.press("ArrowDown");
  equal(await calendarMonths.nth(1).locator(`[data-day="${recordYear}-02-01"]`).getAttribute("aria-pressed"), "true");
  const olderDay = page.locator(`[data-day="${olderDate}"]`);
  await page.waitForFunction(key => document.querySelector(`[data-day="${key}"]`)?.getAttribute("data-count") === "2", olderDate);
  equal(await olderDay.getAttribute("data-level"), "3", "Fifty focus minutes use the 50–99 minute color range");
  await olderDay.click();
  ok(await olderDay.evaluate((cell) => {
    const style = getComputedStyle(cell);
    const filled = cell.getBoundingClientRect();
    const empty = cell.closest(".calendar-month")!.querySelector('[data-level="0"]')!.getBoundingClientRect();
    return filled.width >= 15 && filled.width === empty.width && filled.height === empty.height &&
      style.backgroundClip === "border-box" && Number.parseFloat(style.outlineOffset) <= -Number.parseFloat(style.outlineWidth);
  }), "Filled and empty cells share the same footprint, including the selection outline");
  const historySection = page.getByRole("region", { name: "History", exact: true });
  const historyHeading = historySection.getByRole("heading", { name: "History", exact: true });
  equal(await historyHeading.evaluate((heading) => heading.getBoundingClientRect().height), 29);
  const dayDetails = historySection.getByTestId("activity-day-details");
  equal(await dayDetails.evaluate((details) => getComputedStyle(details).borderTopWidth), "0px");
  await dayDetails.locator(".day-summary-metrics li").nth(0).filter({ hasText: /^50 min$/ }).waitFor();
  await dayDetails.locator(".day-summary-metrics li").nth(1).filter({ hasText: /^2 sessions$/ }).waitFor();
  ok(await dayDetails.evaluate((details) => {
    const history = details.querySelector(".day-records")!.getBoundingClientRect();
    const summary = details.querySelector(".day-summary")!.getBoundingClientRect();
    return history.right < summary.left;
  }), "The session history sits to the left of the selected day summary");
  const daySessions = dayDetails.getByRole("region", { name: "Focus sessions", exact: true }).getByRole("listitem");
  equal(await daySessions.count(), 2);
  ok(await daySessions.evaluateAll((rows) => rows.every((row) => {
    const dot = row.querySelector(".day-record-dot")!.getBoundingClientRect();
    const labelElement = row.querySelector(".day-record-label")!;
    const label = labelElement.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(labelElement);
    const divider = row.querySelector(".day-record-divider")!.getBoundingClientRect();
    const duration = row.querySelector("strong")!.getBoundingClientRect();
    return row.children.length === 4 && text.getClientRects().length === 1 && dot.width === 6 && dot.height === 6
      && dot.right < label.left && label.right < divider.left && divider.right < duration.left
      && divider.width === 16 && divider.height === 1;
  })), "A dot, an unbroken label, a divider and the duration form each row");
  for (const index of [0, 1]) {
    const entry = entries[`browser-previous-year-${index}`];
    const row = daySessions.nth(index);
    await row.getByText("Focus session", { exact: true }).waitFor();
    await row.getByText(`${entry.minutes} min`, { exact: true }).waitFor();
  }
  await olderDay.focus();
  await page.keyboard.press("ArrowDown");
  equal(await page.locator(`[data-day="${recordYear}-01-16"]`).getAttribute("aria-pressed"), "true");
  await dayDetails.getByText("No focus sessions completed on this day.", { exact: true }).waitFor();
  equal(await daySessions.count(), 0);
  await page.keyboard.press("ArrowUp");
  equal(await olderDay.getAttribute("aria-pressed"), "true");
  await page.keyboard.press("ArrowRight");
  equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true", "Calendar arrows must not change pages");
  equal(await page.locator(`[data-day="${recordYear}-01-22"]`).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("ArrowLeft");
  await page.screenshot({ path: `${output}/history-previous-year.png`, fullPage: true, animations: "disabled" });
  await showActivityYear(page, today.getFullYear());
  if (recordYear === today.getFullYear() && today.getMonth() !== 1) {
    await showTrackingMonth(timeTracking, today.getMonth() + 1);
  }
  equal(await timeTracking.getAttribute("data-month"), expectedTracking.month);
  await page.screenshot({ path: `${output}/history-desktop-light.png`, fullPage: true, animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark theme", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await ready(page);
  await verifyTrackingColors();
  const futureCells = page.getByTestId("activity-calendar").locator(".activity-cell.future");
  if (await futureCells.count()) {
    ok(await futureCells.first().evaluate((cell) => {
      const futureStyle = getComputedStyle(cell);
      const emptyStyle = getComputedStyle(cell.closest(".activity-panel")!.querySelector('.activity-legend [data-level="0"]')!);
      return futureStyle.opacity === "1" && futureStyle.borderTopColor === emptyStyle.borderTopColor &&
        futureStyle.backgroundColor === emptyStyle.backgroundColor;
    }), "Future days match the fill and border for past days without activity");
  }
  // Use the last full month in the README preview, even early in a new month.
  const previewYear = previewMonth.getFullYear();
  if (previewYear >= FIRST_ACTIVITY_YEAR) {
    if (previewYear !== today.getFullYear()) await showActivityYear(page, previewYear);
    await showTrackingMonth(timeTracking, previewMonth.getMonth() + 1);
    await timeTracking.locator(".time-tracking-bar").nth(5).waitFor();
    await focusHours.locator(".focus-hours-bar").nth(5).waitFor();
  }
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.screenshot({ path: `${output}/history-desktop-dark.png`, fullPage: true, animations: "disabled" });
  if (previewYear >= FIRST_ACTIVITY_YEAR) {
    if (previewYear !== today.getFullYear()) await showActivityYear(page, today.getFullYear());
    await showTrackingMonth(timeTracking, today.getMonth() + 1);
  }
  await showStudyPage(second, "activity");
  await second.getByRole("heading", { name: "Study activity", exact: true }).waitFor();
  await showActivityYear(second, recordYear);
  await second.waitForFunction(key => document.querySelector(`[data-day="${key}"]`)?.getAttribute("data-count") === "2", olderDate);
  await second.locator(`[data-day="${olderDate}"]`).click();
  const mobileDayDetails = second.getByTestId("activity-day-details");
  await mobileDayDetails.locator(".day-summary-metrics li").nth(0).filter({ hasText: /^50 min$/ }).waitFor();
  await mobileDayDetails.locator(".day-summary-metrics li").nth(1).filter({ hasText: /^2 sessions$/ }).waitFor();
  await second.setViewportSize({ width: 320, height: 740 });
  await verifyActivityCalendar(second, 6);
  const mobileAverage = second.getByRole("region", { name: "Focus trends", exact: true }).locator(".time-tracking-average");
  await mobileAverage.waitFor();
  equal(await mobileAverage.evaluate((curve) => getComputedStyle(curve).strokeWidth), "1px", "The average stays visible on narrow screens");
  ok(await mobileDayDetails.evaluate((details) => {
    const history = details.querySelector(".day-records")!.getBoundingClientRect();
    const summary = details.querySelector(".day-summary")!.getBoundingClientRect();
    return summary.bottom < history.top;
  }), "The selected day summary stacks above the session list on mobile");
  await second.locator(`[data-day="${fullHistoryDate}"]`).tap();
  const fullHistory = mobileDayDetails.getByRole("region", { name: "Focus sessions", exact: true }).getByRole("list");
  equal(await fullHistory.getByRole("listitem").count(), 12);
  ok(await fullHistory.evaluate((list) => {
    const bounds = list.getBoundingClientRect();
    const last = list.lastElementChild!.getBoundingClientRect();
    const text = document.createRange();
    const oneLineLabels = Array.from(list.querySelectorAll(".day-record-label")).every((label) => {
      text.selectNodeContents(label);
      return text.getClientRects().length === 1;
    });
    return oneLineLabels && list.scrollWidth <= list.clientWidth && list.scrollHeight <= list.clientHeight && last.bottom <= bounds.bottom + 1;
  }), "All session rows and their timing fit without a scrollbar at 320px");
  await showActivityYear(second, today.getFullYear());
  equal(Object.keys((await snapshot()).activity.entries).length, Object.keys(populated.activity.entries).length);
  ok(await second.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  const mobileTracking = second.getByRole("region", { name: "Focus trends", exact: true });
  const mobileTrackingDay = mobileTracking.locator(`[data-tracking-day="${expectedTracking.day}"]`);
  await mobileTrackingDay.tap();
  equal(await mobileTrackingDay.getAttribute("aria-pressed"), "true");
  await mobileTracking.locator(".time-tracking-selection").filter({ hasText: (await mobileTrackingDay.getAttribute("aria-label"))! }).waitFor();
  const mobileFocusDay = mobileTracking.locator(`[data-focus-day="${expectedTracking.day}"]`);
  await mobileFocusDay.tap();
  equal(await mobileFocusDay.getAttribute("aria-pressed"), "true");
  await second.screenshot({ path: `${output}/history-mobile-dark.png`, fullPage: true, animations: "disabled" });

  // Move an exam with a desktop drag, then assign it on the narrow second device.
  await showStudyPage(page, "planning");
  await page.getByRole("heading", { name: "Exam Session", exact: true }).waitFor();
  await page.locator('.exam-extra-zones + .study-card-note svg[data-icon="info"]').waitFor();
  equal(await page.locator('.planning-year .select-trigger svg[data-icon="calendar"]').count(), 1);
  equal(await page.getByRole("region", { name: "Unscheduled", exact: true }).locator('svg[data-icon="calendar-pending"]').count(), 1);
  deepEqual(await page.locator(".exam-extra-zones .exam-zone").evaluateAll((zones) =>
    zones.map((zone) => getComputedStyle(zone).borderTopWidth)), ["0px", "0px"]);
  ok(await page.locator(".exam-zone-header .exam-zone-icon").evaluateAll((icons) =>
    icons.length === 5 && icons.every((icon) => {
      const [containerSize, graphicSize] = icon.closest(".exam-extra-zones") ? [38, 24] : [44, 28];
      const container = icon.getBoundingClientRect();
      const graphic = icon.querySelector("svg")?.getBoundingClientRect();
      return container.width === containerSize && container.height === containerSize &&
        graphic?.width === graphicSize && graphic.height === graphicSize;
    })), "Unscheduled and Completed have 38px icons and the session icons measure 44px");
  ok(await page.locator(".planning-header").evaluate((header) => {
    const intro = header.querySelector(".planning-intro")!.getBoundingClientRect();
    const controls = header.querySelector(".planning-controls")!.getBoundingClientRect();
    return intro.right <= controls.left && Math.abs((intro.top + intro.bottom) - (controls.top + controls.bottom)) <= 2;
  }), "The Planning copy and controls share one centered row on desktop");
  await ready(page);
  const yearPicker = page.getByRole("combobox", { name: "Academic year", exact: true });
  const currentAcademicYear = (await yearPicker.textContent())?.trim() ?? "";
  const planningYear = Number(currentAcademicYear.split("–")[0]);
  ok(planningYear >= 2025);
  const workloadCard = page.getByRole("region", { name: "Session workload", exact: true });
  const workloads = workloadCard.locator(".exam-workloads");
  deepEqual(await workloads.locator("strong").allTextContents(), ["0 CFU", "0 CFU", "0 CFU"]);
  const noCreditsTags = workloads.locator('.exam-workload-status[data-workload="none"]');
  deepEqual(await noCreditsTags.allTextContents(), ["No credits", "No credits", "No credits"]);
  ok(await noCreditsTags.first().evaluate((tag) => {
    const style = getComputedStyle(tag);
    return Number.parseFloat(style.paddingInlineStart) > 0 && style.backgroundColor !== "rgba(0, 0, 0, 0)";
  }), "No credits uses the same padded tag style as the other workload levels");
  const workloadLegendToggle = workloadCard.getByRole("button", { name: "Credit ranges", exact: true });
  const workloadRanges = workloadCard.locator(".workload-legend-panel li > span:last-child");
  await workloadLegendToggle.click();
  await workloadRanges.first().waitFor();
  ok(await workloadCard.locator(".workload-footer").evaluate((footer) => {
    const note = footer.querySelector(".study-card-note")!.getBoundingClientRect();
    const toggle = footer.querySelector("button")!.getBoundingClientRect();
    const panel = footer.querySelector(".workload-legend-panel")!;
    const bounds = panel.getBoundingClientRect();
    const ranges = [...panel.querySelectorAll("li")].map((range) => range.getBoundingClientRect());
    return Math.abs(note.top - toggle.top) < 1 && note.right <= toggle.left && bounds.top >= toggle.bottom &&
      Math.abs(bounds.width - footer.getBoundingClientRect().width) < 1 && panel.scrollWidth === panel.clientWidth &&
      ranges.length === 4 && ranges.every((range) => Math.abs(range.top - ranges[0].top) < 1);
  }), "All four credit ranges fit in one full-width row beneath the note and toggle");
  deepEqual(await workloadRanges.allTextContents(), ["0 CFU", "1–15 CFU", "16–24 CFU", "25+ CFU"]);
  await workloadLegendToggle.press("Enter");
  await workloadRanges.first().waitFor({ state: "hidden" });
  const nextExamCard = page.getByRole("region", { name: "Upcoming exam", exact: true });
  await nextExamCard.getByText("No upcoming exam dates", { exact: true }).waitFor();
  ok(await workloadCard.evaluate((card) => {
    const next = document.querySelector("[aria-labelledby='upcoming-exam-title']")!.getBoundingClientRect();
    const examSession = document.querySelector(".planning-page")!.getBoundingClientRect();
    const workload = card.getBoundingClientRect();
    return workload.top >= examSession.bottom && Math.abs(workload.top - next.top) < 1 && workload.right < next.left;
  }), "The Planning summary cards share a row below Exam Session");
  const upcomingDate = await page.evaluate((serverNow) => {
    const date = new Date(serverNow);
    date.setDate(date.getDate() + 2);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }, (await snapshot()).serverNow);
  await action({ type: "exam.create", exam: {
    id: "browser-upcoming-exam", name: "Upcoming exam", academicYear: 2025, session: "summer", credits: 8, examDate: upcomingDate,
  } });
  await nextExamCard.getByText("2 days", { exact: true }).waitFor();
  await nextExamCard.locator(`time[datetime="${upcomingDate}"]`).waitFor();
  await nextExamCard.getByText("Summer session", { exact: true }).waitFor();
  await nextExamCard.getByText("8 CFU", { exact: true }).waitFor();
  equal(await nextExamCard.locator(".next-exam-meta").evaluate((meta) => getComputedStyle(meta).borderTopWidth), "0px");
  await action({ type: "exam.update", id: "browser-upcoming-exam", patch: { session: null } });
  await nextExamCard.getByText("Unscheduled", { exact: true }).waitFor();
  await yearPicker.click();
  const academicYearMenu = page.getByRole("listbox");
  await academicYearMenu.waitFor();
  await academicYearMenu.getByRole("option", { name: "2025–2026", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await academicYearMenu.waitFor({ state: "hidden" });
  await action({ type: "exam.update", id: "browser-upcoming-exam", patch: { completed: true } });
  await nextExamCard.getByText("No upcoming exam dates", { exact: true }).waitFor();
  await action({ type: "exam.delete", id: "browser-upcoming-exam" });
  const examName = "Operating Systems, Concurrent Programming and Cloud Distributed Systems Security";
  equal(examName.length, MAX_EXAM_NAME_LENGTH);
  await page.getByRole("button", { name: "Add exam", exact: true }).click();
  const editor = page.locator("dialog.exam-edit-dialog");
  await editor.locator('.exam-editor-header svg[data-icon="plus"]').waitFor();
  equal(await editor.evaluate((popup) => getComputedStyle(popup).animationName), "dialog-opening-bounce");
  await waitForEntrance(editor);
  await verifyCenteredFooterLabels(editor.locator(".exam-editor-actions"));
  equal(await editor.getByRole("switch", { name: "Exam taken", exact: true }).isChecked(), false);
  const nameField = editor.getByLabel("Exam name");
  const gradeField = editor.getByRole("textbox", { name: "Grade", exact: true });
  const gradeSlider = editor.getByRole("slider", { name: "Grade", exact: true });
  equal(await gradeSlider.count(), 0, "Free-text grades have no slider");
  ok(await gradeField.isVisible() && await gradeField.isDisabled(), "The grade field is visible and locked on a new exam");
  await nameField.focus();
  await gradeField.scrollIntoViewIfNeeded();
  const gradeBounds = await gradeField.boundingBox();
  ok(gradeBounds);
  await page.mouse.click(gradeBounds.x + gradeBounds.width / 2, gradeBounds.y + gradeBounds.height / 2);
  ok(await nameField.evaluate(input => input === document.activeElement), "Clicking the locked grade field leaves focus alone");
  await verifySwitchFeedback(editor.locator(".exam-editor-grade"));
  equal(await nameField.getAttribute("maxlength"), String(MAX_EXAM_NAME_LENGTH));
  await nameField.fill(examName);
  const creditsField = editor.getByRole("spinbutton", { name: "Credits (CFU)", exact: true });
  const addExam = editor.getByRole("button", { name: "Add exam", exact: true });
  await verifyButtonLabelHover(editor.getByRole("button", { name: "Cancel", exact: true }));
  await verifyButtonLabelHover(addExam);
  await creditsField.fill("101");
  ok(await addExam.isDisabled(), "Values above 100 cannot be saved");
  await creditsField.fill("9");
  await editor.getByRole("button", { name: "Increase credits", exact: true }).click();
  equal(await creditsField.inputValue(), "10");
  await editor.getByRole("button", { name: "Decrease credits", exact: true }).click();
  equal(await creditsField.inputValue(), "9");
  const examDate = `${planningYear + 1}-02-12`;
  const europeanDate = `12/02/${planningYear + 1}`;
  const americanDate = `02/12/${planningYear + 1}`;
  const dateOnTile = `time[datetime="${examDate}"]`;
  const examDateField = editor.getByLabel("Exam date", { exact: true });
  const examSessionField = editor.getByRole("combobox", { name: "Session", exact: true });
  equal(await examDateField.getAttribute("placeholder"), "dd/mm/yyyy");
  await examDateField.fill(`31/02/${planningYear + 1}`);
  ok(await addExam.isDisabled(), "Invalid calendar dates cannot be saved");
  await examDateField.fill(`11/02/${planningYear + 1}`);
  equal(await examSessionField.textContent(), "Winter session", "Typing a date selects its session");
  await chooseOption(page, "Session", "Unscheduled", editor);
  await page.mouse.move(0, 0);
  ok(await editor.locator(".exam-editor-icon-button").evaluateAll(async (buttons) => {
    const reference = document.querySelector(".streak-milestones-button")!;
    await Promise.all(buttons.flatMap((button) => button.getAnimations().map((animation) => animation.finished.catch(() => {}))));
    const expected = getComputedStyle(reference);
    return buttons.length === 4 && buttons.every((button) => {
      const { width, height } = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return width === 44 && height === 44 &&
        ["background-color", "border-top-color", "border-radius", "box-shadow"].every((property) =>
          style.getPropertyValue(property) === expected.getPropertyValue(property));
    });
  }), "The four exam editor buttons match the shared 44×44px secondary icon style");
  const openCalendar = editor.getByRole("button", { name: "Open calendar", exact: true });
  await verifyButtonIconHover(openCalendar);
  const calendarTriggerRadius = await cornerRadius(openCalendar);
  await openCalendar.click();
  const examCalendar = page.getByRole("dialog", { name: "Exam date", exact: true });
  equal(await cornerRadius(examCalendar), await cornerRadius(page.locator(".timer-panel")),
    "The date picker uses the Pomodoro card radius");
  equal(await cornerRadius(examCalendar.locator(".exam-calendar-days button").first()), calendarTriggerRadius,
    "Date picker buttons match the calendar trigger");
  ok(await examCalendar.evaluate((popup) => {
    const style = getComputedStyle(popup);
    const editorStyle = getComputedStyle(document.querySelector('.exam-editor[aria-labelledby="exam-editor-title"]')!);
    return ["background-color", "border-top-color", "border-radius", "color", "font-family"].every((property) =>
      style.getPropertyValue(property) === editorStyle.getPropertyValue(property));
  }), "The exam calendar shares the editor theme");
  const selectedDate = examCalendar.getByRole("button", { pressed: true });
  await selectedDate.press("ArrowRight");
  const nextDate = examCalendar.getByRole("button", { name: new RegExp(`12 February ${planningYear + 1}$`) });
  equal(await nextDate.evaluate((button) => button === document.activeElement), true);
  await page.keyboard.press("Enter");
  await page.locator("dialog.exam-date-picker").waitFor({ state: "hidden" });
  equal(await examDateField.inputValue(), europeanDate);
  equal(await examSessionField.textContent(), "Winter session", "Picking a new date updates the session");
  await openCalendar.click();
  await examCalendar.waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog.exam-date-picker").waitFor({ state: "hidden" });
  equal(await openCalendar.evaluate((button) => button === document.activeElement), true, "Closing the calendar restores focus to its trigger");
  await addExam.click();
  await editor.waitFor({ state: "hidden" });
  const unassigned = page.getByRole("region", { name: "Unscheduled", exact: true });
  const winter = page.getByRole("region", { name: "Winter session", exact: true });
  const winterTile = winter.getByRole("button", { name: examName });
  const winterDate = winterTile.locator(dateOnTile);
  await winterDate.waitFor();
  equal(await cornerRadius(page.locator(".timer-panel")), "22px");
  await verifyStudyCornerSizes(page);
  await verifyConcentricCorners(winter.locator(".exam-tiles"), ".exam-tile");
  const winterBounds = await winterTile.boundingBox();
  ok(winterBounds);
  ok(await winterTile.evaluate((card) => {
    const timeline = card.closest(".exam-timeline")!;
    const boxes = [...timeline.querySelectorAll(".exam-tiles, .exam-zone-empty")];
    const { width: cardWidth, height: cardHeight } = card.getBoundingClientRect();
    const cardList = getComputedStyle(card.closest(".exam-tiles")!);
    const rowGap = parseFloat(cardList.rowGap);
    return boxes.length === 3 && boxes.every((box) => {
      const style = getComputedStyle(box);
      const { width, height } = box.getBoundingClientRect();
      const uniformPadding = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
        .every((padding) => padding === cardList.paddingTop);
      const inlineEdges = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) +
        parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      const blockEdges = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
        parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      return uniformPadding && Math.abs(width - cardWidth - inlineEdges) < 1 &&
        Math.abs(height - 2 * cardHeight - rowGap - blockEdges) < 1;
    });
  }), "Session boxes use even padding and reserve exactly two rows at the shared exam card width");
  ok(await winterTile.evaluate((card) => {
    const timeline = card.closest(".exam-timeline")!;
    const board = timeline.closest(".planning-page")!;
    const style = getComputedStyle(board);
    const contentWidth = board.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const bounds = timeline.getBoundingClientRect();
    const [first, middle, last] = [...timeline.querySelectorAll(".exam-tiles, .exam-zone-empty")]
      .map((box) => box.getBoundingClientRect());
    const gapCenters = [[first, middle], [middle, last]].map(([left, right]) => ({
      x: (left.right + right.left) / 2,
      y: (left.top + left.bottom + right.top + right.bottom) / 4,
    }));
    const arrows = [...timeline.querySelectorAll(".exam-session-connector")].map((arrow) => arrow.getBoundingClientRect());
    return Math.abs(bounds.width - contentWidth) < 1 &&
      Math.abs(first.left - bounds.left) < 1 && Math.abs(last.right - bounds.right) < 1 &&
      Math.abs((middle.left - first.right) - (last.left - middle.right)) < 1 &&
      arrows.length === 2 && arrows.every((arrow, index) =>
        Math.abs((arrow.left + arrow.right) / 2 - gapCenters[index].x) < 1 &&
        Math.abs((arrow.top + arrow.bottom) / 2 - gapCenters[index].y) < 1);
  }), "Session boxes have equal gaps with arrows centered horizontally and vertically");
  const createdExam = (await snapshot()).exams.find((exam) => exam.name === examName);
  ok(createdExam);
  equal(createdExam.session, "winter", "The automatically selected session is saved with the exam");
  const sessionArrows = page.locator("#panel-planning .exam-session-connector");
  const sessionBoxes = page.locator("#panel-planning .exam-timeline :is(.exam-tiles, .exam-zone-empty)");
  const sessionHeights = () => sessionBoxes.evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().height));
  const initialSessionHeights = await sessionHeights();
  const originalArrowOffset = await sessionArrows.first().evaluate((arrow) => {
    const top = arrow.closest(".exam-timeline")!.getBoundingClientRect().top;
    const bounds = arrow.getBoundingClientRect();
    return (bounds.top + bounds.bottom) / 2 - top;
  });
  const temporaryWinterExams = ["browser-arrow-height-first", "browser-arrow-height-second"];
  const planningViewport = page.viewportSize()!;
  try {
    for (const id of temporaryWinterExams) {
      await action({ type: "exam.create", exam: { id, name: id, academicYear: createdExam.academicYear, session: "winter" } });
    }
    await ready(page);
    await page.waitForFunction((previousOffset) => {
      const timeline = document.querySelector("#panel-planning .exam-timeline")!;
      const [first, ...otherBoxes] = [...timeline.querySelectorAll(".exam-tiles, .exam-zone-empty")]
        .map((box) => box.getBoundingClientRect());
      const arrows = [...timeline.querySelectorAll(".exam-session-connector")].map((arrow) => arrow.getBoundingClientRect());
      const center = (first.top + first.bottom) / 2;
      return center - timeline.getBoundingClientRect().top > previousOffset + 8 &&
        otherBoxes.length === 2 && otherBoxes.every(({ top, bottom }) => Math.abs(top - first.top) < 1 && Math.abs(bottom - first.bottom) < 1) &&
        arrows.length === 2 && arrows.every(({ top, bottom }) => Math.abs((top + bottom) / 2 - center) < 1);
    }, originalArrowOffset, { timeout: 5000 });
    await page.setViewportSize({ ...planningViewport, width: 390 });
    const stackedHeights = await sessionHeights();
    ok(stackedHeights.length === 3 && stackedHeights[0] > initialSessionHeights[0] &&
      stackedHeights.every((height) => Math.abs(height - stackedHeights[0]) < 1),
    "Stacked session boxes grow to the height of the fullest session");
  } finally {
    await page.setViewportSize(planningViewport);
    for (const id of temporaryWinterExams) await action({ type: "exam.delete", id });
  }
  await ready(page);
  deepEqual(await sessionHeights(), initialSessionHeights, "All session boxes shrink when the extra exams are removed");
  await action({ type: "exam.update", id: createdExam.id, patch: { examDate: null } });
  await winterDate.waitFor({ state: "detached" });
  const undatedWinterBounds = await winterTile.boundingBox();
  ok(undatedWinterBounds && Math.abs(undatedWinterBounds.height - winterBounds.height) < 1,
    "Removing a date keeps the exam card at the same height");
  ok(await winterTile.evaluate((card) => {
    const bounds = card.getBoundingClientRect();
    const title = card.querySelector(".exam-tile-title")!.getBoundingClientRect();
    const credits = card.querySelector(".exam-tile-credits")!.getBoundingClientRect();
    return Math.abs((title.top + credits.bottom) / 2 - (bounds.top + bounds.bottom) / 2) < 1;
  }), "The name and credits are vertically centered on an undated card");
  await action({ type: "exam.update", id: createdExam.id, patch: { session: null, examDate: createdExam.examDate } });
  const unscheduledTile = unassigned.getByRole("button", { name: examName });
  const unscheduledBounds = await unscheduledTile.boundingBox();
  ok(unscheduledBounds && Math.abs(unscheduledBounds.width - winterBounds.width) < 1,
    "Unscheduled and Winter use the same card width");
  await verifyConcentricCorners(unassigned.locator(".exam-tiles"), ".exam-tile");
  ok(await unscheduledTile.evaluate((tile) => {
    const card = tile.getBoundingClientRect();
    const container = tile.closest(".exam-tiles")!;
    const list = container.getBoundingClientRect();
    const style = getComputedStyle(container);
    const blockEdges = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
      parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    const zone = tile.closest(".exam-zone")!.getBoundingClientRect();
    const completed = document.querySelector('[data-exam-zone="completed"]')!.getBoundingClientRect();
    return Math.abs(list.width - zone.width) < 1 && Math.abs(list.right - completed.right) < 1 &&
      Math.abs(list.height - card.height - blockEdges) < 1 && style.columnGap === "10px";
  }), "Unscheduled fits a single card and keeps the full drop zone");
  await dropExam(page, unscheduledTile, winter.getByText("No exams planned", { exact: true }), winter);
  await winterTile.getByText("9 CFU", { exact: true }).waitFor();
  await winterDate.filter({ hasText: europeanDate }).waitFor();
  const winterTotals = winter.getByTestId("exam-zone-totals");
  await winterTotals.getByText("1 exam", { exact: true }).waitFor();
  await winterTotals.getByText("9 CFU", { exact: true }).waitFor();
  equal(await unassigned.getByRole("button").count(), 0);
  await workloadCard.locator(".exam-workloads").getByText("Light", { exact: true }).waitFor();
  await ready(page);
  await action({ type: "exam.create", exam: { id: "browser-extra-exam", name: "Algorithms", academicYear: planningYear, session: "winter", credits: 16 } });
  await winterTotals.getByText("2 exams", { exact: true }).waitFor();
  deepEqual(await winterTotals.locator("span").allTextContents(), ["2 exams", "25 CFU"], "Winter combines the two exams’ credits");
  const winterNeighbour = winter.getByRole("button", { name: /Algorithms/ });
  ok(await winter.locator(".exam-tile").evaluateAll((cards) => {
    const titles = cards.map((card) => card.querySelector(".exam-tile-title")!);
    const lines = titles.map((title) => title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight));
    const heights = cards.map((card) => card.getBoundingClientRect().height);
    return heights.length === 2 && Math.abs(heights[0] - heights[1]) < 1 &&
      Math.abs(Math.max(...lines) - 2) < 0.1 && Math.abs(Math.min(...lines) - 1) < 0.1;
  }), "Single-line and two-line exam names produce equal-height cards");
  equal(await winterTile.locator(".exam-tile-title").getAttribute("title"), examName, "The card exposes the full exam name");
  await winterNeighbour.evaluate((button) => {
    const row = button.parentElement!;
    const observer = new MutationObserver(() => {
      const sliding = row.getAnimations().some(({ effect }) => {
        const frames = (effect as KeyframeEffect | null)?.getKeyframes();
        return frames?.[0].transform?.toString().startsWith("translate(") && frames.at(-1)?.transform === "none";
      });
      if (sliding) {
        row.dataset.testedFlip = "true";
        observer.disconnect();
      }
    });
    observer.observe(row.closest(".exam-tiles")!, { childList: true });
  });
  const summer = page.getByRole("region", { name: "Summer session", exact: true });
  const summerTarget = summer.getByText("No exams planned", { exact: true });
  await startExamDrag(page, winterTile, summerTarget);
  const summerBounds = await verifySlowExamDrop(page, createdExam.id, "winter", "summer");
  const summerTile = summer.getByRole("button", { name: examName });
  ok(summerBounds && Math.abs(summerBounds.width - winterBounds.width) < 1, "Summer and Winter use the same card width");
  await winterNeighbour.locator("..").and(page.locator('[data-tested-flip="true"]')).waitFor();
  await winterNeighbour.locator("..").evaluate((row) => row.removeAttribute("data-tested-flip"));

  const savedBeforeFailure = await snapshot();
  let rejectDropSave!: () => void;
  const failedDropGate = new Promise<void>((resolve) => { rejectDropSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await failedDropGate;
    await route.fulfill({ status: 409, json: { state: savedBeforeFailure } });
  }, { times: 1 });
  try {
    await dropExam(page, summerTile, winterNeighbour, winter);
    await winterTile.waitFor();
  } finally {
    rejectDropSave();
  }
  await page.getByTestId("sync-status").and(page.locator('[data-sync-state="conflict"]')).waitFor();
  await summerTile.and(page.locator("button:not(:disabled)")).waitFor();
  await winterTile.waitFor({ state: "detached" });
  await waitForEntrance(winterNeighbour.locator(".."));
  await dropExam(page, summerTile, winterNeighbour, winter);
  await winterTile.waitFor();
  await ready(page);
  equal((await snapshot()).exams.find(({ id }) => id === createdExam.id)?.session, "winter", "Retrying the rejected drop saves the move");
  deepEqual(await winterTotals.locator("span").allTextContents(), ["2 exams", "25 CFU"], "The confirmed retry restores both exams and their credits");
  const winterWorkload = workloadCard.locator(".exam-workloads > div").filter({ hasText: "Winter session" });
  await winterWorkload.getByText("Heavy", { exact: true }).waitFor();
  const winterMonthsLabel = "Edit months for Winter session";
  equal(await winter.getByRole("button", { name: winterMonthsLabel, exact: true }).count(), 0);
  await showStudyPage(page, "settings");
  const examPeriods = page.getByRole("region", { name: "Exam periods", exact: true });
  await examPeriods.getByRole("button", { name: winterMonthsLabel, exact: true }).click();
  const monthsEditor = page.getByRole("dialog", { name: "Winter session", exact: true });
  await monthsEditor.getByRole("checkbox", { name: "December", exact: true }).check();
  await monthsEditor.getByRole("button", { name: "Save months", exact: true }).click();
  await page.locator("dialog.session-month-editor").waitFor({ state: "hidden" });
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  await chooseOption(page, "Credit system", "CATS");
  await chooseOption(page, "Grade system", "Out of 30");
  await chooseOption(page, "Date format", "American (mm/dd/yyyy)");
  await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
  await ready(page);
  equal((await snapshot()).preferences.gradeSystem, "outOf30");
  await showStudyPage(page, "planning");
  await workloadCard.getByText("Workload estimates are based on planned credits", { exact: true }).waitFor();
  await winterWorkload.getByText("25 CATS", { exact: true }).waitFor();
  await winterWorkload.getByText("Light", { exact: true }).waitFor();
  await workloadLegendToggle.click();
  await workloadRanges.first().waitFor();
  deepEqual(await workloadRanges.allTextContents(), ["0 CATS", "1–30 CATS", "31–48 CATS", "49+ CATS"]);
  await workloadLegendToggle.press("Enter");
  await winter.getByText("Dec–Feb", { exact: true }).waitFor();
  await winterTotals.getByText("25 CATS", { exact: true }).waitFor();
  await winterDate.filter({ hasText: americanDate }).waitFor();
  await page.mouse.move(0, 0);
  ok(await winterTile.evaluate(async (tile) => {
    await Promise.all(tile.getAnimations().map((animation) => animation.finished.catch(() => {})));
    const tileStyle = getComputedStyle(tile);
    const cycleStyle = getComputedStyle(document.querySelector(".cycle-panel")!);
    return ["background-color", "background-image", "border-top-color", "box-shadow", "color"].every((property) =>
      tileStyle.getPropertyValue(property) === cycleStyle.getPropertyValue(property));
  }), "The exam card and Current cycle share the secondary card theme");
  await page.screenshot({ path: `${output}/planning-desktop-dark.png`, fullPage: true, animations: "disabled" });

  await chooseOption(page, "Academic year", `${planningYear + 1}–${planningYear + 2}`);
  equal(await winter.getByRole("button", { name: examName }).count(), 0);
  await winterTotals.getByText("0 CATS", { exact: true }).waitFor();
  await chooseOption(page, "Academic year", currentAcademicYear);
  await showStudyPage(second, "settings");
  const mobileExamPeriods = second.getByRole("region", { name: "Exam periods", exact: true });
  await mobileExamPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  await mobileExamPeriods.getByRole("button", { name: winterMonthsLabel, exact: true }).tap();
  const mobileMonths = second.getByRole("dialog", { name: "Winter session", exact: true });
  equal(await mobileMonths.getByRole("checkbox", { name: "December", exact: true }).isChecked(), true);
  await mobileMonths.getByRole("button", { name: "Cancel", exact: true }).tap();
  await showStudyPage(second, "planning");
  await chooseOption(second, "Academic year", currentAcademicYear);
  const mobileWinter = second.getByRole("region", { name: "Winter session", exact: true });
  await mobileWinter.getByText("Dec–Feb", { exact: true }).waitFor();
  const sharedTile = mobileWinter.getByRole("button", { name: examName });
  await sharedTile.locator(dateOnTile).filter({ hasText: americanDate }).waitFor();
  await verifyConcentricCorners(mobileWinter.locator(".exam-tiles"), ".exam-tile");
  const mobileWinterBounds = await sharedTile.boundingBox();
  ok(mobileWinterBounds);
  ok(await sharedTile.evaluate((tile) => tile.scrollWidth <= tile.clientWidth && tile.scrollHeight <= tile.clientHeight),
    "An exam tile with a long name fits on a narrow phone");
  await sharedTile.tap();
  const mobileEditor = second.locator("dialog.exam-edit-dialog");
  const mobileDateField = mobileEditor.getByLabel("Exam date", { exact: true });
  equal(await mobileDateField.inputValue(), americanDate);
  await mobileEditor.getByRole("button", { name: "Open calendar", exact: true }).tap();
  const mobileCalendar = second.getByRole("dialog", { name: "Exam date", exact: true });
  ok(await mobileCalendar.locator(".exam-calendar-days > button").evaluateAll((buttons) => buttons.every((button) => {
    const { left, right, width, height } = button.getBoundingClientRect();
    return left >= 0 && right <= document.documentElement.clientWidth && width >= 24 && height >= 44;
  })), "All exam calendar days fit and have room to tap on the narrow phone");
  const yearField = mobileCalendar.getByRole("spinbutton", { name: "Year", exact: true });
  await yearField.fill(String(planningYear + 2));
  await chooseOption(second, "Month", "March", mobileCalendar);
  await mobileCalendar.getByRole("button", { name: new RegExp(`12 March ${planningYear + 2}$`) }).tap();
  await second.locator("dialog.exam-date-picker").waitFor({ state: "hidden" });
  equal(await mobileDateField.inputValue(), `03/12/${planningYear + 2}`);
  await chooseOption(second, "Session", "Resit session", mobileEditor);
  await mobileDateField.fill(`12/12/${planningYear}`);
  equal(await mobileEditor.getByRole("combobox", { name: "Session", exact: true }).textContent(), "Winter session",
    "Automatic assignment uses December after it is added to the winter period");
  await mobileDateField.fill(americanDate);
  await chooseOption(second, "Session", "Resit session", mobileEditor);
  await mobileEditor.locator('.select-trigger svg[data-icon="lifebuoy"]').waitFor();
  await mobileEditor.getByRole("spinbutton", { name: "Credits (CATS)", exact: true }).fill("100");
  ok(await mobileEditor.getByRole("button", { name: "Increase credits", exact: true }).isDisabled());
  await mobileEditor.getByRole("button", { name: "Save exam", exact: true }).tap();
  await mobileEditor.waitFor({ state: "hidden" });
  const mobileWorkloadLegend = second.getByRole("button", { name: "Credit ranges", exact: true });
  await mobileWorkloadLegend.tap();
  ok(await second.locator(".workload-legend-panel").evaluate((panel) => {
    const ranges = [...panel.querySelectorAll("li")].map((range) => range.getBoundingClientRect());
    return ranges.length === 4 && ranges.every((range) => Math.abs(range.top - ranges[0].top) < 1) &&
      panel.scrollWidth > panel.clientWidth && getComputedStyle(panel).overflowX === "auto";
  }), "Narrow phones can scroll the single credit range row within the legend");
  await mobileWorkloadLegend.tap();
  ok(await second.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "Planning fits at 320px");
  await second.screenshot({ path: `${output}/planning-mobile-dark.png`, fullPage: true, animations: "disabled" });
  const resit = page.getByRole("region", { name: "Resit session", exact: true });
  const resitTotals = resit.getByTestId("exam-zone-totals");
  const resitTile = resit.getByRole("button", { name: examName });
  await resitTile.getByText("100 CATS", { exact: true }).waitFor();
  const resitBounds = await resitTile.boundingBox();
  ok(resitBounds && Math.abs(resitBounds.width - winterBounds.width) < 1, "Resit and Winter use the same card width");
  const bookEmblem = await resitTile.locator(".exam-tile-emblem").boundingBox();
  ok(bookEmblem && bookEmblem.width === 38 && bookEmblem.height === 38, "The book uses the larger circular emblem");
  const resitDivider = await resitTile.locator(".exam-tile-actions").boundingBox();
  equal(resitDivider?.height, 60, "The divider spans 60px for the edit and drag icons");
  await workloadCard.locator('.exam-workloads [data-workload="heavy"]').filter({ hasText: /^Heavy$/ }).waitFor();
  await winterTotals.getByText("16 CATS", { exact: true }).waitFor();
  const completedExams = page.getByRole("region", { name: "Completed", exact: true });
  const emptyCompleted = completedExams.getByText("No completed exams", { exact: true });
  await ready(page);
  equal(await emptyCompleted.evaluate((box) => getComputedStyle(box).borderTopStyle), "solid", "Completed has a solid border at rest");
  await startExamDrag(page, resitTile, emptyCompleted);
  try {
    equal(await completedExams.getAttribute("data-drop-ready"), "false", "Dragging cannot save a passing result");
    equal(await emptyCompleted.evaluate((box) => getComputedStyle(box).borderTopStyle), "solid", "An invalid destination stays solid during a drag");
  } finally {
    await page.mouse.up();
  }
  await page.locator(".exam-drag-preview").waitFor({ state: "detached" });
  await resitTile.click();
  await waitForEntrance(editor);
  await editor.getByRole("switch", { name: "Exam taken", exact: true }).click();
  const ungradedPass = editor.getByRole("switch", { name: "Passed without a grade", exact: true });
  await ungradedPass.click();
  await editor.getByRole("button", { name: "Save exam", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  const completedTile = completedExams.getByRole("button", { name: examName });
  await completedTile.locator(dateOnTile).waitFor();
  await ready(page);
  equal((await snapshot()).exams.find(({ id }) => id === createdExam.id)?.completed, true, "Saving the result moves the exam to Completed");
  const completedTotals = completedExams.getByTestId("exam-zone-totals").locator("span");
  deepEqual(await completedTotals.allTextContents(), ["1 exam", "100 CATS"], "Completed includes the exam’s credits");
  const completedToggle = completedExams.getByRole("button", { name: "Completed", exact: true });
  const completedContent = completedExams.locator("#exam-zone-completed-content");
  const expandedHeight = await completedContent.evaluate((content) => content.getBoundingClientRect().height);
  await completedToggle.click();
  equal(await completedToggle.getAttribute("aria-expanded"), "false");
  await completedTile.waitFor({ state: "hidden" });
  await completedContent.waitFor({ state: "hidden" });
  equal(await completedContent.evaluate((content) => content.getBoundingClientRect().height), 0);
  deepEqual(await completedTotals.allTextContents(), ["1 exam", "100 CATS"], "Collapsing Completed keeps its totals visible");
  await completedToggle.press("Enter");
  equal(await completedToggle.getAttribute("aria-expanded"), "true");
  await waitForEntrance(completedContent);
  ok(Math.abs(await completedContent.evaluate((content) => content.getBoundingClientRect().height) - expandedHeight) < 1,
    "The expanded section fits its exam cards");
  await completedTile.waitFor();
  const completedActions = completedTile.locator(".exam-tile-actions");
  equal(await completedActions.locator(".exam-tile-grip").count(), 0);
  equal((await completedActions.boundingBox())?.height, resitDivider?.height, "The divider keeps its height with only the edit icon");
  const [completedBounds, checkEmblem] = await Promise.all([
    completedTile.boundingBox(), completedTile.locator(".exam-tile-emblem").boundingBox(),
  ]);
  ok(completedBounds && Math.abs(completedBounds.width - winterBounds.width) < 1, "Completed and Winter use the same card width");
  await verifyConcentricCorners(completedContent.locator(".exam-tiles"), ".exam-tile");
  ok(checkEmblem && checkEmblem.width === bookEmblem.width && checkEmblem.height === bookEmblem.height,
    "The checkmark and book share the same emblem dimensions");
  const gradeOnTile = ":scope > .exam-tile-grade";
  await resitTotals.getByText("0 exams", { exact: true }).waitFor();
  const resitWorkload = workloads.locator(":scope > div").filter({ hasText: "Resit session" });
  await resitWorkload.getByText("0 CATS", { exact: true }).waitFor();
  await resitWorkload.getByText("No credits", { exact: true }).waitFor();
  await page.mouse.move(0, 0);
  await completedTile.press("Enter");
  await waitForEntrance(editor);
  equal(await ungradedPass.isChecked(), true, "The editor restores a saved pass without a grade");
  await ungradedPass.click();
  const saveGradedExam = editor.getByRole("button", { name: "Save exam", exact: true });
  ok(await saveGradedExam.isDisabled(), "Switching back to a graded exam requires a score");
  equal(await gradeField.getAttribute("placeholder"), "e.g. 28");
  equal(await gradeSlider.getAttribute("min"), "0");
  equal(await gradeSlider.getAttribute("aria-valuetext"), "Choose a grade");
  await gradeSlider.press("Home");
  equal(await gradeField.inputValue(), "0/30", "The lowest score can be explicitly selected from an empty draft");
  ok(await saveGradedExam.isEnabled());
  await gradeField.fill("");
  ok(await saveGradedExam.isDisabled(), "Clearing a score keeps the graded result unsaved");
  equal(await editor.locator(".exam-grade-range-endpoints").count(), 0, "The slider has no visible endpoint labels");
  const gradeTicks = editor.locator(".exam-grade-range-ticks > span");
  equal(await gradeTicks.count(), 31, "Each score has one position on the slider");
  ok(await gradeTicks.evaluateAll((ticks) => ticks.every((tick, index) =>
    getComputedStyle(tick).visibility === (index === 0 || index === ticks.length - 1 ? "hidden" : "visible"))),
  "The shared slider shows only ticks between its endpoints");
  await gradeSlider.scrollIntoViewIfNeeded();
  const [fieldBounds, sliderBounds, trackBounds] = await Promise.all([
    gradeField.boundingBox(), gradeSlider.boundingBox(), editor.locator(".exam-grade-range-visual").boundingBox(),
  ]);
  ok(fieldBounds && sliderBounds && trackBounds);
  ok(fieldBounds.x + fieldBounds.width <= sliderBounds.x &&
    Math.abs(fieldBounds.y + fieldBounds.height / 2 - sliderBounds.y - sliderBounds.height / 2) < 2,
    "The grade field is centered beside the slider");
  const sliderMidY = sliderBounds.y + sliderBounds.height / 2;
  const previewX = trackBounds.x + trackBounds.width * 20 / 30;
  const hoverTooltip = editor.locator(".exam-grade-range-preview");
  await editor.evaluate((dialog) => {
    dialog.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent)) return;
      const { target } = event;
      if (event.propertyName === "opacity" && target instanceof HTMLElement && target.matches(".exam-grade-range-preview") &&
        dialog.querySelector(".exam-grade-range input:hover:not(:active)")) {
        target.dataset.testedFadeIn = "true";
      }
    });
  });
  await page.mouse.move(previewX, sliderMidY);
  await waitForEntrance(hoverTooltip.and(page.locator("[data-tested-fade-in]")).filter({ hasText: /^20\/30$/ }));
  equal(await gradeField.inputValue(), "", "Previewing a score leaves the exam grade unchanged");
  const previewBounds = await hoverTooltip.boundingBox();
  ok(previewBounds && previewBounds.y + previewBounds.height < sliderMidY &&
    Math.abs(previewBounds.x + previewBounds.width / 2 - previewX) < 2, "The preview appears above the hovered score");
  await page.mouse.click(previewX, sliderMidY);
  equal(await gradeField.inputValue(), "20/30", "Clicking the track selects the previewed grade");
  await hoverTooltip.evaluate((tooltip) => {
    const slider = tooltip.closest(".exam-grade-range")?.querySelector("input");
    tooltip.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent)) return;
      if (event.propertyName === "left" || event.propertyName === "inset-inline-start") {
        tooltip.setAttribute("data-tested-glide", "true");
      }
      if (event.propertyName === "opacity" && !slider?.matches(":hover") && getComputedStyle(tooltip).visibility === "visible") {
        tooltip.setAttribute("data-tested-fade", "true");
      }
    });
  });
  await page.mouse.move(trackBounds.x + trackBounds.width * 12 / 30, sliderMidY);
  await waitForEntrance(hoverTooltip.and(page.locator("[data-tested-glide]")).filter({ hasText: /^12\/30$/ }));
  equal(await gradeField.inputValue(), "20/30", "Gliding to a new preview keeps the selected grade");
  await gradeSlider.press("Home");
  await page.mouse.move(fieldBounds.x + fieldBounds.width / 2, sliderMidY);
  await hoverTooltip.and(page.locator("[data-tested-fade]")).waitFor({ state: "attached" });
  await hoverTooltip.waitFor({ state: "hidden" });

  const gradeTooltip = editor.locator(".exam-grade-range-thumb .exam-grade-range-tooltip");
  await gradeTooltip.waitFor({ state: "hidden" });
  const dragX = sliderBounds.x + sliderBounds.width * .65;
  await page.mouse.move(sliderBounds.x + 10, sliderMidY);
  await page.mouse.down();
  await page.mouse.move(trackBounds.x + trackBounds.width * 12 / 30, sliderMidY, { steps: 4 });
  equal(await gradeField.inputValue(), "12/30", "The drag can select a retake grade");
  const boundsAtRetakeGrade = await gradeSlider.boundingBox();
  ok(boundsAtRetakeGrade && Math.abs(boundsAtRetakeGrade.y - sliderBounds.y) < 1,
    "The grade slider stays in place when dragging across the retake threshold");
  await page.mouse.move(dragX, sliderMidY, { steps: 8 });
  await gradeTooltip.waitFor();
  await hoverTooltip.waitFor({ state: "hidden" });
  await editor.locator(".exam-grade-range-thumb").evaluate(async (thumb) => {
    await Promise.all(thumb.getAnimations().map((animation) => animation.finished.catch(() => {})));
  });
  const tipBounds = await gradeTooltip.boundingBox();
  const selectedTick = await gradeTicks.nth(Number(await gradeSlider.inputValue())).boundingBox();
  ok(tipBounds && selectedTick && tipBounds.y + tipBounds.height < sliderMidY &&
    Math.abs(tipBounds.x + tipBounds.width / 2 - dragX) < 12,
    "The grade tooltip follows the thumb above the track");
  ok(Math.abs(tipBounds.x + tipBounds.width / 2 - selectedTick.x - selectedTick.width / 2) < 1,
    "The thumb settles at the tick for the selected grade");
  equal(await gradeTooltip.textContent(), await gradeField.inputValue());
  await page.mouse.up();
  await gradeTooltip.waitFor({ state: "hidden" });
  await gradeField.fill("31");
  ok(await saveGradedExam.isDisabled(), "Grades outside the selected scale cannot be saved");
  await gradeSlider.press("ArrowRight");
  equal(await gradeField.inputValue(), "1/30", "Using the slider replaces an invalid grade");
  await gradeSlider.press("End");
  equal(await gradeField.inputValue(), "30/30");
  await gradeField.press("l");
  equal(await gradeField.inputValue(), "30/30", "An alphabetic keystroke cannot edit a numeric grade");
  await gradeField.fill("3B0");
  equal(await gradeField.inputValue(), "30/30", "A mixed insertion cannot change a numeric grade");
  const honours = editor.getByRole("switch", { name: "With honours!", exact: true });
  const honoursControl = editor.locator(".exam-editor-honours");
  const readHonoursTiming = () => honoursControl.evaluate((element) => {
    const firstLetter = getComputedStyle(element.querySelector(".exam-editor-honours-letter:first-child")!);
    const lastLetter = getComputedStyle(element.querySelector(".exam-editor-honours-letter:last-child")!);
    const toggle = getComputedStyle(element.querySelector(".exam-editor-honours-switch")!);
    return {
      firstLetterStart: parseFloat(firstLetter.transitionDelay),
      lastLetterStart: parseFloat(lastLetter.transitionDelay),
      letterDuration: parseFloat(lastLetter.transitionDuration),
      toggleStart: parseFloat(toggle.transitionDelay),
      toggleDuration: parseFloat(toggle.transitionDuration),
    };
  });
  const revealTiming = await readHonoursTiming();
  ok(revealTiming.lastLetterStart > revealTiming.firstLetterStart &&
    Math.abs(revealTiming.toggleStart - revealTiming.lastLetterStart - revealTiming.letterDuration) < .001,
    "The honours switch appears after the last letter settles");
  await honours.waitFor();
  await editor.locator("#exam-editor-honours-label").click();
  ok(await honours.isChecked(), "The animated label toggles the honours switch");
  const editorBeforeSave = await editor.boundingBox();
  const examGradePaint = () => editor.evaluate((popup) => ({
    fieldsOpacity: getComputedStyle(popup.querySelector("fieldset")!).opacity,
    gradeFill: getComputedStyle(popup.querySelector("#exam-editor-grade-input")!).backgroundColor,
    sliderOpacity: getComputedStyle(popup.querySelector(".exam-grade-range-visual")!).opacity,
  }));
  const gradeBeforeSave = await examGradePaint();
  let releaseGradeSave!: () => void;
  const gradeSaveGate = new Promise<void>((resolve) => { releaseGradeSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await gradeSaveGate;
    await route.continue();
  }, { times: 1 });
  try {
    await saveGradedExam.click();
    await editor.locator(".save-button:is(:disabled, [aria-disabled='true'])").waitFor();
    equal(await editor.locator(".exam-editor-status").textContent(), "", "The exam popup has no saving message");
    deepEqual(await editor.boundingBox(), editorBeforeSave, "Saving honours keeps the exam editor in place");
    deepEqual(await examGradePaint(), gradeBeforeSave, "Saving honours keeps the form and grade controls from flashing");
  } finally {
    releaseGradeSave();
  }
  await editor.waitFor({ state: "hidden" });
  const honoursEmblem = completedTile.locator(gradeOnTile);
  await honoursEmblem.getByText("30L", { exact: true }).waitFor();
  ok(await honoursEmblem.evaluate((emblem) => {
    const { width, height } = emblem.getBoundingClientRect();
    return emblem.hasAttribute("data-honours") && width === 38 && height === 38 &&
      getComputedStyle(emblem, "::after").clipPath.startsWith("polygon(");
  }), "The 30L medallion adds a distinctive star without changing size");
  await completedTile.hover();
  deepEqual(await honoursEmblem.evaluate((emblem) => {
    const star = getComputedStyle(emblem, "::after");
    return [star.animationName, star.animationDuration, star.animationTimingFunction, star.animationIterationCount, star.animationPlayState];
  }), ["exam-honours-sparkle", "1.1s", "ease-in-out", "infinite", "running"], "The 30L star loops gently while hovering the exam card");
  await page.mouse.move(0, 0);
  deepEqual(await honoursEmblem.evaluate((emblem) => {
    const star = getComputedStyle(emblem, "::after");
    return [star.animationPlayState, star.transitionProperty, star.transitionDuration, star.transitionTimingFunction];
  }), ["paused", "--honours-star-motion", "0.36s", "ease-in-out"], "Leaving the card pauses the wiggle and eases the star back to rest");
  await completedTile.click();
  equal(await gradeField.inputValue(), "30/30");
  await honours.waitFor();
  equal(await honours.isChecked(), true);
  await gradeField.fill("28");
  await gradeField.press("Tab");
  equal(await gradeField.inputValue(), "28/30", "A manually entered grade shows the full scale after editing");
  equal(await gradeSlider.inputValue(), "28", "Typing updates the slider position");
  const hideTiming = await readHonoursTiming();
  ok(hideTiming.toggleStart === 0 && hideTiming.firstLetterStart > hideTiming.lastLetterStart &&
    Math.abs(hideTiming.lastLetterStart - hideTiming.toggleDuration) < .001,
    "The honours switch fades before the letters lower from right to left");
  await honours.waitFor({ state: "hidden" });
  await honoursControl.waitFor({ state: "hidden" });
  await saveGradedExam.click();
  await editor.waitFor({ state: "hidden" });
  await completedTile.locator(gradeOnTile).getByText("28", { exact: true }).waitFor();
  await action({ type: "preferences", patch: { gradeSystem: "letter" } });
  await ready(page);
  await completedTile.click();
  equal(await gradeField.inputValue(), "28/30", "Changing grade systems preserves an existing grade");
  await gradeSlider.press("End");
  equal(await gradeField.inputValue(), "A+");
  await gradeField.fill("B+");
  await gradeField.press("2");
  equal(await gradeField.inputValue(), "B+", "A digit cannot edit a letter grade");
  await gradeSlider.press("Home");
  equal(await gradeField.inputValue(), "F-", "The slider starts at the lowest letter grade");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await action({ type: "preferences", patch: { gradeSystem: "outOf30" } });
  await page.reload();
  await ready(page);
  equal(new URL(page.url()).hash, "#planning");
  await completedTile.locator(dateOnTile).waitFor();
  await completedTile.locator(gradeOnTile).getByText("28", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Dyntick, go to dashboard", exact: true }).click();
  await page.getByRole("tab", { name: "Dashboard", exact: true, selected: true }).waitFor();
  equal(await page.getByTestId("dashboard-completed").textContent(), "1");
  equal(await page.getByTestId("dashboard-average").textContent(), "28/30");
  equal(await page.getByTestId("dashboard-weighted-average").textContent(), "28/30");
  await page.getByTestId("dashboard-graduation-base").getByText("102.67/110", { exact: true }).waitFor();
  const gradeTrend = page.getByRole("region", { name: "Grade trend", exact: true });
  await gradeTrend.locator(".study-card-note").getByText("Add another exam date to compare.").waitFor();
  const roadmap = page.getByRole("region", { name: "Exam calendar", exact: true });
  const examMonthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${examDate}T00:00:00Z`));
  const currentCalendarDate = await roadmap.locator("td[data-today] time").getAttribute("datetime");
  ok(currentCalendarDate);
  const [calendarYear, calendarMonth] = currentCalendarDate.split("-").map(Number);
  const [examYear, examMonth] = examDate.split("-").map(Number);
  const monthOffset = (examYear - calendarYear) * 12 + examMonth - calendarMonth;
  const monthArrow = roadmap.getByRole("button", { name: monthOffset < 0 ? "Previous month" : "Next month", exact: true });
  for (let step = 0; step < Math.abs(monthOffset); step++) await monthArrow.click();
  const roadmapMonth = roadmap.locator(".calendar-navigation-text");
  await roadmapMonth.filter({ hasText: examMonthLabel }).waitFor();
  equal(await roadmapMonth.textContent(), examMonthLabel);
  equal(await roadmap.getByRole("combobox").count(), 0);
  await roadmap.getByText("Exams come from the Planning tab. Add a date to show an exam on the calendar.", { exact: true }).waitFor();
  const roadmapDay = roadmap.getByRole("table").getByRole("button", { name: /· 1 exam$/ });
  const agenda = roadmap.getByRole("region", { name: "Monthly agenda", exact: true });
  await agenda.getByText(examName, { exact: true }).waitFor();
  await agenda.getByText("Completed", { exact: true }).waitFor();
  equal(await agenda.locator(`time[datetime="${examDate}"]`).textContent(), americanDate);
  const badgeColors = (day: Locator) => day.locator(".exam-roadmap-day-count").evaluate((badge) => {
    const { color, backgroundColor } = getComputedStyle(badge);
    return { color, backgroundColor };
  });
  const completedBadgeColors = await badgeColors(roadmapDay);
  const agendaDate = roadmap.locator(".exam-roadmap-dates > li").filter({ has: page.locator(`time[datetime="${examDate}"]`) });
  equal(await agendaDate.evaluate((item) => getComputedStyle(item, "::before").content), '""', "The monthly agenda has a date marker");
  const emptyDate = `${examDate.slice(0, 7)}-11`;
  const emptyDay = roadmap.locator(`button[data-date="${emptyDate}"]`);
  await page.mouse.move(0, 0);
  const daySurface = (locator: Locator) => locator.evaluate(async (button) => {
    await Promise.allSettled(button.getAnimations().map((animation) => animation.finished));
    return getComputedStyle(button).backgroundColor;
  });
  equal(await daySurface(roadmapDay), await daySurface(emptyDay), "Dates with and without exams share a background");
  await roadmapDay.click();
  equal(await roadmapDay.getAttribute("aria-pressed"), "true");
  ok(await agendaDate.evaluate((item) => getComputedStyle(item).paddingInlineStart === "0px" &&
    ["none", "normal"].includes(getComputedStyle(item, "::before").content)), "The day view has no date marker or indent");
  ok(await roadmapDay.evaluate((button) => {
    const cell = getComputedStyle(button.parentElement!);
    return cell.backgroundColor === "rgba(0, 0, 0, 0)" && cell.outlineStyle === "none" &&
      getComputedStyle(button).borderRadius === "12px";
  }), "The rounded date button owns the selected surface");
  const showWholeMonth = roadmap.getByRole("button", { name: "Show whole month", exact: true });
  ok(await showWholeMonth.evaluate((button) => {
    const heading = button.parentElement!.querySelector("h3")!.getBoundingClientRect();
    const bounds = button.getBoundingClientRect();
    return bounds.top > heading.bottom && Math.abs(heading.left - bounds.left) < 1;
  }), "The month control has its own row below the selected date");
  ok(await showWholeMonth.evaluate((button) => {
    const today = button.closest(".exam-roadmap")!.querySelector(".exam-roadmap-today")!;
    const style = getComputedStyle(button);
    const todayStyle = getComputedStyle(today);
    return Math.abs(button.getBoundingClientRect().height - 44) < 1 &&
      ["background-color", "border-color", "border-radius", "box-shadow", "font-size"].every((property) =>
        style.getPropertyValue(property) === todayStyle.getPropertyValue(property));
  }), "The month control has the same 44px secondary button style as Today");
  const dayNote = roadmap.getByRole("textbox", { name: "Day notes", exact: true });
  equal(await dayNote.getAttribute("placeholder"), "Add a note…");
  equal(await roadmap.getByRole("button", { name: "Save note", exact: true }).count(), 0);
  const noteHeight = () => dayNote.evaluate((field) => field.getBoundingClientRect().height);
  const emptyNoteHeight = await noteHeight();
  const examDayNote = "Bring the handbook\nReview chapter 3";
  let releaseNoteSave!: () => void;
  const noteSaveGate = new Promise<void>((resolve) => { releaseNoteSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await noteSaveGate;
    await route.continue();
  }, { times: 1 });
  try {
    const firstSave = page.waitForRequest((request) => request.url().endsWith("/api/action") &&
      request.postDataJSON()?.action?.type === "agenda.note");
    await dayNote.fill("Bring the handbook");
    await page.getByTestId("sync-status").and(page.locator('[data-sync-state="saving"]')).waitFor();
    await firstSave;
    ok(Math.abs(await noteHeight() - emptyNoteHeight) < 1, "A short note fits on one line");
    await dayNote.fill("Review the study plan. ".repeat(12));
    const wrappedNoteHeight = await noteHeight();
    await dayNote.fill(examDayNote);
    const twoLineNoteHeight = await noteHeight();
    ok(twoLineNoteHeight > emptyNoteHeight && twoLineNoteHeight < wrappedNoteHeight,
      "The note grows for wrapped lines and shrinks for a shorter multiline note");
  } finally {
    releaseNoteSave();
  }
  await ready(page);
  equal(await roadmap.locator('.exam-day-note [role="status"]').count(), 0, "Only the header reports saving status");
  equal((await snapshot()).examDayNotes[examDate], examDayNote, "The latest edit is saved even during a slow request");
  equal(await roadmapDay.getAttribute("data-has-note"), "true");
  await roadmapDay.press("ArrowLeft");
  ok(await emptyDay.evaluate((button) => button === document.activeElement), "Arrow keys focus the previous calendar date");
  await emptyDay.press("Enter");
  equal(await dayNote.inputValue(), "");
  await dayNote.fill("Review the study plan");
  await roadmapDay.click();
  const emptyDayWithNote = emptyDay.and(roadmap.locator("[data-has-note]"));
  await emptyDayWithNote.waitFor();
  equal((await snapshot()).examDayNotes[emptyDate], "Review the study plan", "A note is saved when leaving its date");
  equal(await dayNote.inputValue(), examDayNote, "Each date has its own note, even when a day has no exams");
  await emptyDay.click();
  await dayNote.fill("");
  await emptyDayWithNote.waitFor({ state: "detached" });
  equal((await snapshot()).examDayNotes[emptyDate], undefined, "Clearing a note is saved automatically too");
  ok(Math.abs(await noteHeight() - emptyNoteHeight) < 1, "Clearing the note restores its one-line height");
  await roadmapDay.click();
  await showWholeMonth.click();
  equal(await dayNote.count(), 0, "The note editor only appears in the day view");
  equal(await roadmapDay.getAttribute("aria-pressed"), "false");
  equal(await agenda.locator(".exam-roadmap-agenda-content[data-full-month]").evaluate((content) =>
    getComputedStyle(content).animationName), "exam-roadmap-agenda-in");
  const agendaExam = agenda.getByRole("button").filter({ hasText: examName });
  equal(await agendaExam.locator("svg").count(), 0, "The agenda shows a text status without an icon");
  const highlightedDay = roadmapDay.and(roadmap.locator("[data-agenda-highlight]"));
  const dayShadow = await roadmapDay.evaluate((button) => getComputedStyle(button).boxShadow);
  await agendaExam.hover();
  await highlightedDay.waitFor();
  ok(await roadmapDay.evaluate((button) => getComputedStyle(button).boxShadow) !== dayShadow,
    "Hovering over the exam visibly highlights its calendar day");
  equal(await roadmapDay.getAttribute("aria-pressed"), "false", "Hovering keeps the agenda on the whole month");
  await roadmap.getByRole("heading", { name: "Exam calendar", exact: true }).hover();
  await highlightedDay.waitFor({ state: "hidden" });
  await agendaExam.click();
  await waitForEntrance(editor);
  equal(await editor.getByRole("heading", { name: "Edit exam", exact: true }).count(), 1);
  equal(await nameField.inputValue(), examName);
  await gradeSlider.press("ArrowLeft");
  await saveGradedExam.click();
  await editor.waitFor({ state: "hidden" });
  await page.getByTestId("dashboard-average").getByText("27/30", { exact: true }).waitFor();
  ok(await agendaExam.evaluate((entry) => entry === document.activeElement), "Closing the editor returns focus to the agenda entry");
  await agendaExam.press("Enter");
  await waitForEntrance(editor);
  equal(await gradeField.inputValue(), "27/30");
  await gradeSlider.press("ArrowRight");
  await saveGradedExam.click();
  await editor.waitFor({ state: "hidden" });
  await page.getByTestId("dashboard-average").getByText("28/30", { exact: true }).waitFor();

  const undatedExamId = "browser-undated-graded-exam";
  await action({ type: "exam.create", exam: { id: undatedExamId, name: "Undated graded exam", academicYear: planningYear,
    session: null, completed: true, grade: "22/30", credits: 50 } });
  await ready(page);
  await page.getByTestId("dashboard-completed").filter({ hasText: /^2$/ }).waitFor();
  await page.getByTestId("dashboard-average").getByText("25/30", { exact: true }).waitFor();
  await page.getByTestId("dashboard-weighted-average").getByText("26/30", { exact: true }).waitFor();
  await page.getByTestId("dashboard-graduation-base").getByText("95.33/110", { exact: true }).waitFor();
  equal(await gradeTrend.getByRole("img", { name: /Weighted average/ }).count(), 1, "The trend uses dated exams");
  equal(await gradeTrend.getByRole("button").count(), 0, "Grade markers are informational");
  equal(await agenda.getByText("Undated graded exam", { exact: true }).count(), 0);
  equal(await agenda.locator("details").count(), 0);
  await action({ type: "exam.update", id: undatedExamId, patch: { examDate: `${examDate.slice(0, 7)}-13` } });
  await ready(page);
  const gradeTrendSummary = gradeTrend.getByTestId("grade-trend-summary");
  await gradeTrendSummary.getByText("-7.1%", { exact: true }).waitFor();
  equal(await gradeTrendSummary.getAttribute("data-direction"), "falling");
  equal(await gradeTrendSummary.getAttribute("title"), "-7.1% vs. the previous exam date");
  ok(await gradeTrendSummary.evaluate((summary) => {
    const heading = summary.parentElement!.querySelector("h2")!.getBoundingClientRect();
    const indicator = summary.getBoundingClientRect();
    const arrow = summary.querySelector('svg[data-icon="arrow"]')!;
    const heavy = document.querySelector('.exam-workload-status[data-workload="heavy"]')!;
    const badge = getComputedStyle(summary);
    const heavyTag = getComputedStyle(heavy);
    return heading.right < indicator.left &&
      Math.abs((heading.top + heading.bottom) - (indicator.top + indicator.bottom)) < 2 &&
      getComputedStyle(arrow).rotate === "90deg" &&
      badge.color === heavyTag.color && badge.backgroundColor === heavyTag.backgroundColor &&
      badge.borderRadius === heavyTag.borderRadius;
  }), "The percentage and down arrow share the title row and Heavy workload badge styling");
  equal(await gradeTrend.locator(".grade-trend-plot line").count(), 5);
  equal(await gradeTrend.locator(".chart-empty").count(), 0);
  await gradeTrend.and(page.locator(":not([data-transitioning])")).waitFor();
  ok(await gradeTrend.locator(".grade-trend-plot").evaluate((plot) => {
    const line = plot.querySelector(".grade-trend-line")!;
    const outline = plot.querySelector(".grade-trend-line-outline")!;
    const fill = plot.querySelector(".grade-trend-area")!;
    const path = line.getAttribute("d");
    const goldenRatio = (1 + Math.sqrt(5)) / 2;
    const stroke = Math.max(1, plot.getBoundingClientRect().width / 30 / goldenRatio ** 5);
    const dotSize = 1.2 * Math.max(5, stroke * goldenRatio ** 2);
    const dotsMatch = [...plot.querySelectorAll(".grade-trend-point")].every((point) => {
      const bounds = point.getBoundingClientRect();
      const marker = getComputedStyle(point, "::after");
      const highlightScale = Number(marker.getPropertyValue("--grade-trend-highlight-scale"));
      const expectedScale = point.hasAttribute("data-latest") ? goldenRatio : 1.18;
      return bounds.width === 24 && bounds.height === 24 &&
        Math.abs(highlightScale - expectedScale) < 0.0001 &&
        Math.abs(parseFloat(marker.width) - dotSize) < 0.02 &&
        Math.abs(parseFloat(marker.height) - dotSize) < 0.02;
    });
    return !!path && path.includes(" C ") && outline.getAttribute("d") === path &&
      fill.getAttribute("d") === `${path} V 100 H 0 Z` &&
      Math.abs(parseFloat(getComputedStyle(line).strokeWidth) - stroke) < 0.02 &&
      Math.abs(parseFloat(getComputedStyle(outline).strokeWidth) - stroke * goldenRatio) < 0.02 && dotsMatch;
  }), "Grade markers use the original proportions with a 20% size increase");
  await gradeTrend.locator(".grade-trend-chart + .study-card-note svg[data-icon=info]").waitFor();
  const latestGradePoint = gradeTrend.getByRole("img", { name: /Weighted average 26\/30$/ });
  const previousGradePoint = gradeTrend.getByRole("img", { name: /Weighted average 28\/30$/ });
  await page.mouse.move(0, 0);
  await previousGradePoint.evaluate((point) => {
    point.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent) || event.pseudoElement !== "::before" || event.propertyName !== "opacity") return;
      const transitions = point.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition);
      const dotScale = transitions.find((animation) => animation.transitionProperty === "scale");
      const duration = dotScale?.effect?.getTiming().duration;
      if (typeof duration !== "number") return;
      for (const transition of transitions) transition.currentTime = duration / 2;
      const scale = Number(getComputedStyle(point, "::after").scale);
      const opacity = Number(getComputedStyle(point, "::before").opacity);
      point.setAttribute("data-ring-transition", point.matches(":hover") ? "enter" : "leave");
      point.setAttribute("data-ring-overlap", String(scale > 1 && scale < 1.18 && opacity > 0 && opacity < 1));
    });
  });
  await previousGradePoint.click();
  await previousGradePoint.and(page.locator('[data-ring-transition="enter"]')).waitFor();
  equal(await previousGradePoint.getAttribute("data-ring-overlap"), "true", "The ring is partly visible while the dot is still growing");
  ok(await previousGradePoint.evaluate(async (point) => {
    await Promise.all(point.getAnimations({ subtree: true }).map((animation) => animation.finished));
    return Math.abs(Number(getComputedStyle(point, "::after").scale) - 1.18) < 0.0001 &&
      Number(getComputedStyle(point, "::before").opacity) === 1;
  }), "The hovered grade dot settles at 118% of its resting size with a visible ring");
  equal(await latestGradePoint.getAttribute("tabindex"), "0", "Clicking a grade marker leaves the keyboard entry point on the latest grade");
  equal(await previousGradePoint.getAttribute("tabindex"), "-1");
  await page.evaluate((date) => {
    const watchExpansion = (event: TransitionEvent) => {
      const tooltip = event.target;
      if (event.propertyName !== "height" || !(tooltip instanceof HTMLElement) ||
        !tooltip.matches(".grade-trend-tooltip:not([data-fading])") || tooltip.querySelector("time")?.dateTime !== date) return;
      tooltip.setAttribute("data-expanding", "true");
      document.removeEventListener("transitionrun", watchExpansion);
    };
    document.addEventListener("transitionrun", watchExpansion);
  }, `${examDate.slice(0, 7)}-13`);
  await latestGradePoint.hover();
  await previousGradePoint.and(page.locator('[data-ring-transition="leave"]')).waitFor();
  equal(await previousGradePoint.getAttribute("data-ring-overlap"), "true", "The ring fades while the dot shrinks");
  const gradeTrendTooltip = page.locator(".grade-trend-tooltip");
  await gradeTrendTooltip.and(page.locator("[data-expanding]")).waitFor();
  await gradeTrendTooltip.getByText("Undated graded exam", { exact: true }).waitFor();
  ok(await gradeTrendTooltip.evaluate(async (tooltip) => {
    const frame = getComputedStyle(tooltip);
    const details = getComputedStyle(tooltip.querySelector(".grade-trend-tooltip-details")!);
    const resizeDuration = Math.max(...frame.transitionDuration.split(",").map((time) => parseFloat(time)));
    await Promise.all(tooltip.getAnimations({ subtree: true }).map((animation) => animation.finished));
    return resizeDuration > 0 && parseFloat(details.transitionDelay) >= resizeDuration;
  }), "The grade tooltip expands before its details fade in");
  equal(await gradeTrendTooltip.locator(".grade-trend-tooltip-exams strong").textContent(), "22/30");
  equal(await gradeTrendTooltip.locator(".grade-trend-tooltip-average strong").textContent(), "26/30");
  const [pointBounds, tooltipBounds] = await Promise.all([latestGradePoint.boundingBox(), gradeTrendTooltip.boundingBox()]);
  ok(pointBounds && tooltipBounds &&
    (tooltipBounds.x >= pointBounds.x + pointBounds.width || tooltipBounds.x + tooltipBounds.width <= pointBounds.x) &&
    tooltipBounds.y < pointBounds.y + pointBounds.height && tooltipBounds.y + tooltipBounds.height > pointBounds.y,
    "The grade tooltip appears beside the point and the pointer");
  await page.mouse.move(0, 0);
  await gradeTrendTooltip.and(page.locator("[data-fading]")).waitFor({ state: "attached" });
  ok(await gradeTrendTooltip.evaluate((tooltip) => {
    const frame = getComputedStyle(tooltip);
    const details = getComputedStyle(tooltip.querySelector(".grade-trend-tooltip-details")!);
    const delays = frame.transitionDelay.split(",").map((time) => parseFloat(time));
    return parseFloat(details.transitionDelay) === 0 &&
      delays.slice(0, 2).every((delay) => delay >= parseFloat(details.transitionDuration));
  }), "The grade tooltip fades its details before shrinking");
  await gradeTrendTooltip.waitFor({ state: "hidden" });
  await latestGradePoint.press("ArrowLeft");
  equal(await previousGradePoint.getAttribute("tabindex"), "0");
  await gradeTrendTooltip.locator(".grade-trend-tooltip-average").getByText("28/30", { exact: true }).waitFor();
  await action({ type: "exam.delete", id: undatedExamId });

  const adjacentMonth = adjacentExamMonth(examDate.slice(0, 7), -1);
  ok(adjacentMonth);
  const adjacentAgendaExams = [7, 18].map((day) => ({
    id: `browser-adjacent-agenda-${day}`, name: `Previous month exam ${day}`, academicYear: planningYear,
    session: null, examDate: `${adjacentMonth}-${String(day).padStart(2, "0")}`,
  }));
  const extraAgendaExams = [...adjacentAgendaExams, ...Array.from({ length: 8 }, (_, index) => ({
    id: `browser-agenda-${index}`, name: `Agenda exam ${index + 1}`, academicYear: planningYear,
    session: null, examDate: index === 0 ? examDate : `${examDate.slice(0, 7)}-${13 + index}`,
  }))];
  for (const exam of extraAgendaExams) await action({ type: "exam.create", exam });
  await ready(page);
  const scheduledDay = roadmap.locator(`[data-date="${extraAgendaExams.at(-1)!.examDate}"]`);
  deepEqual(await badgeColors(scheduledDay), completedBadgeColors, "Single-exam badges use the same colors for scheduled and completed exams");
  const sharedDate = roadmap.getByRole("table").getByRole("button", { name: /· 2 exams$/ });
  const sharedDateMessage = "Multiple exams on this date";
  equal(await sharedDate.getAttribute("title"), sharedDateMessage);
  const sharedCount = sharedDate.locator(".exam-roadmap-day-count");
  equal(await sharedCount.textContent(), "2");
  ok(await sharedCount.evaluate((count) => {
    const badge = count.getBoundingClientRect();
    const day = count.parentElement!.getBoundingClientRect();
    const warning = count.closest(".exam-roadmap")!.querySelector(".exam-date-warning")!;
    const style = getComputedStyle(count);
    return style.fontSize === "16px" && Math.abs(badge.height - 26) < 1 &&
      Math.abs(day.top - badge.top - 9) < 1 && Math.abs(badge.right - day.right - 9) < 1 &&
      style.backgroundColor === getComputedStyle(warning).color;
  }), "The badge extends equally past the top and right edges and uses the solid shared-date color");
  equal(await sharedDate.locator("svg").count(), 0);
  const agendaLine = agenda.locator(".exam-roadmap-agenda-line[data-visible]");
  await waitForEntrance(agendaLine);
  ok(await agendaLine.evaluate((line) => {
    const dates = line.parentElement!.querySelectorAll(".exam-roadmap-dates > li > time");
    const first = dates[0].getBoundingClientRect();
    const last = dates[dates.length - 1].getBoundingClientRect();
    const bounds = line.getBoundingClientRect();
    return Math.abs(bounds.top - (first.top + first.height / 2)) < 1 &&
      Math.abs(bounds.bottom - (last.top + last.height / 2)) < 1;
  }), "The agenda line runs from the first date marker to the last");
  await agendaLine.evaluate((line) => {
    line.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== "opacity") return;
      const fade = line.getAnimations().find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "opacity");
      const duration = fade?.effect?.getTiming().duration;
      if (!fade || typeof duration !== "number") return;
      fade.currentTime = duration / 2;
      const opacity = Number(getComputedStyle(line).opacity);
      if (opacity > 0 && opacity < 1) line.setAttribute("data-tested-fade", line.hasAttribute("data-visible") ? "in" : "out");
    });
  });
  await sharedDate.click();
  const selectedAgenda = roadmap.locator(".exam-roadmap-agenda");
  await selectedAgenda.locator('.exam-roadmap-agenda-line[data-tested-fade="out"]').waitFor({ state: "attached" });
  const agendaWarning = selectedAgenda.locator(".exam-date-warning");
  equal(await agendaWarning.textContent(), sharedDateMessage);
  equal(await agendaWarning.locator("svg").count(), 0);
  await selectedAgenda.getByRole("button", { name: "Agenda exam 1 To do", exact: true }).click();
  await waitForEntrance(editor);
  const dateWarning = editor.getByText(sharedDateMessage, { exact: true });
  await dateWarning.waitFor();
  equal(await dateWarning.locator("svg").count(), 0);
  equal(await dateWarning.evaluate((warning) => getComputedStyle(warning).color),
    await agendaWarning.evaluate((warning) => getComputedStyle(warning).color));
  ok(await saveGradedExam.isEnabled(), "A shared exam date is a warning that still allows saving");
  await editor.getByRole("button", { name: "Clear date", exact: true }).click();
  await dateWarning.waitFor({ state: "hidden" });
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await selectedAgenda.getByRole("button", { name: "Show whole month", exact: true }).click();
  await agendaLine.and(page.locator('[data-tested-fade="in"]')).waitFor();
  ok(await roadmap.evaluate((section) => {
    const calendar = section.querySelector(".exam-roadmap-grid")!.getBoundingClientRect();
    const agenda = section.querySelector(".exam-roadmap-agenda")!.getBoundingClientRect();
    return Math.abs(calendar.height - agenda.height) < 1;
  }), "The overflowing agenda matches the calendar height");
  equal(await agenda.getByRole("button", { name: /^Scroll agenda/ }).count(), 0);
  const agendaScroll = agenda.getByRole("group", { name: "Monthly agenda", exact: true });
  equal(await agendaScroll.evaluate((panel) => getComputedStyle(panel).scrollbarWidth), "none");
  await agendaScroll.hover();
  await page.mouse.wheel(0, 240);
  await page.waitForFunction(() => document.querySelector(".exam-roadmap-agenda-scroll")!.scrollTop > 0);
  await agendaScroll.press("Home");
  await page.waitForFunction(() => document.querySelector(".exam-roadmap-agenda-scroll")!.scrollTop === 0);
  await waitForEntrance(agendaLine);
  await agendaLine.evaluate((line) => {
    const fades: string[] = [];
    line.addEventListener("transitionrun", (event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== "opacity") return;
      fades.push(line.hasAttribute("data-visible") ? "in" : "out");
      line.setAttribute("data-month-fades", fades.join(" "));
    });
  });
  await roadmap.getByRole("button", { name: "Previous month", exact: true }).click();
  await agenda.getByRole("button", { name: "Previous month exam 7 To do", exact: true }).waitFor();
  await agendaLine.and(page.locator('[data-month-fades="out in"]')).waitFor({ state: "attached" });
  await waitForEntrance(agendaLine);
  await roadmap.getByRole("button", { name: "Next month", exact: true }).click();
  await agenda.getByRole("button", { name: "Agenda exam 1 To do", exact: true }).waitFor();
  await agendaLine.and(page.locator('[data-month-fades="out in out in"]')).waitFor({ state: "attached" });
  for (const exam of extraAgendaExams) await action({ type: "exam.delete", id: exam.id });
  await ready(page);
  await sharedDate.waitFor({ state: "hidden" });
  const todayButton = roadmap.getByRole("button", { name: "Today", exact: true });
  const todayCell = roadmap.locator("td[data-today]");
  await roadmapDay.click();
  await todayButton.click();
  await agenda.waitFor();
  const todayDate = await todayCell.locator("time").getAttribute("datetime");
  ok(todayDate);
  await roadmap.getByRole("button", { name: "Previous month", exact: true }).click();
  await todayCell.waitFor({ state: "hidden" });
  await todayButton.click();
  equal(await todayCell.locator("time").getAttribute("datetime"), todayDate);
  await agenda.waitFor();
  equal(await roadmap.getByRole("table").getByRole("button", { pressed: true }).count(), 0);
  await showStudyPage(page, "planning");
  const mobileCompleted = second.getByRole("region", { name: "Completed", exact: true });
  const mobileCompletedTile = mobileCompleted.getByRole("button", { name: examName });
  await mobileCompletedTile.locator(gradeOnTile).getByText("28", { exact: true }).waitFor();
  const mobileCompletedBounds = await mobileCompletedTile.boundingBox();
  ok(mobileCompletedBounds && Math.abs(mobileCompletedBounds.width - mobileWinterBounds.width) < 1,
    "Completed and Winter use the same card width on a narrow phone");
  for (const [tile, emblemSize] of [[completedTile, bookEmblem.width], [mobileCompletedTile, 34]] as const) {
    const emblem = tile.locator(gradeOnTile);
    equal(await emblem.getAttribute("title"), "Grade 28/30");
    ok(await emblem.evaluate((circle, size) => {
      const { width, height } = circle.getBoundingClientRect();
      const value = circle.querySelector(".button-label");
      return width === size && height === size && getComputedStyle(circle).borderRadius === "50%" &&
        !circle.hasAttribute("data-honours") && !circle.querySelector("svg") && value && value.scrollWidth <= value.clientWidth;
    }, emblemSize), "The grade uses the same circular emblem as the exam icons");
  }
  await mobileCompletedTile.tap();
  await waitForEntrance(mobileEditor);
  const completionSwitch = mobileEditor.getByRole("switch", { name: "Exam taken", exact: true });
  const mobileGrade = mobileEditor.getByRole("textbox", { name: "Grade", exact: true });
  const mobileGradeSlider = mobileEditor.getByRole("slider", { name: "Grade", exact: true });
  const [mobileFieldBounds, mobileSliderBounds] = await Promise.all([mobileGrade.boundingBox(), mobileGradeSlider.boundingBox()]);
  ok(mobileFieldBounds && mobileSliderBounds && mobileFieldBounds.x + mobileFieldBounds.width <= mobileSliderBounds.x &&
    Math.abs(mobileFieldBounds.y + mobileFieldBounds.height / 2 - mobileSliderBounds.y - mobileSliderBounds.height / 2) < 2,
    "The grade and slider share a row on narrow screens");
  equal(await mobileGrade.inputValue(), "28/30");
  equal(await completionSwitch.isChecked(), true);
  await verifySoftSwitches(completionSwitch);
  await completionSwitch.tap();
  equal(await completionSwitch.isChecked(), false);
  ok(await mobileGrade.isVisible() && await mobileGrade.isDisabled(), "Unmarking completion locks the grade without hiding it");
  ok(await mobileGradeSlider.isDisabled(), "The slider also locks when completion is off");
  await completionSwitch.tap();
  ok(await mobileGrade.isEnabled(), "Marking the exam completed unlocks the grade");
  equal(await mobileGrade.inputValue(), "28/30");
  await completionSwitch.tap();
  await mobileEditor.getByRole("button", { name: "Save exam", exact: true }).tap();
  await mobileEditor.waitFor({ state: "hidden" });
  await resitTotals.getByText("100 CATS", { exact: true }).waitFor();
  await resitTile.locator(dateOnTile).waitFor();
  equal(await resitTile.locator(gradeOnTile).count(), 0);
  await resitTile.click();
  await editor.getByRole("button", { name: "Clear date", exact: true }).click();
  await editor.getByRole("button", { name: "Save exam", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  equal(await resitTile.locator("time").count(), 0);
  await resitTile.click();
  const removeTrigger = editor.getByRole("button", { name: "Hold to remove", exact: true });
  await removeTrigger.click();
  await editor.getByLabel("Exam name").waitFor();
  await removeTrigger.hover();
  await page.mouse.down();
  const removeHold = editor.locator(".hold-action");
  equal(await removeHold.getAttribute("data-holding"), "true");
  const fill = await removeTrigger.evaluate((button) => {
    const { animationDuration, backgroundSize } = getComputedStyle(button);
    return { duration: animationDuration, height: backgroundSize.split(" ")[1] };
  });
  deepEqual(fill, { duration: "1.2s", height: "100%" }, "The hold animates a full-height fill for 1.2 seconds");
  await page.mouse.move(0, 0);
  await page.mouse.up();
  equal(await removeHold.getAttribute("data-holding"), "false", "Leaving the button cancels removal");
  await removeTrigger.press("Enter");
  await editor.getByText("Remove this exam from your plan?", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await editor.getByLabel("Exam name").waitFor();
  await removeTrigger.hover();
  await page.mouse.down();
  await editor.waitFor({ state: "hidden" });
  await page.mouse.up();
  await resitTotals.getByText("0 exams", { exact: true }).waitFor();
  await resitTotals.getByText("0 CATS", { exact: true }).waitFor();
  await action({ type: "exam.delete", id: "browser-extra-exam" });
  equal((await snapshot()).exams.length, 0);

  // A disconnected device must never claim a server write succeeded or keep editing
  // a separate local timer. Reconnection receives changes made by the other PC.
  await showStudyPage(page, "pomodoro");
  await showStudyPage(second, "pomodoro");
  const syncBadge = page.getByTestId("sync-status");
  equal(await syncBadge.textContent(), "Synced");
  equal(await syncBadge.locator("svg:first-child").getAttribute("data-icon"), "check");
  await syncBadge.hover();
  equal(await syncBadge.locator("span").evaluate((label) => getComputedStyle(label).textDecorationLine), "none");
  await page.route("**/api/**", route => route.abort("connectionfailed"));
  await page.locator('[data-testid="sync-status"][data-sync-state="offline"]').waitFor();
  equal(await syncBadge.textContent(), "Unsynced");
  equal(await syncBadge.locator("svg:first-child").getAttribute("data-icon"), "close");
  await syncBadge.click();
  const offlineSyncDetails = page.getByRole("dialog", { name: "Sync and storage", exact: true });
  await offlineSyncDetails.getByText(/Cannot reach your homelab/).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#sync-storage").waitFor({ state: "hidden" });
  equal(await page.locator(".primary-action").isDisabled(), true);
  equal(await page.locator(".reset-action").isDisabled(), true);
  await ready(second);
  await second.getByRole("button", { name: "Switch to light theme", exact: true }).click();
  await second.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await ready(second);
  await page.screenshot({ path: `${output}/connection-offline.png`, fullPage: true, animations: "disabled" });
  await page.unroute("**/api/**");
  await page.getByRole("button", { name: "Retry connection", exact: true }).click();
  await ready(page);
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");

  // Drop one response *after* SQLite accepted a command. The retry must reuse its
  // request identity, so recovery cannot start an extra phase or pause the session.
  await action({ type: "reset" });
  await page.getByRole("button", { name: "Start focusing", exact: true }).waitFor();
  await ready(page);
  const beforeLostResponse = await snapshot();
  let releaseOldPoll = () => {};
  let markPollHeld = () => {};
  let markPollDelivered = () => {};
  let releaseRetry = () => {};
  const oldPollGate = new Promise<void>(resolve => { releaseOldPoll = resolve; });
  const pollHeld = new Promise<void>(resolve => { markPollHeld = resolve; });
  const pollDelivered = new Promise<void>(resolve => { markPollDelivered = resolve; });
  const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
  let holdOnePoll = true;
  await page.route("**/api/state", async route => {
    if (!holdOnePoll) { await route.continue(); return; }
    holdOnePoll = false;
    const oldResponse = await route.fetch();
    equal(oldResponse.status(), 204, "The held poll carries no historical data");
    markPollHeld();
    await oldPollGate;
    await route.fulfill({ response: oldResponse });
    markPollDelivered();
  });
  let pollTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([pollHeld, new Promise<never>((_, reject) => {
      pollTimeout = setTimeout(() => reject(new Error("The browser did not issue its scheduled state poll")), 15_000);
    })]);
  } finally { clearTimeout(pollTimeout); }
  let dropped = false;
  await page.route("**/api/action", async route => {
    if (dropped) { await retryGate; await route.continue(); return; }
    dropped = true;
    const accepted = await route.fetch();
    equal(accepted.status(), 200);
    await route.abort("connectionfailed");
  });
  await page.getByRole("button", { name: "Start focusing", exact: true }).click();
  await page.locator('[data-testid="sync-status"][data-sync-state="offline"]').waitFor();
  releaseOldPoll();
  await pollDelivered;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const unresolved = await page.getByTestId("sync-status").getAttribute("data-sync-state");
  ok(unresolved === "offline" || unresolved === "saving", "An old GET response cannot claim an unresolved command was saved");
  equal(await page.locator(".primary-action").isDisabled(), true, "A command awaiting confirmation must keep further edits disabled");
  releaseRetry();
  await page.getByRole("button", { name: "Pause timer", exact: true }).waitFor();
  await ready(page);
  await page.unroute("**/api/state");
  const afterLostResponse = await snapshot();
  equal(afterLostResponse.timer.status, "running");
  equal(afterLostResponse.revision, beforeLostResponse.revision + 1, "A lost response must not apply a command twice");
  equal(Object.keys(afterLostResponse.activity.entries).length, Object.keys(populated.activity.entries).length);
  await page.unroute("**/api/action");
  await second.getByRole("button", { name: "Pause timer", exact: true }).waitFor();
  await second.getByRole("button", { name: "Pause timer", exact: true }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).waitFor();
  // Save the opening years, display formats and timer proportions through Settings.
  await action({ type: "preferences", patch: { ...DEFAULT_PREFERENCES, dateFormat: "mdy" } });
  await showStudyPage(page, "settings");
  await ready(page);
  const keepTimeProportion = page.getByRole("switch", { name: "Keep time proportion", exact: true });
  await page.locator(".duration-note").getByText("Keep time proportion scales both breaks when you change Focus.", { exact: false }).waitFor();
  ok((await keepTimeProportion.getAttribute("aria-describedby"))?.split(" ").includes("timer-proportion-hint"));
  const proportionTrack = page.locator(".duration-proportions-setting .astryx-switch");
  const trackStyle = () => proportionTrack.evaluate(async (track) => {
    await Promise.all(track.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})));
    const trackPaint = getComputedStyle(track);
    const thumb = track.querySelector(".astryx-switch-thumb")!;
    const thumbPaint = getComputedStyle(thumb);
    return {
      trackColor: trackPaint.backgroundColor,
      trackRadius: trackPaint.borderRadius,
      trackShadow: trackPaint.boxShadow,
      thumbColor: thumbPaint.backgroundColor,
      thumbRadius: thumbPaint.borderRadius,
      thumbHighlight: thumbPaint.backgroundImage,
      thumbLeft: thumb.getBoundingClientRect().left - track.getBoundingClientRect().left,
      thumbTransition: thumbPaint.transitionProperty,
      thumbDuration: thumbPaint.transitionDuration,
    };
  });
  const focusDuration = page.locator('input[name="focusMinutes"]');
  const shortDuration = page.locator('input[name="shortBreakMinutes"]');
  const longDuration = page.locator('input[name="longBreakMinutes"]');
  equal(await keepTimeProportion.isChecked(), false);
  await page.mouse.move(0, 0);
  const proportionOff = await trackStyle();
  await keepTimeProportion.click();
  await page.mouse.move(0, 0);
  const proportionOn = await trackStyle();
  ok(proportionOff.trackColor !== proportionOn.trackColor, "The recessed track takes on a tint when enabled");
  ok(proportionOff.thumbColor !== proportionOn.thumbColor && proportionOn.thumbLeft > proportionOff.thumbLeft,
    "The proportion thumb changes fill and slides to the other position");
  ok([proportionOff, proportionOn].every(paint => paint.trackRadius === "999px" && paint.thumbRadius === "999px" &&
    paint.trackShadow.includes("inset") && paint.thumbHighlight.startsWith("linear-gradient(") &&
    paint.thumbDuration === "0.32s" && paint.thumbTransition.includes("background-color")),
    "The capsule and raised thumb use the same soft styling in both positions");
  await focusDuration.fill("45");
  equal(await shortDuration.inputValue(), "9");
  equal(await longDuration.inputValue(), "27");
  equal(await shortDuration.isDisabled(), true);
  equal(await longDuration.isDisabled(), true);
  await focusDuration.press("Tab");
  ok(await page.locator('input[name="longBreakInterval"]').evaluate(input => input === document.activeElement),
    "Tab skips both linked break fields");
  await page.locator(".settings-save-feedback").getByText("Preferences saved.", { exact: true }).waitFor();
  await ready(page);
  for (const duration of [shortDuration, longDuration]) {
    const field = duration.locator("..");
    await focusDuration.focus();
    await field.scrollIntoViewIfNeeded();
    const bounds = await field.boundingBox();
    ok(bounds, "The linked break field is visible even while its input is disabled");
    // Playwright's click on a label descendant waits for its linked control to be enabled.
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    ok(await focusDuration.evaluate(input => input === document.activeElement), "A click on a linked break field leaves focus alone");
    await verifySwitchFeedback(field);
  }
  await chooseOption(page, "Date format", "Asian (yyyy/mm/dd)");
  await chooseOption(page, "Hour format", "12-hour AM/PM");
  await chooseOption(page, "Default activity year", String(recordYear));
  await chooseOption(page, "Start of week", "Sunday");
  await page.getByText("Sounds and desktop notifications still alert you", { exact: false }).waitFor();
  await page.getByRole("switch", { name: "Start breaks automatically", exact: true }).click();
  await page.getByRole("switch", { name: "Start focus sessions automatically", exact: true }).click();
  const personalizedHeading = "Welcome to Ada Lovelace’s Dyntick";
  const displayName = page.getByRole("textbox", { name: "Your name", exact: true });
  equal(await displayName.getAttribute("placeholder"), "Enter your name");
  equal(await displayName.getAttribute("maxlength"), "35");
  await displayName.fill("  ada Lovelace  ");
  await chooseOption(page, "Credit system", "US credits");
  equal(await displayName.inputValue(), "Ada Lovelace");
  const preferredPlanningYear = `${planningYear + 1}–${planningYear + 2}`;
  await chooseOption(page, "Default planning year", preferredPlanningYear);
  await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
  await ready(page);
  const savedPreferences = (await snapshot()).preferences;
  equal(savedPreferences.displayName, "Ada Lovelace");
  equal(savedPreferences.creditSystem, "US");
  await page.getByRole("heading", { name: personalizedHeading, exact: true }).waitFor();
  await second.getByRole("heading", { name: personalizedHeading, exact: true }).waitFor();
  equal(savedPreferences.activityYear, recordYear);
  equal(savedPreferences.weekStart, "sunday");
  equal(savedPreferences.autoStartBreaks, true);
  equal(savedPreferences.autoStartFocus, true);
  equal(savedPreferences.planningYear, planningYear + 1);
  equal(savedPreferences.dateFormat, "ymd");
  equal(savedPreferences.hourFormat, "12h");
  deepEqual(savedPreferences.durationProportions, { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 });
  deepEqual([savedPreferences.focusMinutes, savedPreferences.shortBreakMinutes, savedPreferences.longBreakMinutes], [45, 9, 27]);
  await showStudyPage(page, "planning");
  await yearPicker.filter({ hasText: preferredPlanningYear }).waitFor();
  await chooseOption(page, "Academic year", currentAcademicYear);
  await yearPicker.filter({ hasText: currentAcademicYear }).waitFor();
  await page.reload();
  await ready(page);
  await page.getByRole("heading", { name: personalizedHeading, exact: true }).waitFor();
  await yearPicker.filter({ hasText: preferredPlanningYear }).waitFor();
  await showStudyPage(second, "planning");
  await second.getByRole("combobox", { name: "Academic year", exact: true }).filter({ hasText: preferredPlanningYear }).waitFor();
  await showStudyPage(page, "activity");
  await page.reload();
  await ready(page);
  await activityYearNavigation(page).locator(".calendar-navigation-text").filter({ hasText: String(recordYear) }).waitFor();
  deepEqual(await page.locator(".weekday-labels:visible").first().locator("span").allTextContents(),
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "Activity uses the saved Sunday-first order after reload");
  await streakDates.nth(1).waitFor();
  ok(await streakDates.evaluateAll(dates => dates.every(date =>
    date.textContent === date.getAttribute("datetime")!.replaceAll("-", "/"))), "The longest streak uses the saved Asian date format");
  if (recordYear === today.getFullYear() && today.getMonth() !== 0) {
    await showTrackingMonth(timeTracking, 1);
  }
  const hourLabels = focusHours.locator(".focus-hours-scale span");
  await hourLabels.last().waitFor();
  deepEqual((await hourLabels.allTextContents()).map(label => label.replace(/\s+/gu, " ").toUpperCase()),
    ["12:00 AM", "6:00 PM", "12:00 PM", "6:00 AM", "12:00 AM"], "Activity uses the saved hour format after reload");
  ok(await timeTracking.evaluate((card) => {
    const daily = card.querySelector(".time-tracking-area")!.getBoundingClientRect();
    const timeline = card.querySelector(".focus-hours-area")!.getBoundingClientRect();
    return Math.abs(daily.left - timeline.left) < 1 && Math.abs(daily.right - timeline.right) < 1;
  }), "The charts stay aligned with AM/PM labels");
  await showStudyPage(second, "activity");
  await ready(second);
  await activityYearNavigation(second).locator(".calendar-navigation-text").filter({ hasText: String(recordYear) }).waitFor();

  // Restore the current year along with the other Settings defaults.
  await showStudyPage(page, "settings");
  equal(await keepTimeProportion.isChecked(), true);
  equal(await shortDuration.inputValue(), "9");
  equal(await longDuration.inputValue(), "27");
  await keepTimeProportion.click();
  await shortDuration.fill("7");
  await longDuration.fill("12");
  await focusDuration.fill("35");
  await chooseOption(page, "Appearance", "Light");
  await chooseOption(page, "Grade system", "Free text");
  equal(await shortDuration.inputValue(), "7");
  equal(await longDuration.inputValue(), "12");
  await page.locator(".settings-save-feedback[data-saving=false]").waitFor();
  const beforeRestore = await snapshot();
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  const restoreDefaults = page.getByRole("button", { name: "Hold to restore defaults", exact: true });
  await page.mouse.move(0, 0);
  await restoreDefaults.click();
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  const saveFeedback = page.locator('.settings-footer .settings-save-feedback[role="status"]');
  const autosaveNote = saveFeedback.locator(".settings-autosave-note");
  await page.waitForFunction(() => {
    const note = document.querySelector(".settings-autosave-note");
    return note && !note.hasAttribute("aria-hidden") && getComputedStyle(note).opacity === "1";
  });
  await autosaveNote.evaluate((note) => {
    note.addEventListener("transitionend", (event) => {
      if (!(event instanceof TransitionEvent) || event.target !== note || event.propertyName !== "opacity" || event.elapsedTime <= 0) return;
      const opacity = getComputedStyle(note).opacity;
      if (note.hasAttribute("aria-hidden") && opacity === "0") note.setAttribute("data-tested-fade-out", "true");
      if (!note.hasAttribute("aria-hidden") && opacity === "1") note.setAttribute("data-tested-fade-in", "true");
    });
  });
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await saveGate;
    await route.continue();
  }, { times: 1 });
  try {
    await restoreDefaults.hover();
    await page.mouse.down();
    await saveFeedback.getByText("Saving preferences…", { exact: true }).waitFor();
    equal(await autosaveNote.getAttribute("aria-hidden"), "true");
    await autosaveNote.and(page.locator('[data-tested-fade-out="true"]')).waitFor({ state: "attached", timeout: 3000 });
    await examPeriods.getByText("Jan–Feb", { exact: true }).waitFor();
    await verifyHoldFeedbackCleared(restoreDefaults);
    deepEqual((await snapshot()).sessionMonths, beforeRestore.sessionMonths, "The UI waits for the server to confirm the saved defaults");
  } finally {
    await page.mouse.up();
    releaseSave();
  }
  const savedMessage = saveFeedback.getByText("Preferences saved.", { exact: true });
  await savedMessage.waitFor();
  await saveFeedback.locator('svg[data-icon="check"]').waitFor();
  const confirmationMotion = await saveFeedback.locator('[data-state="saved"]').evaluate((element) => {
    const { animationName, transitionProperty } = getComputedStyle(element);
    return { animationName, transitionProperty };
  });
  deepEqual(confirmationMotion, { animationName: "settings-save-confirmation-in", transitionProperty: "opacity" });
  await ready(page);
  const afterRestore = await snapshot();
  equal(afterRestore.preferences.displayName, "");
  await page.getByRole("heading", { name: "Welcome to Dyntick.", exact: true }).waitFor();
  deepEqual(afterRestore.sessionMonths, DEFAULT_SESSION_MONTHS);
  equal(afterRestore.preferences.theme, "dark");
  equal(afterRestore.preferences.dateFormat, "dmy");
  equal(afterRestore.preferences.hourFormat, "24h");
  equal(afterRestore.preferences.gradeSystem, "outOf30");
  equal(afterRestore.preferences.durationProportions, null);
  equal(afterRestore.preferences.activityYear, null);
  equal(afterRestore.preferences.planningYear, null);
  deepEqual(afterRestore.timer, beforeRestore.timer, "Saving defaults preserves the paused timer");
  await savedMessage.waitFor({ state: "detached", timeout: 6500 });
  await autosaveNote.and(page.locator('[data-tested-fade-in="true"]')).waitFor({ state: "attached", timeout: 3000 });
  await showStudyPage(second, "planning");
  await second.getByRole("combobox", { name: "Academic year", exact: true }).filter({ hasText: currentAcademicYear }).waitFor();
  await mobileWinter.getByText("Jan–Feb", { exact: true }).waitFor();
  await secondDevice.close();
  await desktop.close();
  await verifyDesktopNotifications();
  deepEqual(errors, [], "No runtime errors or external resource requests are allowed");
  console.log("Browser checks passed: real SQLite migration and deduplication, two independent devices, shared active/paused timer, server clock skew correction, saved EN/IT/DE/ES preferences, themes, responsive cycles and settings, keyboard navigation, preserved legacy backups, merged history, calendar keyboard access, offline/reconnect and idempotent lost-response recovery. Main-page light and dark screenshots captured from this build.");
} finally {
  await browser.close();
}
