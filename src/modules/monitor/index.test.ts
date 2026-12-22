import { afterEach, describe, expect, test, vi } from "vitest";
import { detectUpgrades } from "@/modules/detect";
import { fetchAvailable } from "@/modules/monitor";

const packument = JSON.stringify({
  "dist-tags": { latest: "1.0.0" },
  versions: { "1.0.0": {} },
});
const entry = { versions: ["1.0.0"], latest: "1.0.0" };

const serve = (body: string) =>
  vi.fn<typeof fetch>().mockImplementation(async () => new Response(body));

afterEach(() => vi.unstubAllGlobals());

describe("fetchAvailable", () => {
  test('returns a package named "constructor" as its own entry', async () => {
    const result = await fetchAvailable(["constructor"], {
      fetch: serve(packument),
    });

    expect(Object.hasOwn(result.available, "constructor")).toBe(true);
    // Not toStrictEqual: it compares .constructor to check types, which is our key here.
    expect(result).toEqual({
      available: { constructor: entry },
      failures: [],
    });
  });

  test('gives detectUpgrades a usable "constructor" entry', async () => {
    const { available } = await fetchAvailable(["constructor"], {
      fetch: serve(packument),
    });

    const detected = detectUpgrades({
      packageJson: '{"dependencies":{"constructor":"^1.0.0"}}',
      packageLock: JSON.stringify({
        lockfileVersion: 3,
        packages: { "node_modules/constructor": { version: "1.0.0" } },
      }),
      available,
    });

    expect(detected).toMatchObject({
      ok: true,
      findings: [{ latest: "1.0.0", status: "DETECTED", reason: null }],
    });
  });

  test('reports a failed "constructor" without an inherited entry', async () => {
    const result = await fetchAvailable(["constructor"], {
      fetch: serve("{"),
    });

    expect(Object.hasOwn(result.available, "constructor")).toBe(false);
    expect(result.failures).toStrictEqual([
      { name: "constructor", reason: "Invalid response" },
    ]);
  });

  test('ignores a "__proto__" key in the versions object', async () => {
    const body = `{"dist-tags":{"latest":"1.0.0"},
      "versions":{"__proto__":{"polluted":true},"1.0.0":{}}}`;

    const result = await fetchAvailable(["a"], { fetch: serve(body) });

    expect(result).toStrictEqual({ available: { a: entry }, failures: [] });
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
  });

  test("one failure never affects the other packages", async () => {
    const responses: Record<string, () => Response> = {
      good: () => new Response(packument),
      missing: () => new Response("SECRET", { status: 404 }),
      broken: () => new Response("SECRET"),
      offline: () => {
        throw new TypeError("SECRET");
      },
      last: () => new Response(packument),
    };
    const fetch: typeof globalThis.fetch = async (url) =>
      responses[String(url).split("/").at(-1) as string]();

    const result = await fetchAvailable(
      ["good", "missing", "../x", "broken", "offline", "last"],
      { fetch },
    );

    expect(result).toStrictEqual({
      available: { good: entry, last: entry },
      failures: [
        { name: "(invalid name)", reason: "Invalid name" },
        { name: "missing", reason: "Not found" },
        { name: "broken", reason: "Invalid response" },
        { name: "offline", reason: "Registry error" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  });

  test("records a deprecated latest without npm's message", async () => {
    const body = `{"dist-tags":{"latest":"2.0.0"},
      "versions":{"1.0.0":{},"2.0.0":{"deprecated":"SECRET message"}}}`;

    const result = await fetchAvailable(["a"], { fetch: serve(body) });

    expect(result).toStrictEqual({
      available: {},
      failures: [{ name: "a", reason: "Latest version is deprecated" }],
    });
  });

  test("fetches each name once, at most 4 at a time", async () => {
    let running = 0;
    let most = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      most = Math.max(most, ++running);
      await new Promise((done) => setTimeout(done, 5));
      running--;
      return new Response(packument);
    });
    const names = Array.from({ length: 12 }, (_, i) => `p${i}`);

    const result = await fetchAvailable([...names, "p0"], { fetch });

    expect(most).toBe(4);
    expect(fetch).toHaveBeenCalledTimes(12);
    expect(Object.keys(result.available)).toStrictEqual(names);
  });

  test("uses the global fetch when none is given", async () => {
    const fetch = serve(packument);
    vi.stubGlobal("fetch", fetch);

    const result = await fetchAvailable(["a"]);

    expect(fetch).toHaveBeenCalledOnce();
    expect(result.available).toStrictEqual({ a: entry });
  });

  // A caller without TypeScript can pass anything.
  test.each([undefined, null, "next"])(
    "resolves instead of rejecting for %j",
    async (names) => {
      const fetch = serve(packument);

      const result = await fetchAvailable(names as unknown as string[], {
        fetch,
      });

      expect(result.available).toStrictEqual({});
      expect(result.failures).toHaveLength(1);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
