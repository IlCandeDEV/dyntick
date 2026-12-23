const RELEASES_URL = "https://api.github.com/repos/IlCandeDEV/dyntick/releases";
const CACHE_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;

export type ReleaseFetch = (url: string, init: RequestInit) => Promise<Response>;
type Release = { version: string; tag: string; notes: string | null };

export function createReleaseLookup(fetchRelease: ReleaseFetch = fetch, now = Date.now, version?: string) {
  const url = `${RELEASES_URL}/${version ? `tags/${encodeURIComponent(version)}` : "latest"}`;
  let latest: Release | null = null;
  let refreshAt = 0;
  let pending: Promise<Release | null> | undefined;

  async function refresh() {
    let release: Release | undefined;
    try {
      const response = await fetchRelease(url, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "Dyntick", "X-GitHub-Api-Version": "2026-03-10" },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const data = await response.json() as { tag_name?: unknown; body?: unknown } | null;
        const tag = data?.tag_name;
        if (typeof tag === "string" && /^v?\d+\.\d+\.\d+$/.test(tag) && (!version || tag.replace(/^v/, "") === version)) {
          release = {
            version: tag.replace(/^v/, ""),
            tag,
            notes: typeof data?.body === "string" ? data.body.trim() || null : null,
          };
        }
      }
    } catch { /* A failed lookup can reuse the last successful result. */ }
    latest = release ?? latest;
    refreshAt = now() + (release ? CACHE_MS : RETRY_MS);
    return latest;
  }

  return () => {
    if (now() < refreshAt) return Promise.resolve(latest);
    return pending ??= refresh().finally(() => { pending = undefined; });
  };
}
