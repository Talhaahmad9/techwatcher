import { describe, expect, test } from "vitest";
import { classifyUpdate, compareVersions } from "./compare";
import type { Dependency } from "./installed";

const dependency = (changes: Partial<Dependency> = {}): Dependency => ({
  name: "a",
  isDev: false,
  declaredRange: "^15.0.0",
  installed: "15.1.0",
  reason: null,
  ...changes,
});

const data = (versions: string[], latest: string) => ({
  a: { versions, latest },
});

describe("compareVersions", () => {
  test("reports the newest version in range, in major and overall", () => {
    const finding = compareVersions(
      dependency({ declaredRange: "~15.1.0" }),
      data(["15.1.0", "15.1.4", "15.3.0", "16.0.0"], "16.0.0"),
    );

    expect(finding).toMatchObject({
      latestInRange: "15.1.4",
      latestInMajor: "15.3.0",
      latest: "16.0.0",
      status: "DETECTED",
      reason: null,
    });
  });

  test("compares as versions, not as strings", () => {
    const finding = compareVersions(
      dependency({ declaredRange: "^1.0.0", installed: "1.9.0" }),
      data(["1.10.0", "1.9.0"], "1.10.0"),
    );

    expect(finding.latestInRange).toBe("1.10.0");
    expect(finding.latestInMajor).toBe("1.10.0");
  });

  test("ignores prereleases for latestInMajor", () => {
    const finding = compareVersions(
      dependency(),
      data(["15.1.0", "15.9.0-canary.1"], "15.1.0"),
    );

    expect(finding.latestInMajor).toBe("15.1.0");
  });

  test("skips invalid version strings", () => {
    const finding = compareVersions(
      dependency(),
      data(["banana", "", "15.2", "15.2.0"], "15.2.0"),
    );

    expect(finding.latestInMajor).toBe("15.2.0");
  });

  test("has no latestInRange for a dist-tag", () => {
    const finding = compareVersions(
      dependency({ declaredRange: "latest" }),
      data(["15.1.0"], "15.1.0"),
    );

    expect(finding).toMatchObject({ latestInRange: null, status: "DETECTED" });
  });

  test("is UNKNOWN when the registry latest is not a version", () => {
    const finding = compareVersions(dependency(), data(["15.2.0"], "banana"));

    expect(finding).toMatchObject({
      latest: null,
      update: null,
      status: "UNKNOWN",
      reason: "No usable latest version for this package.",
    });
  });

  test.each(["b", "constructor"])(
    "is UNKNOWN when there is no data for %s",
    (name) => {
      expect(compareVersions(dependency({ name }), {})).toMatchObject({
        installed: "15.1.0",
        latest: null,
        status: "UNKNOWN",
        reason: "No version data for this package.",
      });
    },
  );

  test("makes no comparison when the installed version is unknown", () => {
    const finding = compareVersions(
      dependency({ installed: null, reason: "Not found in the lockfile." }),
      data(["16.0.0"], "16.0.0"),
    );

    expect(finding).toStrictEqual({
      name: "a",
      isDev: false,
      declaredRange: "^15.0.0",
      installed: null,
      latestInRange: null,
      latestInMajor: null,
      latest: null,
      update: null,
      status: "UNKNOWN",
      reason: "Not found in the lockfile.",
    });
  });

  const mismatch = "Lockfile version does not match the declared range.";

  test("is UNKNOWN when the lockfile does not match the declared range", () => {
    const finding = compareVersions(
      dependency({ declaredRange: "^16.0.0" }),
      data(["15.1.0", "16.0.0"], "16.0.0"),
    );

    expect(finding).toMatchObject({
      installed: "15.1.0",
      update: null,
      status: "UNKNOWN",
      reason: mismatch,
    });
  });

  test("reports the mismatch even without version data", () => {
    const finding = compareVersions(
      dependency({ declaredRange: "^16.0.0" }),
      {},
    );

    expect(finding).toMatchObject({ installed: "15.1.0", reason: mismatch });
  });

  test.each([
    ["a normal match", "^15.0.0", "15.1.0"],
    ["a dist-tag", "latest", "15.1.0"],
    ["a prerelease inside its range", "^16.0.0-beta.0", "16.0.0-beta.1"],
  ])("stays DETECTED for %s", (_name, declaredRange, installed) => {
    const finding = compareVersions(
      dependency({ declaredRange, installed }),
      data(["16.0.0"], "16.0.0"),
    );

    expect(finding).toMatchObject({
      installed,
      update: "major",
      status: "DETECTED",
      reason: null,
    });
  });

  test("fills update from classifyUpdate", () => {
    const finding = compareVersions(dependency(), data(["16.0.0"], "16.0.0"));

    expect(finding.update).toBe("major");
  });
});

describe("classifyUpdate", () => {
  test.each([
    ["1.0.0", "1.0.1", "patch"],
    ["1.0.0", "1.1.0", "minor"],
    ["1.0.0", "2.0.0", "major"],
    ["1.9.0", "1.10.0", "minor"],
    ["1.0.0", "1.0.0", "none"],
    ["1.0.0+a", "1.0.0+b", "none"],
    ["2.0.0", "1.0.0", "none"],
    ["1.10.0", "1.9.0", "none"],
    ["16.0.0-beta.1", "16.0.0", "major"],
    ["16.1.0-canary.1", "16.1.0", "minor"],
    ["1.0.0", "2.0.0-rc.1", "major"],
    ["1.0.0-beta.1", "1.0.0-beta.2", "patch"],
    // Follows semver.diff: leaving a x.0.0 prerelease counts as major.
    ["1.0.0-beta.1", "1.0.1", "major"],
  ])("from %s to %s is %s", (installed, latest, expected) => {
    expect(classifyUpdate(installed, latest)).toBe(expected);
  });

  test.each([
    ["banana", "1.0.0"],
    ["1.0.0", "banana"],
  ])("cannot classify %s to %s", (installed, latest) => {
    expect(classifyUpdate(installed, latest)).toBeNull();
  });
});
