import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchAvailable, type Cache } from "@/modules/monitor";

const packument = '{"dist-tags":{"latest":"1.0.0"},"versions":{"1.0.0":{}}}';
const data = { versions: ["1.0.0"], latest: "1.0.0" };
const timedOut = (name: string) => ({ name, reason: "Timed out" });
const never = () => new Promise<never>(() => {});
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// Answers "fast" packages and ignores the signal for every other one.
const slowFetch = () =>
  vi.fn<typeof fetch>((url) =>
    String(url).includes("fast")
      ? Promise.resolve(new Response(packument))
      : never(),
  );

afterEach(() => vi.useRealTimers());

describe("overall deadline", () => {
  test("returns what finished, stops the rest and starts nothing new", async () => {
    const fetch = slowFetch();
    const names = ["fast", ...Array.from({ length: 9 }, (_, i) => `slow${i}`)];

    const result = await fetchAvailable(names, { fetch, deadlineMs: 50 });
    await sleep(30);

    expect(result).toStrictEqual({
      available: { fast: data },
      failures: names.slice(1).map(timedOut),
    });
    // "fast", then the four that filled the workers.
    expect(fetch).toHaveBeenCalledTimes(5);
    for (const [, init] of fetch.mock.calls.slice(1)) {
      expect(init?.signal?.aborted).toBe(true);
    }
  });

  test("defaults to 60 seconds", async () => {
    vi.useFakeTimers();
    let settled = false;
    const result = fetchAvailable(["a"], { fetch: slowFetch() });
    void result.then(() => (settled = true));

    await vi.advanceTimersByTimeAsync(59_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect((await result).failures).toStrictEqual([timedOut("a")]);
  });

  const unavailable = (body: BodyInit) =>
    new Response(body, { status: 503, headers: { "Retry-After": "5" } });

  // A timer left behind keeps the process alive after the call has returned.
  test("cuts short a wait before a retry, leaving no timer", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => unavailable(""));

    const result = fetchAvailable(["a"], { fetch, deadlineMs: 50 });
    await vi.advanceTimersByTimeAsync(50);

    expect((await result).failures).toStrictEqual([timedOut("a")]);
    expect(vi.getTimerCount()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("starts no retry wait when the deadline has already passed", async () => {
    vi.useFakeTimers();
    // Cancelling this body finishes only after the deadline.
    const body = new ReadableStream({
      cancel: () => new Promise<void>((done) => setTimeout(done, 100)),
    });

    const result = fetchAvailable(["a"], {
      fetch: async () => unavailable(body),
      deadlineMs: 50,
    });
    await vi.advanceTimersByTimeAsync(200);
    await result;

    expect(vi.getTimerCount()).toBe(0);
  });

  test("ends a cache read that hangs, and sends no request later", async () => {
    const fetch = slowFetch();
    let release: (value: unknown) => void = () => {};
    const cache: Cache = {
      get: () => new Promise((resolve) => (release = resolve)),
      set: async () => {},
    };

    const result = await fetchAvailable(["a"], {
      fetch,
      cache,
      deadlineMs: 50,
    });
    release(undefined);
    await sleep(30);

    expect(result.failures).toStrictEqual([timedOut("a")]);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("keeps a fetched result when the cache write hangs", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(packument, { headers: { ETag: '"1"' } }),
    );
    const cache: Cache = { get: async () => undefined, set: never };

    const result = await fetchAvailable(["a"], {
      fetch,
      cache,
      deadlineMs: 50,
    });

    expect(result).toStrictEqual({ available: { a: data }, failures: [] });
  });

  // Answers after ms, and ignores the signal.
  const answerAfter = (ms: number) => async () => {
    await sleep(ms);
    return new Response(packument);
  };

  // A bad value given to setTimeout fires at once, before this answer.
  test.each([Number.NaN, -1])(
    "falls back to 60 seconds for %s",
    async (deadlineMs) => {
      vi.useFakeTimers();

      const result = fetchAvailable(["a"], {
        fetch: answerAfter(100),
        deadlineMs,
      });
      await vi.advanceTimersByTimeAsync(100);

      expect((await result).failures).toStrictEqual([]);
    },
  );

  test.each([Number.POSITIVE_INFINITY, 2 ** 40])(
    "waits longer than the default when asked for %s",
    async (deadlineMs) => {
      vi.useFakeTimers();

      const result = fetchAvailable(["a"], {
        fetch: answerAfter(120_000),
        deadlineMs,
      });
      await vi.advanceTimersByTimeAsync(120_000);

      expect((await result).failures).toStrictEqual([]);
    },
  );
});
