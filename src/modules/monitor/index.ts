// monitor: fetch release feeds and advisories.
import { writeEntry, type Cache } from "./cache";
import { splitNames, type Failure } from "./names";
import { fetchPackage, TIMED_OUT, type Context, type Outcome } from "./package";
import type { PackageVersions } from "./shrink";

export type { Cache, CacheEntry } from "./cache";
export type { Failure } from "./names";
export type { PackageVersions } from "./shrink";

const CONCURRENCY = 4;
const DEADLINE_MS = 60_000;
// setTimeout cannot wait longer than this.
const MAX_TIMER_MS = 2 ** 31 - 1;

export type FetchOptions = {
  fetch?: typeof fetch;
  cache?: Cache;
  deadlineMs?: number;
};

export type FetchResult = {
  available: Record<string, PackageVersions>;
  failures: Failure[];
};

// A few workers take names from one queue until it is empty or time is up.
async function fetchAll(
  names: string[],
  context: Context,
): Promise<Map<string, Outcome>> {
  const queue = [...names];
  const outcomes = new Map<string, Outcome>();
  const writes: Promise<void>[] = [];
  const worker = async () => {
    while (!context.deadline.aborted) {
      const name = queue.shift();
      if (name === undefined) return;
      const outcome = await fetchPackage(name, context);
      outcomes.set(name, outcome);
      // Not awaited here, so a slow cache does not hold up the next fetch.
      if (outcome.ok && outcome.entry) {
        writes.push(writeEntry(context.cache, name, outcome.entry));
      }
    }
  };
  // Not only the signal: a cache or a fake fetch may never answer at all.
  const expired = new Promise<void>((resolve) =>
    context.deadline.addEventListener("abort", () => resolve()),
  );
  const workers = Array.from({ length: CONCURRENCY }, worker);
  const finished = Promise.all(workers).then(() => Promise.all(writes));
  await Promise.race([finished, expired]);
  return outcomes;
}

function deadlineFrom(ms: number | undefined): number {
  // ">= 0" is also false for NaN.
  const usable = ms !== undefined && ms >= 0;
  return usable ? Math.min(ms, MAX_TIMER_MS) : DEADLINE_MS;
}

export async function fetchAvailable(
  names: string[],
  options?: FetchOptions,
): Promise<FetchResult> {
  const { valid, failures } = splitNames(names);
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    deadlineFrom(options?.deadlineMs),
  );

  const outcomes = await fetchAll(valid, {
    fetchFn: options?.fetch ?? fetch,
    cache: options?.cache,
    deadline: controller.signal,
    pause: { until: 0 },
  });
  clearTimeout(timer);

  const found: [string, PackageVersions][] = [];
  for (const name of valid) {
    const outcome = outcomes.get(name) ?? TIMED_OUT;
    if (outcome.ok) found.push([name, outcome.data]);
    else failures.push({ name, reason: outcome.reason });
  }
  // fromEntries defines own keys, so no name can reach an object's prototype.
  return { available: Object.fromEntries(found), failures };
}
