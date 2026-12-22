import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fetchAvailable } from "@/modules/monitor";

const packument = '{"dist-tags":{"latest":"1.0.0"},"versions":{"1.0.0":{}}}';

const ok = () => new Response(packument);
const status = (code: number, retryAfter?: string) => () =>
  new Response("", {
    status: code,
    headers: retryAfter === undefined ? {} : { "Retry-After": retryAfter },
  });
const offline = (): Response => {
  throw new TypeError("offline");
};

// Answers with each response in turn.
function inTurn(...responses: (() => Response)[]) {
  let next = 0;
  return vi.fn<typeof fetch>(async () => responses[next++]());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function expectRetryAfter(first: () => Response, waitMs: number) {
  const fetch = inTurn(first, ok);
  const result = fetchAvailable(["a"], { fetch });

  await vi.advanceTimersByTimeAsync(waitMs - 1);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);

  expect((await result).failures).toStrictEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
}

describe("retry", () => {
  test.each([
    ["a network error", offline],
    ["429", status(429)],
    ["500", status(500)],
    ["503", status(503)],
  ])("retries once after 1 second for %s", async (_label, first) => {
    await expectRetryAfter(first, 1000);
  });

  test.each([
    ["3", 3000],
    ["5", 5000],
    ["Thu, 01 Jan 2026 00:00:04 GMT", 4000],
    ["soon", 1000],
    // Date.parse reads each of these as a date in the past.
    ["1.5", 1000],
    ["6.5", 1000],
    ["-1", 1000],
  ])("waits as long as Retry-After %j says", async (header, waitMs) => {
    await expectRetryAfter(status(429, header), waitMs);
  });

  test("gives up after one retry", async () => {
    const fetch = inTurn(status(500), status(500), ok);
    const result = fetchAvailable(["a"], { fetch });
    await vi.advanceTimersByTimeAsync(10_000);

    expect((await result).failures).toStrictEqual([
      { name: "a", reason: "Registry error" },
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test.each([
    ["404", status(404)],
    ["400", status(400)],
    ["bad data", () => new Response("{")],
    ["Retry-After over 5 seconds", status(429, "6")],
    ["a far Retry-After date", status(503, "Thu, 01 Jan 2026 01:00:00 GMT")],
  ])("does not retry %s", async (_label, first) => {
    const fetch = inTurn(first, ok);
    const result = fetchAvailable(["a"], { fetch });
    await vi.advanceTimersByTimeAsync(10_000);

    expect((await result).failures).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("rate limit", () => {
  const names = Array.from({ length: 8 }, (_, i) => `p${i}`);

  // The first request gets a 429 at once, the other three answer 100 ms later.
  const limited = (retryAfter: string) => {
    let calls = 0;
    return vi.fn<typeof fetch>(async () => {
      const call = ++calls;
      if (call === 1) return status(429, retryAfter)();
      if (call <= 4) await new Promise((done) => setTimeout(done, 100));
      return ok();
    });
  };

  test("pauses every worker, not only the one that was refused", async () => {
    const fetch = limited("3");
    const result = fetchAvailable(names, { fetch });

    await vi.advanceTimersByTimeAsync(2999);
    expect(fetch).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);

    expect((await result).failures).toStrictEqual([]);
    expect(fetch).toHaveBeenCalledTimes(9);
  });

  test("pauses at most 5 seconds when the registry asks for more", async () => {
    const fetch = limited("60");
    const result = fetchAvailable(names, { fetch });

    await vi.advanceTimersByTimeAsync(4999);
    expect(fetch).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);

    // The refused package is not retried, the other seven are fetched.
    expect((await result).failures).toStrictEqual([
      { name: "p0", reason: "Registry error" },
    ]);
    expect(fetch).toHaveBeenCalledTimes(8);
  });

  test("never pauses past the overall deadline", async () => {
    const fetch = limited("5");
    const result = fetchAvailable(names, { fetch, deadlineMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);

    expect((await result).failures.map(({ name }) => name)).toStrictEqual(
      names.filter((name) => !["p1", "p2", "p3"].includes(name)),
    );
    expect(vi.getTimerCount()).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
