import { deepEqual, equal, ok } from "node:assert/strict";
import { chromium, firefox, webkit, type Locator, type Page } from "playwright";
import { nextPaint, openDashboard, serveFrontend } from "./frontend-fixture.ts";
import { exerciseThemeChanges } from "./pomodoro-theme.ts";

const engine = [chromium, firefox, webkit].find(item => item.name() === process.env.ENGINE);
ok(engine, "Set ENGINE to chromium, firefox or webkit");
const browser = await engine.launch();

async function settle(target: Locator) {
  await target.waitFor();
  await target.evaluate(async element => {
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
  });
}

async function followPointer(page: Page, anchor: Locator, radius: number) {
  await anchor.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await nextPaint(page);
  const box = await anchor.boundingBox();
  ok(box);
  const x = Math.round(box.x + box.width / 2);
  const center = Math.round(box.y + box.height / 2);
  for (const y of [center - radius, center + radius]) {
    await page.mouse.move(x, y);
    await page.waitForFunction(y => {
      const tip = document.querySelector(".chart-pointer-tooltip:not([data-fading])")?.getBoundingClientRect();
      if (!tip) return false;
      const { clientWidth, clientHeight } = document.documentElement;
      const top = Math.max(8, Math.min(y - tip.height / 2, clientHeight - tip.height - 8));
      return tip.left >= 0 && tip.right <= clientWidth + 1 && Math.abs(tip.top - top) < 1.5;
    }, y);
  }
}

async function dashboard(page: Page) {
  const sync = page.getByTestId("sync-status");
  await sync.press("Enter");
  await settle(page.locator("#sync-storage[open]"));
  await page.keyboard.press("Escape");
  await page.locator("#sync-storage").waitFor({ state: "hidden" });
  ok(await sync.evaluate(button => button === document.activeElement), "Restore focus after dismissal");

  const dates = page.locator(".exam-roadmap-dates > li > time");
  const readDates = () => dates.evaluateAll(items => items.map(item => item.getAttribute("datetime")));
  const month = ["2030-12-06", "2030-12-20"];
  deepEqual(await readDates(), month);
  await page.locator('.exam-roadmap-day[aria-current="date"]').click();
  await page.locator(".exam-roadmap-show-month").waitFor();
  deepEqual(await readDates(), month.slice(1));
  await page.locator(".exam-roadmap-show-month").click();
  await page.locator(".exam-roadmap-agenda-content[data-full-month]").waitFor();
  deepEqual(await readDates(), month);

  const latest = page.locator(".grade-trend-point[data-latest]");
  const tip = page.locator(".grade-trend-tooltip");
  await followPointer(page, latest, 4);
  equal(await tip.locator("time").getAttribute("datetime"), month[1]);
  await page.mouse.move(0, 0);
  await tip.waitFor({ state: "hidden" });
  await latest.press("ArrowLeft");
  await page.locator('.grade-trend-point:focus[tabindex="0"]').waitFor();
  await tip.locator('time[datetime="2030-12-06"]').waitFor();
  await page.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
}

async function activity(page: Page) {
  await page.locator("#tab-activity").click();
  await settle(page.locator("#panel-activity"));
  await page.locator('[data-day="2030-12-01"]').press("ArrowUp");
  await page.locator('[data-day="2030-11-30"]:focus[aria-pressed="true"]').waitFor();
  equal(await page.locator('.activity-cell[tabindex="0"]').count(), 1);
  equal(await page.locator('.activity-cell[aria-pressed="true"]').count(), 1);

  const column = page.locator('[data-focus-day="12"]');
  await followPointer(page, page.locator('[data-tracking-day="12"]'), 30);
  equal(await column.getAttribute("data-highlighted"), "true");
  await page.mouse.move(0, 0);
  const tip = page.locator(".chart-pointer-tooltip");
  await tip.waitFor({ state: "hidden" });
  await column.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await nextPaint(page);
  const block = column.locator(".focus-hours-bar").first();
  await block.hover();
  await tip.locator("dl").waitFor();
  equal(await tip.locator("dt").count(), 3);
  // Moving from a study block to empty space within its own column changes the content.
  const box = await column.boundingBox();
  ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
  await tip.locator(".chart-pointer-tooltip-content > strong").waitFor();
  equal(await tip.locator(".focus-block-tooltip-panel:not([data-exiting])").count(), 0);
  await block.hover();
  await tip.locator(".focus-block-tooltip-panel:not([data-exiting])").waitFor();
  await page.mouse.move(0, 0);
  await tip.waitFor({ state: "hidden" });
}

async function checkPages(url: string, width: number) {
  const { page, context, errors } = await openDashboard(browser, url, width, width === 390);
  try {
    await dashboard(page);
    await activity(page);
    await page.locator("#tab-planning").click();
    await page.locator("#planning-add-exam").click();
    const editor = page.locator("dialog.exam-edit-dialog");
    await settle(editor);
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    await page.locator("#tab-pomodoro").click();
    await page.locator("#pomodoro-primary-action").waitFor();
    deepEqual(errors, []);
    console.log(`Passed dashboard, activity, exam editor and timer navigation at ${width}px`);
  } finally {
    await context.close();
  }
}

async function checkTour(url: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10_000);
  try {
    await page.goto(url);
    await settle(page.locator(".onboarding-dialog"));
    await page.locator(".onboarding-goals button").first().click();
    await page.locator("#tab-settings[data-onboarding-target]").click();
    await page.locator('input[name="focusMinutes"][data-onboarding-target]').waitFor();
    await page.waitForFunction(() => {
      const tip = document.querySelector(".onboarding-guide")?.getBoundingClientRect();
      const control = document.querySelector("[data-onboarding-target]")?.getBoundingClientRect();
      return tip && control && tip.left >= 0 && tip.right <= document.documentElement.clientWidth &&
        tip.top >= 0 && tip.bottom <= innerHeight && (tip.bottom <= control.top || tip.top >= control.bottom);
    });
    console.log("Passed narrow-screen onboarding and settings placement");
  } finally {
    await page.close();
  }
}

async function checkThemes(url: string) {
  const { page, context, errors } = await openDashboard(browser, url, 1440, false);
  try {
    await exerciseThemeChanges(page);
    deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

try {
  const reference = process.env.REFERENCE_DIST;
  const failures: unknown[] = [];
  for (const directory of reference ? [reference, "dist"] : ["dist"]) {
    console.log(engine.name(), browser.version(), directory === reference ? "4.1.0" : "Candidate");
    const app = await serveFrontend(directory);
    try {
      for (const run of [
        () => checkPages(app.url, 1440), () => checkPages(app.url, 390), () => checkTour(app.url),
        // The 4.1.0 reference reproduced the Pomodoro crash in Chromium.
        ...(directory === reference ? [] : [() => checkThemes(app.url)]),
      ]) {
        try {
          await run();
        } catch (error) {
          console.error(error);
          failures.push(error);
        }
      }
    } finally {
      await app.close();
    }
  }
  if (failures.length) throw new AggregateError(failures, "Browser compatibility checks failed");
} finally {
  await browser.close();
}
