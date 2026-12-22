import { readEntry, type Cache, type CacheEntry } from "./cache";
import { requestPackage, type Attempt } from "./registry";
import { shrink, type PackageVersions } from "./shrink";

export type Outcome =
  | { ok: true; data: PackageVersions; entry?: CacheEntry }
  | { ok: false; reason: string };

export type Context = {
  fetchFn: typeof fetch;
  cache: Cache | undefined;
  deadline: AbortSignal;
  // Shared by every worker: no request starts before this time.
  pause: { until: number };
};

export const TIMED_OUT = { ok: false, reason: "Timed out" } as const;

// Ends early when the deadline passes.
function wait(ms: number, deadline: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    // An abort listener added after the abort would never run.
    if (deadline.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      deadline.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    deadline.addEventListener("abort", done);
  });
}

async function requestWithRetry(
  name: string,
  etag: string | undefined,
  { fetchFn, deadline, pause }: Context,
): Promise<Attempt> {
  const attempt = async (): Promise<Attempt> => {
    // A loop: another worker may move the time while we wait.
    while (Date.now() < pause.until && !deadline.aborted) {
      await wait(pause.until - Date.now(), deadline);
    }
    if (deadline.aborted) return TIMED_OUT;
    const options = { etag, signal: deadline };
    const result = await requestPackage(name, fetchFn, options);
    if (!result.ok && result.pauseMs !== undefined) {
      pause.until = Math.max(pause.until, Date.now() + result.pauseMs);
    }
    return result;
  };

  const first = await attempt();
  if (first.ok || first.retryAfterMs === undefined) return first;
  // After a 429 the shared pause already does the waiting.
  if (first.pauseMs === undefined) await wait(first.retryAfterMs, deadline);
  return attempt();
}

export async function fetchPackage(
  name: string,
  context: Context,
): Promise<Outcome> {
  const cached = await readEntry(context.cache, name);
  const attempt = await requestWithRetry(name, cached?.etag, context);
  if (!attempt.ok) return { ok: false, reason: attempt.reason };
  if (attempt.body === null) {
    // A 304 we did not ask for leaves us with nothing to return.
    return cached
      ? { ok: true, data: cached.data }
      : { ok: false, reason: "Registry error" };
  }
  const data = shrink(attempt.body);
  if (data === null) return { ok: false, reason: "Invalid response" };
  if (typeof data === "string") return { ok: false, reason: data };
  const { etag } = attempt;
  return { ok: true, data, entry: etag ? { etag, data } : undefined };
}
