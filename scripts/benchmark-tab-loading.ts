import { equal, ok } from "node:assert/strict";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import type { Snapshot } from "../src/protocol.ts";
import { ONBOARDING_SEEN_KEY } from "../src/storage.ts";

const builds = [
  { name: "Prefetch", url: "http://127.0.0.1:18084" },
  { name: "Single bundle", url: "http://127.0.0.1:18085" },
] as const;
const networks = [
  { name: "Wi-Fi", latency: 12, download: 30_000_000, upload: 10_000_000 },
  { name: "4G", latency: 150, download: 1_600_000, upload: 750_000 },
] as const;
const entries = ["dashboard", "activity"] as const;
const rounds = 10;
const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const cpuThrottle = 4;
const browser = await chromium.launch();
const browserVersion = browser.version();

async function seedData() {
  const now = Date.now();
  const entries = Object.fromEntries(Array.from({ length: 60 }, (_, index) => {
    const id = `benchmark-focus-${index}`;
    const completedAt = now - Math.floor(index / 3) * 86_400_000 - (index % 3) * 3_600_000;
    return [id, { id, completedAt, minutes: 25 }];
  }));
  for (const { url } of builds) {
    const response = await fetch(`${url}/api/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dyntick-Request": "1", Origin: url },
      body: JSON.stringify({ requestId: crypto.randomUUID(), activity: { version: 1, entries } }),
    });
    equal(response.status, 200, await response.clone().text());
    const snapshot = await response.json() as Snapshot;
    equal(Object.keys(snapshot.activity.entries).length, Object.keys(entries).length);
  }
}

async function measure(build: typeof builds[number], network: typeof networks[number], entry: typeof entries[number], round: number) {
  const context = await browser.newContext({ ...mobile, locale: "en-GB", timezoneId: "UTC" });
  try {
    await context.addInitScript(({ seenKey, entry }) => {
      localStorage.setItem(seenKey, "seen");
      const markPanelWhenDrawn = (page: string, mark: string) => {
        const check = () => {
          const panel = document.getElementById(`panel-${page}`);
          if (panel && !panel.hidden && panel.firstElementChild) {
            // A second frame allows the newly present panel to be painted.
            requestAnimationFrame(() => performance.mark(mark));
          } else {
            requestAnimationFrame(check);
          }
        };
        requestAnimationFrame(check);
      };
      markPanelWhenDrawn(entry, "entry-panel");
      if (entry === "dashboard") document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element) || !event.target.closest("#tab-activity")) return;
        performance.mark("activity-tap");
        markPanelWhenDrawn("activity", "activity-panel");
      }, { capture: true });
    }, { seenKey: ONBOARDING_SEEN_KEY, entry });
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send("Network.enable");
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: network.latency,
      downloadThroughput: network.download / 8,
      uploadThroughput: network.upload / 8,
    });
    await session.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
    await page.goto(`${build.url}/#${entry}`, { waitUntil: "commit" });
    await page.waitForFunction(() => performance.getEntriesByName("entry-panel").length > 0);
    if (entry === "dashboard") {
      await page.locator("#tab-activity").tap();
      await page.waitForFunction(() => performance.getEntriesByName("activity-panel").length > 0);
    }
    return await page.evaluate(({ build, network, entry, round }) => {
      const time = (mark: string) => performance.getEntriesByName(mark)[0]?.startTime ?? null;
      const entryPanelMs = time("entry-panel")!;
      const tapAt = time("activity-tap");
      const openedAt = time("activity-panel");
      const jsBytesAtEntry = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((resource) => new URL(resource.name).pathname.endsWith(".js") && resource.responseEnd <= entryPanelMs)
        .reduce((bytes, resource) => bytes + resource.transferSize, 0);
      return { build, network, entry, round, entryPanelMs, jsBytesAtEntry, tapAtMs: tapAt,
        tapToActivityMs: openedAt === null || tapAt === null ? null : openedAt - tapAt };
    }, { build: build.name, network: network.name, entry, round });
  } finally {
    await context.close();
  }
}

function percentile(values: number[], fraction: number) {
  ok(values.length > 0);
  const sorted = values.slice().sort((left, right) => left - right);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
}

const samples: Awaited<ReturnType<typeof measure>>[] = [];
try {
  await seedData();
  for (const network of networks) {
    for (const entry of entries) {
      // Warm the server and browser process without reusing any measured browser context.
      for (const build of builds) await measure(build, network, entry, 0);
      for (let round = 1; round <= rounds; round++) {
        const order = round % 2 === 0 ? builds.slice().reverse() : builds;
        for (const build of order) samples.push(await measure(build, network, entry, round));
      }
    }
  }
} finally {
  await browser.close();
}

const milliseconds = (values: number[]) => `${Math.round(percentile(values, .5))} / ${Math.round(percentile(values, .9))}`;
const rows = networks.flatMap(({ name: network }) => entries.flatMap((entry) => builds.map(({ name: build }) => {
  const group = samples.filter((sample) => sample.network === network && sample.entry === entry && sample.build === build);
  const entryTimes = group.map((sample) => sample.entryPanelMs);
  const tapTimes = group.flatMap(({ tapToActivityMs }) => tapToActivityMs === null ? [] : [tapToActivityMs]);
  const js = percentile(group.map((sample) => sample.jsBytesAtEntry), .5) / 1024;
  return `| ${network} | ${entry === "dashboard" ? "Dashboard" : "Activity link"} | ${build} | ${milliseconds(entryTimes)} | ${tapTimes.length ? milliseconds(tapTimes) : "—"} | ${js.toFixed(1)} |`;
})));

const summary = [
  "## Cold-cache mobile tab loading",
  "",
  `Chromium ${browserVersion}, 390×844, touch input, ${cpuThrottle}× CPU slowdown, ${rounds} cold runs per row.`,
  "Both builds use the same synthetic focus history. The Activity tap is made as soon as Dashboard is visible.",
  "",
  "| Network | Entry | Build | Panel visible (median / p90 ms) | Tap to Activity (median / p90 ms) | JS received before entry (median KiB) |",
  "|---|---|---|---:|---:|---:|",
  ...rows,
  "",
].join("\n");

const output = ".ci-output/tab-loading-benchmark";
await mkdir(output, { recursive: true });
await writeFile(`${output}/samples.json`, JSON.stringify({ mobile, cpuThrottle, networks, samples }, null, 2));
await writeFile(`${output}/summary.md`, summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
