import { describe, expect, test } from "vitest";
import { findInstalled } from "./installed";
import { parsePackageJson, parsePackageLock } from "./parse";

// Raw text goes through the real parsers, as in production.
function find(packageJson: string, packages: string) {
  const pkg = parsePackageJson(packageJson);
  const lock = parsePackageLock(
    `{"lockfileVersion":3,"packages":${packages}}`,
  );
  if (!pkg.ok || !lock.ok) throw new Error("bad fixture");
  return findInstalled(pkg.value, lock.value);
}

function findOne(range: string, entry?: object) {
  const [result] = find(
    JSON.stringify({ dependencies: { a: range } }),
    JSON.stringify(entry ? { "node_modules/a": entry } : {}),
  );
  return result;
}

describe("findInstalled", () => {
  test("reads dependencies and devDependencies", () => {
    const results = find(
      '{"dependencies":{"next":"^15.0.0"},"devDependencies":{"@types/node":"^22"}}',
      '{"node_modules/next":{"version":"15.1.0"},"node_modules/@types/node":{"version":"22.1.0"}}',
    );

    expect(results).toHaveLength(2);
    expect(results).toContainEqual({
      name: "next",
      isDev: false,
      declaredRange: "^15.0.0",
      installed: "15.1.0",
      reason: null,
    });
    expect(results).toContainEqual({
      name: "@types/node",
      isDev: true,
      declaredRange: "^22",
      installed: "22.1.0",
      reason: null,
    });
  });

  test("reports a name in both lists once, as a normal dependency", () => {
    const results = find(
      '{"dependencies":{"a":"^2"},"devDependencies":{"a":"^1"}}',
      "{}",
    );

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ isDev: false, declaredRange: "^2" });
  });

  test.each(["constructor", "toString"])(
    "does not match a built-in property for a package called %s",
    (name) => {
      const [result] = find(`{"dependencies":{"${name}":"^1"}}`, "{}");

      expect(result).toMatchObject({
        name,
        installed: null,
        reason: "Not found in the lockfile.",
      });
    },
  );

  test("finds a package called constructor when it really is installed", () => {
    const [result] = find(
      '{"dependencies":{"constructor":"^1"}}',
      '{"node_modules/constructor":{"version":"1.0.0"}}',
    );

    expect(result.installed).toBe("1.0.0");
  });

  test.each([
    ["npm:other@^1", "npm alias"],
    ["workspace:*", "workspace"],
    ["file:../a", "local file"],
    ["../a", "local file"],
    ["https://example.com/a.tgz", "URL"],
    ["git+https://github.com/o/r.git", "git or other non-registry"],
    ["github:o/r", "git or other non-registry"],
    ["o/r", "git or other non-registry"],
  ])("does not guess a version for %s", (range, kind) => {
    const result = findOne(range, { version: "1.0.0" });

    expect(result.installed).toBeNull();
    expect(result.declaredRange).toBeNull();
    expect(result.reason).toBe(`Declared as a ${kind} dependency.`);
  });

  test("keeps a dist-tag as detected", () => {
    expect(findOne("latest", { version: "1.0.0" })).toMatchObject({
      installed: "1.0.0",
      reason: null,
    });
  });

  test.each([
    [{ link: true }, "Lockfile entry is a link to a local folder."],
    [
      { name: "other", version: "1.0.0" },
      "Lockfile entry is an alias for another package.",
    ],
    [
      { version: "1.0.0", resolved: "git+ssh://git@github.com/o/r.git#abc" },
      "Lockfile entry was installed from git or a file.",
    ],
    [{}, "Lockfile has no valid version."],
    [{ version: "banana" }, "Lockfile has no valid version."],
  ])("does not trust the lockfile entry %o", (entry, reason) => {
    expect(findOne("^1", entry)).toMatchObject({ installed: null, reason });
  });

  test("refuses a range that is too long to evaluate safely", () => {
    const range = Array(100).fill("^2").join("||");

    expect(findOne(range, { version: "2.0.0" }).reason).toBe(
      "Declared range is longer than 256 characters.",
    );
  });

  test.each([">>>", "TOKEN@host", "not a tag", "1abc", "^1.0.0 TOKEN"])(
    "rejects %s, which is neither a range nor a tag",
    (range) => {
      expect(findOne(range, { version: "1.0.0" })).toMatchObject({
        declaredRange: null,
        installed: null,
        reason: "Declared range is not a valid range or tag.",
      });
    },
  );

  const releaseTags = [
    "latest",
    "next",
    "beta",
    "alpha",
    "rc",
    "canary",
    "experimental",
    "nightly",
  ];

  test.each(["ghp_abc123", "constructor", "LATEST", "next-11", "beta.2"])(
    "rejects the unrecognised tag %s",
    (tag) => {
      expect(findOne(tag, { version: "1.0.0" })).toMatchObject({
        declaredRange: null,
        installed: null,
        reason: "Declared tag is not a recognised release tag.",
      });
    },
  );

  test.each(["", "*", "^1.0.0 || ^2.0.0", ...releaseTags])(
    "accepts the range or tag %j",
    (range) => {
      expect(findOne(range, { version: "1.0.0" })).toMatchObject({
        declaredRange: range,
        installed: "1.0.0",
        reason: null,
      });
    },
  );
});
