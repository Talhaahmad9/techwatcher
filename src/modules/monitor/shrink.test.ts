import { describe, expect, test } from "vitest";
import { MAX_VERSIONS, shrink } from "./shrink";

const packument = (versions: unknown, latest: unknown = "1.0.0") =>
  JSON.stringify({ "dist-tags": { latest }, versions });

const numbered = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`1.0.${i}`, {}]),
  );

// undefined when shrink refused the body.
function versionsOf(body: string) {
  const result = shrink(body);
  return typeof result === "object" ? result?.versions : undefined;
}

describe("shrink", () => {
  test("keeps only the version list and latest", () => {
    const body = JSON.stringify({
      name: "a",
      "dist-tags": { latest: "1.1.0", next: "2.0.0-rc.1" },
      versions: {
        "1.0.0": { dependencies: { b: "^1" } },
        "1.1.0": { dist: { tarball: "https://example.test/a.tgz" } },
      },
    });

    expect(shrink(body)).toStrictEqual({
      versions: ["1.0.0", "1.1.0"],
      latest: "1.1.0",
    });
  });

  test("drops prereleases, deprecated and invalid versions", () => {
    const body = packument({
      "1.0.0": {},
      "1.1.0": { deprecated: "security hole" },
      "1.2.0": { deprecated: true },
      "2.0.0-rc.1": {},
      "not-a-version": {},
      "<img src=x>": {},
    });

    expect(versionsOf(body)).toStrictEqual(["1.0.0"]);
  });

  // npm marks a version "undeprecated" by setting the message to "".
  test('keeps a version whose "deprecated" is an empty string', () => {
    const body = packument({ "1.0.0": { deprecated: "" } });

    expect(versionsOf(body)).toStrictEqual(["1.0.0"]);
  });

  test("stores the normalised form of a version", () => {
    const body = packument({ "v1.0.0+build.5": {} }, "v1.0.0");

    expect(shrink(body)).toStrictEqual({
      versions: ["1.0.0"],
      latest: "1.0.0",
    });
  });

  test.each([
    ["the same text", "1.0.0", "1.0.0"],
    ["another spelling", "v1.0.0", "1.0.0"],
  ])(
    "refuses a deprecated latest, written as %s, without a substitute",
    (_label, key, latest) => {
      const versions = { "0.9.0": {}, [key]: { deprecated: "SECRET" } };

      expect(shrink(packument(versions, latest))).toBe(
        "Latest version is deprecated",
      );
    },
  );

  test("accepts exactly the maximum number of versions", () => {
    expect(MAX_VERSIONS).toBe(5000);
    expect(versionsOf(packument(numbered(5000)))).toHaveLength(5000);
  });

  test("rejects one version more than the maximum", () => {
    expect(shrink(packument(numbered(5001)))).toBeNull();
  });

  test("counts the maximum after filtering", () => {
    const versions = { ...numbered(5000), "2.0.0-rc.1": {} };

    expect(versionsOf(packument(versions))).toHaveLength(5000);
  });

  // Each key costs memory and time before the 5,000 limit is reached.
  test("rejects more than 50,000 raw versions, even if few would be kept", () => {
    const prereleases = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`1.0.0-rc.${i}`, {}]),
      );

    expect(shrink(packument(prereleases(50_000)))).not.toBeNull();
    expect(shrink(packument(prereleases(50_001)))).toBeNull();
  });

  test.each([
    ["broken JSON", "{"],
    ["an empty body", ""],
    ["null", "null"],
    ["a list", "[]"],
    ["no dist-tags", '{"versions":{}}'],
    ["no versions", '{"dist-tags":{"latest":"1.0.0"}}'],
    ["versions as a list", packument(["1.0.0"])],
    ["a version entry that is not an object", packument({ "1.0.0": 1 })],
    ["a numeric latest", packument({}, 1)],
    ["a latest that is not semver", packument({}, "newest")],
  ])("returns null for %s", (_name, body) => {
    expect(shrink(body)).toBeNull();
  });

  // zod overflows the stack when it collects this many errors.
  test("does not throw on a huge number of bad entries", () => {
    const versions = Object.fromEntries(
      Array.from({ length: 200_000 }, (_, i) => [`${i}`, 1]),
    );

    expect(shrink(packument(versions))).toBeNull();
  });
});

describe("shrink with hostile keys", () => {
  // Raw JSON text, so "__proto__" is a real key and not the object's prototype.
  const body = `{
    "dist-tags": { "latest": "1.0.0" },
    "versions": {
      "__proto__": { "polluted": true, "deprecated": "x" },
      "constructor": {},
      "1.0.0": {}
    }
  }`;

  test('drops "__proto__" and "constructor" version keys', () => {
    expect(shrink(body)).toStrictEqual({
      versions: ["1.0.0"],
      latest: "1.0.0",
    });
  });

  test("does not change Object.prototype", () => {
    shrink(body);

    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    expect(Object.hasOwn(Object.prototype, "deprecated")).toBe(false);
  });
});
