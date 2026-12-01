// Runs only on a GitHub runner against the real production container and SQLite volume.
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, type BrowserContext, type Locator, type Page } from "playwright";
import { DEFAULT_SESSION_MONTHS, MAX_EXAM_NAME_LENGTH } from "../src/planning.ts";
import type { Snapshot } from "../src/protocol.ts";
import type { StudyPage } from "../src/StudyPages.tsx";
import { DEFAULT_PREFERENCES, FIRST_ACTIVITY_YEAR } from "../src/timer.ts";

const base = process.env.DYNTICK_TEST_URL ?? "http://127.0.0.1:18080";
const output = ".ci-output/screenshots";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const errors: string[] = [];
const languageLabels: Record<string, string> = { en: "English", it: "Italiano", de: "Deutsch", es: "Español" };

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

async function chooseLanguage(page: Page, language: string) {
  await ready(page);
  await chooseMenuOption(page, page.getByTestId("language-selector"), languageLabels[language]);
  await page.waitForFunction(value => document.documentElement.lang === value, language);
  await ready(page);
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

async function showStudyPage(page: Page, target: StudyPage) {
  await page.locator(`#tab-${target}`).click();
  await page.waitForFunction(id => document.getElementById(`tab-${id}`)?.getAttribute("aria-selected") === "true", target);
  await page.locator(`#panel-${target}`).evaluate(async (panel) => {
    // Browser geometry must be measured after the incoming panel stops sliding.
    await Promise.all(panel.getAnimations().map((animation) => animation.finished.catch(() => {})));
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

async function verifySwitchFeedback(surface: Locator) {
  ok(await surface.evaluate((element) => {
    const track = element.closest("fieldset")!.querySelector(".astryx-switch")!;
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
  }), "Pressing a locked control shakes its switch clockwise and counterclockwise");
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
    const themeButton = await page.locator(".topbar-actions .icon-button").evaluate((button) => {
      const { width, height } = button.getBoundingClientRect();
      return { width, height };
    });
    ok(Math.abs(themeButton.width - 44) < .25 && Math.abs(themeButton.height - 44) < .25,
      `The theme button stays 44×44px at ${width}px (measured ${themeButton.width}×${themeButton.height}px)`);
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
    const position = () => welcome.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left, y: bounds.top + window.scrollY };
    });
    const first = await position();
    for (const pageName of ["activity", "planning", "settings", "pomodoro"] as const) {
      await showStudyPage(page, pageName);
      deepEqual(await position(), first, `The welcome heading stays in place on ${pageName} at ${width}px`);
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        `${pageName} has no horizontal page scroll at ${width}px`);
      ok(await page.locator(".main-nav").evaluate((nav) => [...nav.querySelectorAll("button")].every((button) =>
        button.getBoundingClientRect().height >= 44 && button.scrollWidth <= button.clientWidth)),
        `All navigation tabs are touch-sized and fit at ${width}px`);
      const panel = page.locator(`#panel-${pageName}`);
      ok(await panel.isVisible(), "The selected tab panel is visible");
      equal(await page.getByRole("tabpanel").count(), 1, "Only the selected panel is exposed");
    }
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

async function verifyResponsiveCycle() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, locale: "en-US" });
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));
  try {
    const page = await context.newPage();
    await page.goto(base);
    await ready(page);
    await page.locator('.cycle-panel .study-card-note svg[data-icon="info"]').waitFor();
    equal(await page.getByText("Select a step to see its duration.", { exact: true }).count(), 0);
    const todayNote = page.locator(".today-panel .study-card-note");
    await todayNote.locator('svg[data-icon="info"]').waitFor();
    for (let sessions = 1; sessions <= 6; sessions++) {
      await showStudyPage(page, "settings");
      await page.locator('input[name="longBreakInterval"]').fill(String(sessions));
      await page.getByRole("button", { name: "Save preferences", exact: true }).click();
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
            return modes.left >= bounds.left && modes.right <= sound.left && sound.right <= bounds.right
              && modes.height === 50 && sound.height === 50
              && Math.abs((sound.top + sound.bottom) / 2 - (modes.top + modes.bottom) / 2) < 1;
          }), `The 50px sound toggle sits beside the 50px timer modes at ${width}px`);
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
        if (sessions === 6 && (width === 320 || width === 1440)) {
          await page.locator(".cycle-panel").screenshot({ path: `${output}/cycle-${width}-6-sessions.png`, animations: "disabled" });
        }
      }
    }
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
    await verifyButtonIconHover(node);

    const verifyThemeControlColors = async () => {
      await page.mouse.move(0, 0);
      await page.waitForFunction(() => {
        const theme = document.querySelector(".topbar-actions .icon-button")!;
        const language = document.querySelector(".language-picker .select-trigger")!;
        return getComputedStyle(theme).backgroundColor === getComputedStyle(language).backgroundColor
          && getComputedStyle(theme).borderTopColor === getComputedStyle(language).borderTopColor
          && getComputedStyle(theme.querySelector(".ui-icon")!).color === getComputedStyle(language.querySelector(".ui-icon")!).color;
      });
    };
    await verifyThemeControlColors();
    await verifyButtonIconHover(page.locator(".topbar-actions .icon-button"));
    await verifyButtonIconHover(page.locator(".language-picker .select-trigger"), "globe");
    await verifyButtonLabelHover(page.locator(".language-picker .select-trigger"));
    const language = page.getByTestId("language-selector");
    const trigger = await page.locator(".language-picker .select-trigger").boundingBox();
    const button = await language.boundingBox();
    ok(trigger && button && Math.abs(button.x - trigger.x) <= 2 && Math.abs(button.y - trigger.y) <= 2 && Math.abs(button.width - trigger.width) <= 2 && Math.abs(button.height - trigger.height) <= 2,
      "The language button must cover the complete visible control");
    const themeButton = await page.locator(".topbar-actions .icon-button").boundingBox();
    ok(themeButton && themeButton.width === 44 && themeButton.height === 44 && Math.abs(themeButton.height - trigger.height) <= 1,
      "The theme button is 44×44px and matches the language control height");
    await page.mouse.click(trigger.x + 12, trigger.y + trigger.height / 2);
    await page.getByRole("listbox").waitFor();
    equal(await language.evaluate((element) => getComputedStyle(element).boxShadow), "none");
    await page.screenshot({ path: `${output}/controls-language-hover.png`, fullPage: true, animations: "disabled" });
    await language.press("Escape");
    await page.mouse.click(trigger.x + trigger.width - 12, trigger.y + trigger.height / 2);
    await page.getByRole("listbox").waitFor();
    await language.press("Escape");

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
    await verifyThemeControlColors();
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

  // Test data belongs only to this isolated CI installation. Seed the old storage format
  // to exercise the actual 1.x -> 2.0 migration, including completion during an absence.
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1024 }, colorScheme: "light", locale: "it-IT", timezoneId: "Europe/Rome" });
  observe(desktop);
  const latestReleaseRoute = "**/api/latest-release";
  await desktop.route(latestReleaseRoute, (route) => route.fulfill({ json: { version: "2.8.0" } }));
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
  await page.goto(base);
  await ready(page);
  await page.getByRole("heading", { name: "Welcome to Dyntick.", exact: true }).waitFor();
  await page.getByRole("button", { name: "Start long break", exact: true }).waitFor();
  equal(await page.getByTestId("countdown").textContent(), "00:00");
  const imported = await snapshot();
  equal(imported.initialized, true);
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
  const footerLinks = page.locator(".site-footer").getByRole("link");
  deepEqual(await footerLinks.evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
    ["https://ko-fi.com/ilcandedev", "https://github.com/IlCandeDEV/dyntick"], "Ko-fi appears immediately before GitHub in the footer");
  await page.getByRole("link", { name: "Support the project", exact: true }).waitFor();
  await page.locator(".site-footer-versions").getByText("v2.8.0", { exact: true }).waitFor();
  await verifyFooterVersion(page);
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
  await showStudyPage(page, "pomodoro");
  await page.screenshot({ path: `${output}/desktop-light.png`, fullPage: true, animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark theme", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await ready(page);
  await page.screenshot({ path: `${output}/desktop-dark.png`, fullPage: true, animations: "disabled" });
  equal(await page.locator(".brand-mark").evaluate(element => getComputedStyle(element).backgroundColor), "rgba(0, 0, 0, 0)");
  await page.locator(".brand").screenshot({ path: `${output}/brand-dark.png`, animations: "disabled" });
  await page.getByRole("button", { name: "Switch to light theme", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await ready(page);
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
  await showStudyPage(page, "settings");
  const shortcuts = page.getByTestId("keyboard-tips");
  await shortcuts.getByText("Start / pause the Clock", { exact: true }).waitFor();
  await shortcuts.getByText("Reset the Clock", { exact: true }).waitFor();
  await shortcuts.locator('.study-card-note svg[data-icon="info"]').waitFor();
  ok(await page.getByTestId("settings-page").evaluate((settings) => {
    const card = settings.querySelector(".settings-surface");
    const form = card?.querySelector("form");
    return card?.nextElementSibling === settings.querySelector(".keyboard-tips") &&
      form?.lastElementChild?.classList.contains("settings-footer") === true;
  }), "Settings end with the preference actions and the shortcuts sit outside the settings card");
  ok(await page.locator(".settings-surface").evaluate((card) => {
    const settings = card.getBoundingClientRect();
    const topbar = document.querySelector(".topbar")!.getBoundingClientRect();
    return settings.width === 1136 && Math.abs(settings.left - topbar.left) < 1;
  }), "Settings use the shared 1136px desktop width");
  deepEqual(await page.locator(".settings-category > h3").allTextContents(), ["General", "Pomodoro", "Activity", "Planning"]);
  await page.locator('.duration-note svg[data-icon="info"]').waitFor();
  await page.getByRole("region", { name: "General", exact: true }).getByRole("combobox", { name: "Appearance" }).waitFor();
  await page.getByRole("region", { name: "Pomodoro", exact: true }).locator('input[name="focusMinutes"]').waitFor();
  const pomodoroSettings = page.getByRole("region", { name: "Pomodoro", exact: true });
  const intervalBounds = await pomodoroSettings.locator('input[name="longBreakInterval"]').boundingBox();
  ok(intervalBounds && intervalBounds.width === 165 && intervalBounds.height === 45, "The long break interval input measures 165 × 45 px");
  ok(await pomodoroSettings.evaluate((section) => {
    const [proportion, sound] = [...section.querySelectorAll('[role="switch"]')].map(control => control.getBoundingClientRect());
    const durations = section.querySelector(".duration-fields")!.getBoundingClientRect();
    return proportion.right < sound.left && Math.abs(proportion.top - sound.top) < 1 && proportion.bottom < durations.top;
  }), "Keep time proportion aligns with the sound toggle above the durations");
  await verifySoftSwitches(pomodoroSettings.getByRole("switch"));
  const soundSwitch = pomodoroSettings.getByRole("switch", { name: "Sound at the end of each interval", exact: true });
  const soundWasOn = await soundSwitch.isChecked();
  if (soundWasOn) await soundSwitch.click();
  const soundPreview = pomodoroSettings.locator(".sound-preview");
  const previewButton = soundPreview.getByRole("button", { name: "Preview sound", exact: true });
  equal(await previewButton.getAttribute("type"), "button");
  await pomodoroSettings.getByText("Your device’s system volume controls how loud alerts and previews play.", { exact: true }).waitFor();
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
    .filter({ hasText: "Current academic year" }).waitFor();
  ok(await planningSettings.locator(".settings-select-row").evaluate((row) => {
    const [year, credits] = [...row.querySelectorAll('[role="combobox"]')].map((control) => control.getBoundingClientRect());
    return year.right <= credits.left && Math.abs(year.top - credits.top) < 1;
  }), "Default planning year appears before Credit system on the same row");
  await verifyCenteredFooterLabels(page.locator(".settings-footer"));
  await verifyButtonLabelHover(page.getByRole("button", { name: "Hold to restore defaults", exact: true }));
  await verifyButtonLabelHover(page.getByRole("button", { name: "Save preferences", exact: true }));
  await chooseOption(page, "Appearance", "Dark");
  equal((await snapshot()).preferences.theme, "light", "The appearance dropdown saves with the rest of Settings");
  await page.locator('input[name="focusMinutes"]').fill("29");
  await showStudyPage(page, "activity");
  const historyNote = page.getByText("History is saved locally and shared across your devices.", { exact: true });
  await historyNote.locator('svg[data-icon="info"]').waitFor();
  await page.locator("#main-content").focus();
  await page.keyboard.press("r");
  equal((await snapshot()).timer.endAt, initialDeadline, "Timer shortcuts must not reset from another study page");
  await showStudyPage(page, "settings");
  equal(await page.locator('input[name="focusMinutes"]').inputValue(), "29", "Unsaved settings survive page changes");
  equal(await page.getByRole("combobox", { name: "Appearance", exact: true }).textContent(), "Dark", "The selected theme survives page changes before saving");
  await page.locator('input[name="focusMinutes"]').focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("h");
  equal(await page.locator("#tab-settings").getAttribute("aria-selected"), "true", "Editing a field must not navigate");
  await showStudyPage(page, "pomodoro");
  await page.getByRole("tab", { name: "Pomodoro", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
  equal(await page.locator("#panel-activity").getAttribute("data-enter"), "forward");
  equal(await page.locator("#panel-activity").evaluate((element) => getComputedStyle(element).animationName), "page-panel-enter");
  await page.keyboard.press("ArrowLeft");
  equal(await page.locator("#tab-pomodoro").getAttribute("aria-selected"), "true");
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
  await second.route("**/api/latest-release", (route) => route.fulfill({ json: { version: null } }));
  await second.goto(base);
  await ready(second);
  await second.getByRole("button", { name: "Pause timer", exact: true }).waitFor();
  await verifyMobileStudyPages(second);
  equal(await second.locator(".site-footer-latest").textContent(), "—", "An unavailable release keeps the installed build visible");
  equal(await second.locator("html").getAttribute("lang"), "en", "A new device uses server language, never browser language");
  ok(Math.abs(countdownSeconds(await page.getByTestId("countdown").textContent()) - countdownSeconds(await second.getByTestId("countdown").textContent())) <= 2,
    "The same session stays aligned across devices despite client clock skew");
  await second.getByRole("button", { name: "Pause timer", exact: true }).click();
  await second.getByRole("button", { name: "Resume", exact: true }).waitFor();
  await page.getByRole("button", { name: "Resume", exact: true }).waitFor();
  let paused = (await snapshot()).timer.remainingMs;
  await page.reload();
  await ready(page);
  equal((await snapshot()).timer.remainingMs, paused);
  equal(await page.getByTestId("countdown").textContent(), await second.getByTestId("countdown").textContent());

  const locales = [
    { code: "it", heading: "Benvenuto su Dyntick.", activity: "Attività di studio", pause: "Metti in pausa", resume: "Riprendi", save: "Salva preferenze", sound: "Suono a fine intervallo", dark: "Passa al tema scuro", light: "Passa al tema chiaro", year: "Anno attività" },
    { code: "de", heading: "Willkommen bei Dyntick.", activity: "Lernaktivität", pause: "Timer pausieren", resume: "Fortsetzen", save: "Einstellungen speichern", sound: "Ton am Ende jedes Intervalls", dark: "Zum dunklen Design wechseln", light: "Zum hellen Design wechseln", year: "Aktivitätsjahr" },
    { code: "es", heading: "Te damos la bienvenida a Dyntick.", activity: "Actividad de estudio", pause: "Pausar el temporizador", resume: "Continuar", save: "Guardar preferencias", sound: "Sonido al terminar cada intervalo", dark: "Cambiar al tema oscuro", light: "Cambiar al tema claro", year: "Año de actividad" },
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
    await page.locator('input[name="focusMinutes"]').fill("30");
    await page.getByRole("button", { name: locale.save, exact: true }).click();
    await ready(page);
    equal((await snapshot()).preferences.focusMinutes, 30);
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
    const save = page.getByRole("button", { name: locale.save, exact: true });
    await save.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${output}/${locale.code}-settings-mobile.png`, fullPage: true, animations: "disabled" });
    await save.click();
    await ready(page);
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
  const laterDevice = await browser.newContext({ viewport: { width: 1024, height: 768 } });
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
  equal(await page.locator('.activity-year .select-trigger svg[data-icon="calendar"]').count(), 1);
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
  await milestonesDialog.waitFor();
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
  await milestonesDialog.waitFor({ state: "hidden" });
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
  const timeTracking = page.getByRole("region", { name: "Daily focus trends", exact: true });
  const chartTooltip = page.locator(".chart-pointer-tooltip");
  equal(await chartTooltip.count(), 0);
  const expectedTracking = await page.evaluate((activity) => {
    const date = new Date();
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const minutes = Object.values(activity.entries).reduce((total, entry) =>
      new Date(entry.completedAt).toDateString() === date.toDateString() ? total + entry.minutes : total, 0);
    return { month, day: date.getDate(), minutes };
  }, populated.activity);
  equal(await timeTracking.getAttribute("data-month"), expectedTracking.month);
  const trackedDays = timeTracking.locator("[data-tracking-day]");
  const todayTracking = timeTracking.locator(`[data-tracking-day="${expectedTracking.day}"][data-minutes="${expectedTracking.minutes}"]`);
  await todayTracking.waitFor();
  const focusHours = timeTracking.getByRole("region", { name: "Study patterns by time of day", exact: true });
  const timelineDays = focusHours.locator("[data-focus-day]");
  equal(await timelineDays.count(), expectedTracking.day);
  deepEqual(await focusHours.locator(".focus-hours-scale span").allTextContents(),
    ["24:00", "18:00", "12:00", "06:00", "00:00"]);
  equal(await focusHours.locator(".focus-hours-guides span").count(), 5);
  ok(await focusHours.locator(".focus-hours-guides span").evaluateAll(guides =>
    guides.every((guide) => getComputedStyle(guide).borderBlockStartStyle === "solid")), "The timeline uses solid gridlines");
  const typicalHoursLegend = focusHours.locator(".focus-hours-band-legend").filter({ hasText: "Typical study hours" });
  await typicalHoursLegend.waitFor();
  match(await typicalHoursLegend.locator("strong").innerText(), /^\d{2}:\d{2}–\d{2}:\d{2}$/, "The legend displays the typical study hours as a local time range");
  await focusHours.locator(".focus-hours-note").filter({ hasText: "50% inside the band" }).waitFor();
  ok(await focusHours.locator(".focus-hours-band").evaluate((band) => {
    const style = getComputedStyle(band);
    return style.borderBlockStartStyle === "dashed" && style.borderBlockEndStyle === "dashed" &&
      band.getBoundingClientRect().width === band.parentElement!.getBoundingClientRect().width;
  }), "The typical study band spans the plot between dashed guides");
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
  const hoverChartColumn = async (column: Locator) => {
    await column.evaluate(async (element) => {
      element.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
      // Flush scroll events first so they cannot clear the subsequent hover.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    const bounds = await column.boundingBox();
    ok(bounds);
    const x = Math.round(bounds.x + bounds.width / 2);
    for (const fraction of [.4, .6]) {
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
  await chartTooltip.waitFor();
  equal(await chartTooltip.locator("span").count(), 0, "The timeline tooltip shows only the date");
  ok(await floatingBar.getAttribute("title"), "The bar still exposes its time range");
  await page.mouse.move(0, 0);
  await timeTracking.and(page.locator('[data-hovering-day="false"]')).waitFor();
  await chartTooltip.waitFor({ state: "hidden" });
  if (expectedTracking.day > 1) {
    await timelineDays.last().press("ArrowLeft");
    equal(await timelineDays.nth(expectedTracking.day - 2).getAttribute("aria-pressed"), "true");
    equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
  }
  const verifyTrackingColors = async () => {
    equal(await timeTracking.locator(".time-tracking-lines path").count(), 2, "The average has a single outline");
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
      const averageKey = getComputedStyle(card.querySelector(".time-tracking-key-average")!).backgroundColor;
      const bars = getComputedStyle(card.querySelector(".time-tracking-key-bars")!).backgroundColor;
      return average.stroke === averageKey && average.stroke !== bars && average.strokeWidth === "1.8px" &&
        curve.getAttribute("d") === outline.getAttribute("d") && outlineStyle.stroke === plot && outlineStyle.strokeWidth === "3.3px";
    }), "The average and its legend use the palette, with a thin plot-colored outline along the curve");
  };
  await verifyTrackingColors();
  equal(await trackedDays.count(), expectedTracking.day, "Future days may appear on the axis but never have tracked totals");
  await timeTracking.getByText("7-day average", { exact: false }).waitFor();
  await timeTracking.getByText("All-time daily high", { exact: false }).filter({ hasText: "360 min" }).waitFor();
  await timeTracking.locator(".time-tracking-record").waitFor({ state: "attached" });
  if (expectedTracking.day > 1) {
    await trackedDays.last().focus();
    await page.keyboard.press("ArrowLeft");
    equal(await trackedDays.nth(expectedTracking.day - 2).getAttribute("aria-pressed"), "true");
    equal(await page.locator("#tab-activity").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowRight");
  }
  const nextActivityYear = String(Number(expectedTracking.month.slice(0, 4)) + 1);
  const activityCalendar = page.getByTestId("activity-calendar");
  await chooseOption(page, "Activity year", nextActivityYear);
  equal(await streakCount.textContent(), currentStreak, "The current streak is independent of the selected year");
  equal(await activityCalendar.locator(".calendar-month").count(), 12);
  equal(await activityCalendar.locator("button.activity-cell").count(), 0, "The next year only shows future days");
  equal(await timeTracking.getAttribute("data-month"), `${nextActivityYear}-01`);
  await chooseOption(page, "Tracking month", "February", timeTracking);
  equal(await timeTracking.getAttribute("data-month"), `${nextActivityYear}-02`);
  equal(await trackedDays.count(), 0);
  await focusHours.getByText("No recorded focus time this month.", { exact: true }).waitFor();
  await chooseOption(page, "Activity year", String(recordYear));
  if (recordYear === today.getFullYear() && today.getMonth() !== 0) {
    await chooseOption(page, "Tracking month", "January", timeTracking);
  }
  await statsCard.getByText(`Best day in ${recordYear}`, { exact: true }).waitFor();
  await statsCard.locator(`time[datetime="${recordYear}-01-20"]`).waitFor();
  equal(await timeTracking.getAttribute("data-month"), `${recordYear}-01`);
  equal(await trackedDays.count(), 31);
  await timeTracking.locator('[data-tracking-day="15"][data-minutes="50"]').waitFor();
  const legacyBlock = focusHours.locator('[data-focus-day="18"] .focus-hours-bar');
  await legacyBlock.and(page.locator('[data-start-minute="460"][data-end-minute="755"]')).waitFor();
  equal(await legacyBlock.count(), 1, "Short gaps form one continuous study block");
  ok(await legacyBlock.evaluate((bar) => {
    const key = bar.closest(".focus-hours")!.querySelector(".time-tracking-key-bars")!;
    return bar.childElementCount === 0 && getComputedStyle(bar).backgroundColor === getComputedStyle(key).backgroundColor;
  }), "The continuous study block has one fill that matches the legend");
  await timeTracking.locator('[data-tracking-day="18"][data-minutes="240"]').waitFor();
  await chooseOption(page, "Tracking month", "February", timeTracking);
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
  await dayDetails.locator(".day-summary p").filter({ hasText: /2 sessions.*50 min/ }).waitFor();
  ok(await dayDetails.evaluate((details) => {
    const history = details.querySelector(".day-records")!.getBoundingClientRect();
    const summary = details.querySelector(".day-summary")!.getBoundingClientRect();
    return history.right < summary.left;
  }), "The session history sits to the left of the selected day summary");
  const daySessions = dayDetails.getByRole("list").getByRole("listitem");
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
  await chooseOption(page, "Activity year", String(today.getFullYear()));
  if (recordYear === today.getFullYear() && today.getMonth() !== 1) {
    const currentMonthName = new Intl.DateTimeFormat("en-US", { month: "long" }).format(today);
    await chooseOption(page, "Tracking month", currentMonthName, timeTracking);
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
  const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long" });
  if (previewYear >= FIRST_ACTIVITY_YEAR) {
    if (previewYear !== today.getFullYear()) await chooseOption(page, "Activity year", String(previewYear));
    await chooseOption(page, "Tracking month", monthFormat.format(previewMonth), timeTracking);
    await timeTracking.locator(".time-tracking-bar").nth(5).waitFor();
    await focusHours.locator(".focus-hours-bar").nth(5).waitFor();
  }
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.screenshot({ path: `${output}/history-desktop-dark.png`, fullPage: true, animations: "disabled" });
  if (previewYear >= FIRST_ACTIVITY_YEAR) {
    if (previewYear !== today.getFullYear()) await chooseOption(page, "Activity year", String(today.getFullYear()));
    await chooseOption(page, "Tracking month", monthFormat.format(today), timeTracking);
  }
  await showStudyPage(second, "activity");
  await second.getByRole("heading", { name: "Study activity", exact: true }).waitFor();
  await chooseOption(second, "Activity year", String(recordYear));
  await second.waitForFunction(key => document.querySelector(`[data-day="${key}"]`)?.getAttribute("data-count") === "2", olderDate);
  await second.locator(`[data-day="${olderDate}"]`).click();
  const mobileDayDetails = second.getByTestId("activity-day-details");
  await mobileDayDetails.locator(".day-summary p").filter({ hasText: /2 sessions.*50 min/ }).waitFor();
  await second.setViewportSize({ width: 320, height: 740 });
  await verifyActivityCalendar(second, 6);
  ok(await mobileDayDetails.evaluate((details) => {
    const history = details.querySelector(".day-records")!.getBoundingClientRect();
    const summary = details.querySelector(".day-summary")!.getBoundingClientRect();
    return summary.bottom < history.top;
  }), "The selected day summary stacks above the session list on mobile");
  await second.locator(`[data-day="${fullHistoryDate}"]`).tap();
  const fullHistory = mobileDayDetails.getByRole("list");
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
  await chooseOption(second, "Activity year", String(today.getFullYear()));
  equal(Object.keys((await snapshot()).activity.entries).length, Object.keys(populated.activity.entries).length);
  ok(await second.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  const mobileTracking = second.getByRole("region", { name: "Daily focus trends", exact: true });
  await mobileTracking.locator(`[data-tracking-day="${expectedTracking.day}"]`).tap();
  equal(await mobileTracking.locator(`[data-tracking-day="${expectedTracking.day}"]`).getAttribute("aria-pressed"), "true");
  const mobileFocusDay = mobileTracking.locator(`[data-focus-day="${expectedTracking.day}"]`);
  await mobileFocusDay.tap();
  equal(await mobileFocusDay.getAttribute("aria-pressed"), "true");
  await second.screenshot({ path: `${output}/history-mobile-dark.png`, fullPage: true, animations: "disabled" });

  // Move an exam with a desktop drag, then assign it on the narrow second device.
  await showStudyPage(page, "planning");
  await page.getByRole("heading", { name: "Exam Session", exact: true }).waitFor();
  await page.locator('.planning-intro .study-card-note svg[data-icon="info"]').waitFor();
  equal(await page.locator('.planning-year .select-trigger svg[data-icon="calendar"]').count(), 1);
  equal(await page.getByRole("region", { name: "Unscheduled", exact: true }).locator('svg[data-icon="calendar-pending"]').count(), 1);
  deepEqual(await page.locator(".exam-extra-zones .exam-zone").evaluateAll((zones) =>
    zones.map((zone) => getComputedStyle(zone).borderTopWidth)), ["0px", "0px"]);
  ok(await page.locator(".planning-header").evaluate((header) => {
    const intro = header.querySelector(".planning-intro")!.getBoundingClientRect();
    const controls = header.querySelector(".planning-controls")!.getBoundingClientRect();
    return intro.right <= controls.left && Math.abs((intro.top + intro.bottom) - (controls.top + controls.bottom)) <= 2;
  }), "The Planning copy and controls share one centered row on desktop");
  await ready(page);
  const yearPicker = page.getByRole("combobox", { name: "Academic year", exact: true });
  const currentAcademicYear = (await yearPicker.textContent())?.trim() ?? "";
  const planningYear = Number(currentAcademicYear.split("–")[0]);
  ok(planningYear >= 2026);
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
  ok(await academicYearMenu.getByRole("option").evaluateAll(options => options.length > 0 &&
    options.every(option => Number(option.textContent?.trim().split("–")[0]) >= 2026)), "Planning offers years from launch onward");
  await page.keyboard.press("Escape");
  await academicYearMenu.waitFor({ state: "hidden" });
  await action({ type: "exam.update", id: "browser-upcoming-exam", patch: { completed: true } });
  await nextExamCard.getByText("No upcoming exam dates", { exact: true }).waitFor();
  await action({ type: "exam.delete", id: "browser-upcoming-exam" });
  const examName = "Operating Systems, Concurrent Programming and Cloud Distributed Systems Security";
  equal(examName.length, MAX_EXAM_NAME_LENGTH);
  await page.getByRole("button", { name: "Add exam", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.locator('.exam-editor-header svg[data-icon="plus"]').waitFor();
  await verifyCenteredFooterLabels(editor.locator(".exam-editor-actions"));
  equal(await editor.getByRole("switch", { name: "Mark exam as completed", exact: true }).isChecked(), false);
  const nameField = editor.getByLabel("Exam name");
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
  equal(await examDateField.getAttribute("placeholder"), "dd/mm/yyyy");
  await examDateField.fill(`31/02/${planningYear + 1}`);
  ok(await addExam.isDisabled(), "Invalid calendar dates cannot be saved");
  await examDateField.fill(`11/02/${planningYear + 1}`);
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
  await openCalendar.click();
  const examCalendar = page.getByRole("dialog", { name: "Exam date", exact: true });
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
  await examCalendar.waitFor({ state: "hidden" });
  equal(await examDateField.inputValue(), europeanDate);
  await openCalendar.click();
  await examCalendar.waitFor();
  await page.keyboard.press("Escape");
  await examCalendar.waitFor({ state: "hidden" });
  equal(await openCalendar.evaluate((button) => button === document.activeElement), true, "Closing the calendar restores focus to its trigger");
  await addExam.click();
  await editor.waitFor({ state: "hidden" });
  const unassigned = page.getByRole("region", { name: "Unscheduled", exact: true });
  const winter = page.getByRole("region", { name: "Winter session", exact: true });
  await unassigned.getByRole("button", { name: examName })
    .dragTo(winter.getByText("No exams planned", { exact: true }));
  const winterTile = winter.getByRole("button", { name: examName });
  await winterTile.getByText("9 CFU", { exact: true }).waitFor();
  const winterDate = winterTile.locator(dateOnTile);
  await winterDate.filter({ hasText: europeanDate }).waitFor();
  const winterTotals = winter.getByTestId("exam-zone-totals");
  await winterTotals.getByText("1 exam", { exact: true }).waitFor();
  await winterTotals.getByText("9 CFU", { exact: true }).waitFor();
  equal(await unassigned.getByRole("button").count(), 0);
  await workloadCard.locator(".exam-workloads").getByText("Light", { exact: true }).waitFor();
  await action({ type: "exam.create", exam: { id: "browser-extra-exam", name: "Algorithms", academicYear: planningYear, session: "winter", credits: 16 } });
  await winterTotals.getByText("2 exams", { exact: true }).waitFor();
  await winterTotals.getByText("25 CFU", { exact: true }).waitFor();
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
  await monthsEditor.waitFor({ state: "hidden" });
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  await chooseOption(page, "Credit system", "CATS");
  await chooseOption(page, "Date format", "American (mm/dd/yyyy)");
  await page.getByRole("button", { name: "Save preferences", exact: true }).click();
  await ready(page);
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
  ok(await sharedTile.evaluate((tile) => tile.scrollWidth <= tile.clientWidth && tile.scrollHeight <= tile.clientHeight),
    "An exam tile with a long name fits on a narrow phone");
  await sharedTile.tap();
  const mobileEditor = second.getByRole("dialog", { name: "Edit exam", exact: true });
  const mobileDateField = mobileEditor.getByLabel("Exam date", { exact: true });
  equal(await mobileDateField.inputValue(), americanDate);
  await mobileEditor.getByRole("button", { name: "Open calendar", exact: true }).tap();
  const mobileCalendar = second.getByRole("dialog", { name: "Exam date", exact: true });
  const yearField = mobileCalendar.getByRole("spinbutton", { name: "Year", exact: true });
  await yearField.fill(String(planningYear + 2));
  await chooseOption(second, "Month", "March", mobileCalendar);
  await mobileCalendar.getByRole("button", { name: new RegExp(`12 March ${planningYear + 2}$`) }).tap();
  await mobileCalendar.waitFor({ state: "hidden" });
  equal(await mobileDateField.inputValue(), `03/12/${planningYear + 2}`);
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
  await workloadCard.locator('.exam-workloads [data-workload="heavy"]').filter({ hasText: /^Heavy$/ }).waitFor();
  await winterTotals.getByText("16 CATS", { exact: true }).waitFor();
  const completedExams = page.getByRole("region", { name: "Completed", exact: true });
  await resitTile.dragTo(completedExams.getByText("No completed exams", { exact: true }));
  const completedTile = completedExams.getByRole("button", { name: examName });
  await completedExams.getByTestId("exam-zone-totals").getByText("100 CATS", { exact: true }).waitFor();
  await completedTile.locator(dateOnTile).waitFor();
  await resitTotals.getByText("0 exams", { exact: true }).waitFor();
  const resitWorkload = workloads.locator(":scope > div").filter({ hasText: "Resit session" });
  await resitWorkload.getByText("0 CATS", { exact: true }).waitFor();
  await resitWorkload.getByText("No credits", { exact: true }).waitFor();
  await page.reload();
  await ready(page);
  equal(new URL(page.url()).hash, "#planning");
  await completedTile.locator(dateOnTile).waitFor();
  const mobileCompleted = second.getByRole("region", { name: "Completed", exact: true });
  await mobileCompleted.getByRole("button", { name: examName }).tap();
  const completionSwitch = mobileEditor.getByRole("switch", { name: "Mark exam as completed", exact: true });
  equal(await completionSwitch.isChecked(), true);
  await verifySoftSwitches(completionSwitch);
  await completionSwitch.tap();
  equal(await completionSwitch.isChecked(), false);
  await mobileEditor.getByRole("button", { name: "Save exam", exact: true }).tap();
  await mobileEditor.waitFor({ state: "hidden" });
  await resitTotals.getByText("100 CATS", { exact: true }).waitFor();
  await resitTile.locator(dateOnTile).waitFor();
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
  const syncBadge = page.getByTestId("sync-status").locator(".sync-badge");
  equal(await syncBadge.textContent(), "Synced");
  equal(await syncBadge.locator("svg").getAttribute("data-icon"), "check");
  await page.route("**/api/**", route => route.abort("connectionfailed"));
  await page.locator('[data-testid="sync-status"][data-sync-state="offline"]').waitFor();
  equal(await syncBadge.textContent(), "Unsynced");
  equal(await syncBadge.locator("svg").getAttribute("data-icon"), "close");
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
  const preferredPlanningYear = `${planningYear + 1}–${planningYear + 2}`;
  await chooseOption(page, "Default planning year", preferredPlanningYear);
  const beforeYearSave = await snapshot();
  equal(beforeYearSave.preferences.activityYear, null);
  equal(beforeYearSave.preferences.planningYear, null);
  await page.getByRole("button", { name: "Save preferences", exact: true }).click();
  await page.waitForFunction((revision) =>
    Number(document.querySelector<HTMLElement>(".app-shell")?.dataset.revision) > revision, beforeYearSave.revision);
  await ready(page);
  const savedPreferences = (await snapshot()).preferences;
  equal(savedPreferences.activityYear, recordYear);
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
  await yearPicker.filter({ hasText: preferredPlanningYear }).waitFor();
  await showStudyPage(second, "planning");
  await second.getByRole("combobox", { name: "Academic year", exact: true }).filter({ hasText: preferredPlanningYear }).waitFor();
  await showStudyPage(page, "activity");
  await page.reload();
  await ready(page);
  await page.getByRole("combobox", { name: "Activity year", exact: true }).filter({ hasText: String(recordYear) }).waitFor();
  await streakDates.nth(1).waitFor();
  ok(await streakDates.evaluateAll(dates => dates.every(date =>
    date.textContent === date.getAttribute("datetime")!.replaceAll("-", "/"))), "The longest streak uses the saved Asian date format");
  if (recordYear === today.getFullYear() && today.getMonth() !== 0) {
    await chooseOption(page, "Tracking month", "January", timeTracking);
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
  await second.getByRole("combobox", { name: "Activity year", exact: true }).filter({ hasText: String(recordYear) }).waitFor();

  // Restore the current year along with the other Settings defaults.
  await showStudyPage(page, "settings");
  equal(await keepTimeProportion.isChecked(), true);
  equal(await shortDuration.inputValue(), "9");
  equal(await longDuration.inputValue(), "27");
  await keepTimeProportion.click();
  await shortDuration.fill("7");
  await longDuration.fill("12");
  await focusDuration.fill("35");
  equal(await shortDuration.inputValue(), "7");
  equal(await longDuration.inputValue(), "12");
  const beforeRestore = await snapshot();
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  const restoreDefaults = page.getByRole("button", { name: "Hold to restore defaults", exact: true });
  await page.mouse.move(0, 0);
  await restoreDefaults.click();
  await examPeriods.getByText("Dec–Feb", { exact: true }).waitFor();
  await restoreDefaults.hover();
  await page.mouse.down();
  await examPeriods.getByText("Jan–Feb", { exact: true }).waitFor();
  await verifyHoldFeedbackCleared(restoreDefaults);
  await page.mouse.up();
  await page.getByRole("combobox", { name: "Date format", exact: true }).filter({ hasText: "European (dd/mm/yyyy)" }).waitFor();
  await page.getByRole("combobox", { name: "Hour format", exact: true }).filter({ hasText: "24-hour" }).waitFor();
  await page.getByRole("combobox", { name: "Default activity year", exact: true }).filter({ hasText: "Current year" }).waitFor();
  await planningSettings.getByRole("combobox", { name: "Default planning year", exact: true })
    .filter({ hasText: "Current academic year" }).waitFor();
  deepEqual((await snapshot()).sessionMonths, beforeRestore.sessionMonths, "Restore updates only the Settings draft until saved");
  const savePreferencesButton = page.getByRole("button", { name: "Save preferences", exact: true });
  const saveFeedback = page.locator('.settings-footer .settings-save-feedback[role="status"]');
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
  await page.route("**/api/action", async (route) => {
    await saveGate;
    await route.continue();
  }, { times: 1 });
  try {
    await savePreferencesButton.click();
    await saveFeedback.getByText("Saving preferences…", { exact: true }).waitFor();
    ok(await savePreferencesButton.isDisabled(), "The save button is disabled while the request is pending");
  } finally {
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
  deepEqual(afterRestore.sessionMonths, DEFAULT_SESSION_MONTHS);
  equal(afterRestore.preferences.dateFormat, "dmy");
  equal(afterRestore.preferences.hourFormat, "24h");
  equal(afterRestore.preferences.durationProportions, null);
  equal(afterRestore.preferences.activityYear, null);
  equal(afterRestore.preferences.planningYear, null);
  deepEqual(afterRestore.timer, beforeRestore.timer, "Saving defaults preserves the paused timer");
  await savedMessage.waitFor({ state: "detached", timeout: 6500 });
  await savePreferencesButton.click();
  await savedMessage.waitFor();
  await page.locator('input[name="focusMinutes"]').fill(String(DEFAULT_PREFERENCES.focusMinutes + 1));
  await savedMessage.waitFor({ state: "hidden" });
  await showStudyPage(second, "planning");
  await second.getByRole("combobox", { name: "Academic year", exact: true }).filter({ hasText: currentAcademicYear }).waitFor();
  await mobileWinter.getByText("Jan–Feb", { exact: true }).waitFor();
  await secondDevice.close();
  await desktop.close();
  deepEqual(errors, [], "No runtime errors or external resource requests are allowed");
  console.log("Browser checks passed: real SQLite migration and deduplication, two independent devices, shared active/paused timer, server clock skew correction, saved EN/IT/DE/ES preferences, themes, responsive cycles and settings, keyboard navigation, preserved legacy backups, merged history, calendar keyboard access, offline/reconnect and idempotent lost-response recovery. Main-page light and dark screenshots captured from this build.");
} finally {
  await browser.close();
}
