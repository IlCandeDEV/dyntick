import { equal } from "node:assert/strict";
import type { Browser, Page } from "playwright";
import { createApplication } from "../server/app.ts";
import type { Snapshot } from "../src/protocol.ts";
import { ONBOARDING_SEEN_KEY } from "../src/storage.ts";

const day = 86_400_000;
const now = Date.UTC(2030, 11, 20, 20);

async function seed(url: string) {
  async function post(path: string, body: object) {
    const response = await fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dyntick-Request": "1", Origin: url },
      body: JSON.stringify({ requestId: crypto.randomUUID(), ...body }),
    });
    if (!response.ok) throw new Error(await response.text());
    return await response.json() as Snapshot;
  }

  let revision = ((await (await fetch(url + "/api/state")).json()) as Snapshot).revision;
  for (let index = 0; index < 48; index++) {
    const exam = {
      id: `course-${index}`, name: `Course ${index + 1}`, academicYear: 2030, session: null,
      examDate: new Date(now - 14 * index * day).toISOString().slice(0, 10),
      completed: true, grade: `${20 + index % 11}/30`, credits: 3 + 3 * (index % 3),
    };
    const state = await post("/api/action", { revision, action: { type: "exam.create", exam } });
    revision = state.revision;
  }

  const entries = Object.fromEntries(Array.from({ length: 6000 }, (_, index) => {
    const id = `study-${index}`;
    const completedAt = now - Math.floor(index / 4) * day - (index % 4) * 3_600_000;
    return [id, { id, completedAt, minutes: 25 + index % 5 }];
  }));
  const state = await post("/api/import", { activity: { version: 1, entries } });
  equal(state.exams.length, 48);
  equal(Object.keys(state.activity.entries).length, 6000);
}

// A fixed study date keeps the visible calendar, grade points and timeline identical across runs.
export async function serveFrontend(staticDirectory: string) {
  const app = createApplication({
    databasePath: ":memory:", staticDirectory, now: () => now,
    fetchRelease: async () => new Response(null, { status: 503 }),
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  const url = server.url.origin;
  const close = async () => {
    await server.stop(true);
    app.close();
  };
  try {
    await seed(url);
    return { url, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function openDashboard(browser: Browser, url: string, width: number, reducedMotion: boolean) {
  const context = await browser.newContext({
    viewport: { width, height: 900 }, locale: "en-GB", timezoneId: "UTC",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(10_000);
  await page.addInitScript(key => localStorage.setItem(key, "seen"), ONBOARDING_SEEN_KEY);
  await page.clock.setFixedTime(new Date(now));
  await page.goto(url + "/#dashboard");
  await page.locator('.app-shell[data-state-ready="true"]').waitFor();
  await page.locator(".grade-trend-point[data-latest]").waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, context, errors };
}

export async function nextPaint(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
