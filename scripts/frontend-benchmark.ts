import { deepEqual, equal, ok } from "node:assert/strict";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { chromium, type CDPSession, type Locator, type Page } from "playwright";
import { nextPaint, openDashboard, serveFrontend } from "./frontend-fixture.ts";
import { sliderPreviewBurst } from "./slider-preview.ts";

const rounds = 7;
const moves = 40;
const keys = 12;
const browser = await chromium.launch();
const samples: { build: string; round: number; interaction: string; scriptMs: number; layoutMs: number; layouts: number; trackReads?: number }[] = [];

async function metrics(session: CDPSession) {
  const { metrics } = await session.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}

async function measure(build: string, url: string, round: number) {
  const { page, context, errors } = await openDashboard(browser, url, 1440, true);
  try {
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await session.send("Performance.enable");
    async function record(interaction: string, perform: () => Promise<void | number>) {
      await nextPaint(page);
      const before = await metrics(session);
      const trackReads = await perform();
      await nextPaint(page);
      const after = await metrics(session);
      const scriptMs = 1000 * (after.ScriptDuration - before.ScriptDuration);
      const layoutMs = 1000 * (after.LayoutDuration - before.LayoutDuration);
      const layouts = after.LayoutCount - before.LayoutCount;
      ok(scriptMs > 0 && layoutMs >= 0 && layouts >= 0, `Invalid performance counters for ${interaction}`);
      if (round > 0) samples.push({ build, round, interaction, scriptMs, layoutMs, layouts,
        trackReads: typeof trackReads === "number" ? trackReads : undefined });
    }

    async function sweep(anchor: Locator, radius: number, label: string) {
      await center(page, anchor);
      const bounds = await anchor.boundingBox();
      ok(bounds);
      const x = Math.round(bounds.x + bounds.width / 2);
      const y = Math.round(bounds.y + bounds.height / 2);
      await page.mouse.move(x, y - radius);
      const tip = page.locator(".chart-pointer-tooltip");
      await tip.waitFor();
      const start = await tip.boundingBox();
      ok(start);
      await record(label, () => page.mouse.move(x, y + radius, { steps: moves }));
      const end = await tip.boundingBox();
      ok(end && Math.abs(end.y - start.y - 2 * radius) < 2, `${label} must follow the pointer`);
      await page.mouse.move(0, 0);
      await tip.waitFor({ state: "hidden" });
    }

    equal(await page.locator(".grade-trend-point").count(), 48);
    await sweep(page.locator(".grade-trend-point[data-latest]"), 6, "Grade trend");
    await page.locator("#tab-activity").click();
    await sweep(page.locator('[data-tracking-day="12"]'), 40, "Focus trends");
    const today = page.locator('[data-day="2030-12-20"]');
    await center(page, today);
    await today.focus();
    await record("Calendar", async () => {
      for (let index = 0; index < keys; index++) {
        await page.keyboard.press(index % 2 === 0 ? "ArrowLeft" : "ArrowRight");
        await nextPaint(page);
        const expected = index % 2 === 0 ? "2030-12-13" : "2030-12-20";
        equal(await page.locator('.activity-cell[aria-pressed="true"]').getAttribute("data-day"), expected);
      }
    });
    await page.locator("#tab-planning").click();
    await page.locator("#exam-card-course-0").click();
    const editor = page.locator("dialog.exam-edit-dialog");
    const slider = editor.getByRole("slider", { name: "Grade", exact: true });
    await slider.waitFor();
    const initialGrade = await slider.inputValue();
    await record("Grade preview burst", () => sliderPreviewBurst(slider, moves));
    equal(await slider.inputValue(), initialGrade, "Hovering must not change the grade");
    deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function center(page: Page, locator: Locator) {
  await locator.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await nextPaint(page);
}

const builds: (Awaited<ReturnType<typeof serveFrontend>> & { name: string })[] = [];
try {
  const baseline = process.env.REFERENCE_DIST;
  if (baseline) builds.push({ name: process.env.BASELINE ?? "Reference", ...await serveFrontend(baseline) });
  builds.push({ name: "Candidate", ...await serveFrontend("dist") });
  for (let round = 0; round <= rounds; round++) {
    // Drop the warm-up and alternate paired trials on the same runner.
    for (const build of round % 2 ? builds : [...builds].reverse()) {
      console.log(`Round ${round} / ${rounds}, ${build.name}`);
      await measure(build.name, build.url, round);
    }
  }
} finally {
  await browser.close();
  for (const build of builds) await build.close();
}

const rows = [];
for (const interaction of new Set(samples.map(sample => sample.interaction))) {
  for (const { name } of builds) {
    const group = samples.filter(sample => sample.build === name && sample.interaction === interaction);
    equal(group.length, rounds);
    const median = (metric: "scriptMs" | "layoutMs" | "layouts") =>
      group.map(sample => sample[metric]).sort((a, b) => a - b)[Math.floor(rounds / 2)];
    const reads = group.flatMap(sample => sample.trackReads === undefined ? [] : [sample.trackReads]);
    reads.sort((a, b) => a - b);
    rows.push(`| ${interaction} | ${name} | ${median("scriptMs").toFixed(2)} | ${median("layoutMs").toFixed(2)} | ${median("layouts")} | ${reads[Math.floor(reads.length / 2)] ?? "—"} |`);
  }
}
const summary = [
  "## Frontend interaction costs", "",
  `Chromium ${browser.version()}, 4× CPU slowdown, 1440×900, reduced motion, 6,000 sessions, 48 exams.`,
  `Median totals across ${rounds} runs per build. Each chart uses ${moves} pointer moves. Calendar uses ${keys} key presses. Grade preview uses a synthetic burst of ${moves} pointer events in one frame.`,
  "Script and layout times are Chromium CPU counters for the entire interaction sequence.", "",
  "| Interaction | Build | Script (ms) | Layout (ms) | Layouts | Track reads |", "|---|---|---:|---:|---:|---:|", ...rows, "",
].join("\n");
const output = ".ci-output/frontend-measurements";
await mkdir(output, { recursive: true });
await writeFile(output + "/samples.json", JSON.stringify(samples, null, 2));
await writeFile(output + "/summary.md", summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
