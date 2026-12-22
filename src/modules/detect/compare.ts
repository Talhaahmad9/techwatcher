import semver from "semver";
import type { Dependency } from "./installed";
import type { Available } from "./parse";

export type Update = "none" | "patch" | "minor" | "major";

export type Finding = {
  name: string;
  isDev: boolean;
  declaredRange: string | null;
  installed: string | null;
  latestInRange: string | null;
  latestInMajor: string | null;
  latest: string | null;
  update: Update | null;
  status: "DETECTED" | "UNKNOWN";
  reason: string | null;
};

export function classifyUpdate(
  installed: string,
  latest: string,
): Update | null {
  // 1. Is either version not real?
  if (!semver.valid(installed) || !semver.valid(latest)) return null;

  // 2. Is latest the same or older? (lte = "less than or equal")
  if (semver.lte(latest, installed)) return "none";

  // 3. How big is the jump?
  const size = semver.diff(installed, latest);
  if (size === "major" || size === "premajor") return "major";
  if (size === "minor" || size === "preminor") return "minor";
  return "patch";
}

export function compareVersions(
  dependency: Dependency,
  available: Available,
): Finding {
  const { name, isDev, declaredRange, installed } = dependency;
  const unknown = (reason: string): Finding => ({
    name,
    isDev,
    declaredRange,
    installed,
    latestInRange: null,
    latestInMajor: null,
    latest: null,
    update: null,
    status: "UNKNOWN",
    reason,
  });

  if (installed === null) {
    return unknown(dependency.reason ?? "Installed version is unknown.");
  }
  // A dist-tag such as "latest" is not a range, so it cannot mismatch.
  const range =
    declaredRange !== null && semver.validRange(declaredRange) !== null
      ? declaredRange
      : null;
  const mismatch =
    range !== null && !semver.satisfies(installed, range)
      ? "Lockfile version does not match the declared range."
      : null;
  if (!Object.hasOwn(available, name)) {
    return unknown(mismatch ?? "No version data for this package.");
  }

  const data = available[name];
  const versions = data.versions.filter((version) => semver.valid(version));
  const latest = semver.valid(data.latest) ? data.latest : null;
  const reason =
    mismatch ??
    (latest === null ? "No usable latest version for this package." : null);

  return {
    name,
    isDev,
    declaredRange,
    installed,
    latestInRange:
      range === null ? null : semver.maxSatisfying(versions, range),
    // maxSatisfying leaves out prereleases unless the range asks for them.
    latestInMajor: semver.maxSatisfying(
      versions,
      `${semver.major(installed)}.x`,
    ),
    latest,
    update: mismatch || !latest ? null : classifyUpdate(installed, latest),
    status: reason === null ? "DETECTED" : "UNKNOWN",
    reason,
  };
}
