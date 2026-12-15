import { deepEqual, equal, ok } from "node:assert/strict";
import type { Page } from "playwright";
import type { Snapshot } from "../src/protocol.ts";

async function afterLayout(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

// React reports errors caught by a page boundary via the console, not pageerror.
// Collect the original stack in the isolated browser test, never in the app.
export function tracePomodoro(page: Page) {
  page.on("console", async message => {
    if (message.type() !== "error") return;
    // Keep the message even if React unmounts the panel before we get its stack.
    if (message.args().length) console.error("Browser console", message.text());
    for (const arg of message.args()) {
      const stack = await arg.evaluate(value => value instanceof Error ? value.stack : null).catch(() => null);
      if (stack) console.error("Browser exception", stack);
    }
  });
  page.on("pageerror", error => console.error("Uncaught browser exception", error.stack));
}

export async function checkPomodoro(page: Page, theme: "dark" | "light", step: string) {
  const view = await page.evaluate(() => {
    const panel = document.querySelector("#panel-pomodoro");
    const timer = panel?.querySelector('[data-testid="countdown"]');
    const cycle = panel?.querySelector(".cycle-map-viewport");
    const widths = (window as Window & { cycleWidths?: number[] }).cycleWidths ??= [];
    if (cycle && !widths.length) {
      widths.push(cycle.clientWidth);
      new ResizeObserver(() => {
        widths.push(cycle.clientWidth);
        if (widths.length > 6) widths.shift();
      }).observe(cycle);
    }
    return {
      theme: document.documentElement.dataset.theme,
      width: innerWidth,
      cycleWidth: cycle?.clientWidth,
      widths,
      nodes: panel?.querySelectorAll(".cycle-node").length,
      countdown: timer?.textContent,
      visible: !!timer?.getClientRects().length,
      fallback: !!panel?.querySelector(":scope > .sync-alert"),
    };
  });
  const context = `${step} (${theme}): ${JSON.stringify(view)}`;
  equal(view.theme, theme, context);
  ok(!view.fallback && view.visible && view.countdown && view.cycleWidth && view.nodes === 8, context);
  return view.countdown;
}

async function checkTemporaryCollapse(page: Page, countdown: string) {
  const map = page.getByTestId("cycle-map");
  const layoutWidth = () => map.locator("svg.cycle-map-track").evaluate(svg =>
    (svg as SVGSVGElement).viewBox.baseVal.width);
  const waitForLayout = () => page.waitForFunction(() => {
    const cycle = document.querySelector(".cycle-map-viewport");
    const track = cycle?.querySelector<SVGSVGElement>(".cycle-map-track");
    return !!cycle && track?.viewBox.baseVal.width === cycle.clientWidth;
  });
  await waitForLayout();
  const wide = await layoutWidth();
  // Reproduce the transient width recorded on Chromium during the theme toggle.
  await map.evaluate(element => { element.style.width = "16px"; });
  await afterLayout(page);
  equal(await checkPomodoro(page, "light", "During a temporary cycle collapse"), countdown);
  equal(await map.evaluate(element => element.clientWidth), 16);
  equal(await layoutWidth(), wide, "Retain the last usable cycle layout");
  await map.evaluate(element => { element.style.removeProperty("width"); });
  await page.setViewportSize({ width: 320, height: 844 });
  await waitForLayout();
  ok(await layoutWidth() < wide, "Accept the next usable layout");
  equal(await checkPomodoro(page, "light", "After the cycle layout recovers"), countdown);
  console.log("Passed Pomodoro recovery after a temporary 16px cycle layout");
}

// Run last against each isolated build. The clock of this fixture is fixed.
export async function exerciseThemeChanges(page: Page) {
  tracePomodoro(page);
  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.locator("#tab-pomodoro").click();
  await page.locator("#pomodoro-primary-action").waitFor();
  const action = async (selector: string) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/api/action") && r.request().method() === "POST"),
      page.locator(selector).click(),
    ]);
    equal(response.status(), 200);
    const state = await response.json() as Snapshot;
    await page.locator(`.app-shell[data-revision="${state.revision}"] [data-sync-state="saved"]`).waitFor();
    return state;
  };
  const toggle = ".theme-button";
  if (await page.locator("html").getAttribute("data-theme") !== "light") await action(toggle);
  const widths = [1440, 1440, 390, 320, 680, 681, 900, 901];
  for (const status of ["idle", "running", "paused"] as const) {
    if (status !== "idle") await action("#pomodoro-primary-action");
    const snapshot = await (await page.request.get(new URL("/api/state", page.url()).href)).json() as Snapshot;
    equal(snapshot.timer.status, status);
    const before = await checkPomodoro(page, "light", status);
    for (let index = 0; index < 16; index++) {
      const width = widths[index % widths.length];
      await page.setViewportSize({ width, height: width === 1440 ? 1024 : 844 });
      if (index < 2) await page.screenshot({ fullPage: true, animations: "disabled" });
      const theme = index % 2 ? "light" : "dark";
      const step = `${status}, switch ${index + 1}, width ${width}`;
      const next = await action(toggle);
      equal(next.preferences.theme, theme, step);
      deepEqual(next.timer, snapshot.timer, step);
      await page.locator(`html[data-theme="${theme}"]`).waitFor();
      await afterLayout(page);
      equal(await checkPomodoro(page, theme, step), before, step);
    }
    console.log(`Passed 16 Pomodoro theme changes with the timer ${status}`);
  }
  await page.setViewportSize({ width: 1440, height: 1024 });
  await afterLayout(page);
  await checkTemporaryCollapse(page, await checkPomodoro(page, "light", "Before a temporary cycle collapse"));
}
