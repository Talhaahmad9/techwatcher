import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchAvailable, type Cache } from "@/modules/monitor";

const packument = '{"dist-tags":{"latest":"2.0.0"},"versions":{"2.0.0":{}}}';
const fresh = { versions: ["2.0.0"], latest: "2.0.0" };
const stored = { versions: ["1.0.0"], latest: "1.0.0" };
const entry = { etag: 'W/"old"', data: stored };

const mapCache = (map: Map<string, unknown>): Cache => ({
  get: async (name) => map.get(name),
  set: async (name, value) => {
    map.set(name, value);
  },
});

const newBody = (etag: string | null = 'W/"new"') =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(packument, { headers: etag ? { ETag: etag } : {} }),
  );

const unchanged = () =>
  vi.fn<typeof fetch>(async () => new Response(null, { status: 304 }));

const sentHeaders = (fetch: ReturnType<typeof newBody>) =>
  fetch.mock.calls[0][1]?.headers;

describe("cache", () => {
  test("stores the ETag and the shrunk result", async () => {
    const map = new Map<string, unknown>();

    await fetchAvailable(["a"], { fetch: newBody(), cache: mapCache(map) });

    expect(map.get("a")).toStrictEqual({ etag: 'W/"new"', data: fresh });
  });

  test("does not store a response without an ETag", async () => {
    const map = new Map<string, unknown>();

    await fetchAvailable(["a"], { fetch: newBody(null), cache: mapCache(map) });

    expect(map.size).toBe(0);
  });

  test("sends If-None-Match and reuses the entry on a 304", async () => {
    const fetch = unchanged();
    const cache = mapCache(new Map([["a", entry]]));

    const result = await fetchAvailable(["a"], { fetch, cache });

    expect(sentHeaders(fetch)).toMatchObject({ "If-None-Match": 'W/"old"' });
    expect(result).toStrictEqual({ available: { a: stored }, failures: [] });
  });

  test("replaces the entry when the package changed", async () => {
    const map = new Map<string, unknown>([["a", entry]]);

    const result = await fetchAvailable(["a"], {
      fetch: newBody(),
      cache: mapCache(map),
    });

    expect(result.available.a).toStrictEqual(fresh);
    expect(map.get("a")).toStrictEqual({ etag: 'W/"new"', data: fresh });
  });

  const withData = (data: unknown) => ({ etag: 'W/"old"', data });

  test.each([
    ["null", null],
    ["a string", "entry"],
    ["no data", { etag: 'W/"old"' }],
    ["a numeric ETag", { etag: 1, data: stored }],
    ["a line break in the ETag", { etag: '"a"\r\nX: 1', data: stored }],
    ["an ETag without quotes", { etag: "old", data: stored }],
    ["a huge ETag", { etag: `"${"a".repeat(300)}"`, data: stored }],
    ["a version that is not semver", withData({ ...stored, versions: ["x"] })],
    ["a prerelease", withData({ ...stored, versions: ["1.0.0-rc.1"] })],
    ["a bad latest", withData({ ...stored, latest: "<script>" })],
    [
      "too many versions",
      withData({ ...stored, versions: Array(5001).fill("1.0.0") }),
    ],
    [
      "a huge list of bad values",
      withData({ ...stored, versions: Array(200_000).fill(1) }),
    ],
  ])("ignores an entry with %s", async (_label, bad) => {
    const fetch = newBody();
    const map = new Map<string, unknown>([["a", bad]]);

    const result = await fetchAvailable(["a"], { fetch, cache: mapCache(map) });

    expect(sentHeaders(fetch)).not.toHaveProperty("If-None-Match");
    expect(result).toStrictEqual({ available: { a: fresh }, failures: [] });
  });

  test("does not trust a 304 it did not ask for", async () => {
    const result = await fetchAvailable(["a"], {
      fetch: unchanged(),
      cache: mapCache(new Map()),
    });

    expect(result.failures).toStrictEqual([
      { name: "a", reason: "Registry error" },
    ]);
  });

  const broken = () => {
    throw new Error("cache down");
  };

  test.each([
    ["throws", { get: broken, set: broken }],
    ["rejects", { get: async () => broken(), set: async () => broken() }],
    ["has no methods", {}],
  ])("still fetches when the cache %s", async (_label, cache) => {
    const result = await fetchAvailable(["a"], {
      fetch: newBody(),
      cache: cache as unknown as Cache,
    });

    expect(result).toStrictEqual({ available: { a: fresh }, failures: [] });
  });
});

describe("a cache that never answers", () => {
  const names = ["a", "b", "c", "d", "e", "f"];
  const never = () => new Promise<never>(() => {});

  afterEach(() => vi.useRealTimers());

  test.each([
    ["read", { get: never, set: async () => {} }],
    ["write", { get: async () => undefined, set: never }],
  ])("costs 2 seconds, not the deadline, for a hung %s", async (_kind, cache) => {
    vi.useFakeTimers();
    const fetch = newBody();
    let settled = false;
    const result = fetchAvailable(names, { fetch, cache });
    void result.then(() => (settled = true));

    // Reads hang in two waves of four workers, writes are waited for once.
    await vi.advanceTimersByTimeAsync(4000);

    expect(settled).toBe(true);
    expect((await result).failures).toStrictEqual([]);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  test("does not hold up other fetches while a write hangs", async () => {
    vi.useFakeTimers();
    const fetch = newBody();
    const result = fetchAvailable(names, {
      fetch,
      cache: { get: async () => undefined, set: never },
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(fetch).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(2000);
    await result;
  });
});
