import semver from "semver";
import type { PackageJson, PackageLock } from "./parse";

// A very long range can keep semver busy for seconds.
const MAX_RANGE_CHARS = 256;

// An exact list, because a pasted token looks just like a tag.
const RELEASE_TAGS = new Set([
  "latest",
  "next",
  "beta",
  "alpha",
  "rc",
  "canary",
  "experimental",
  "nightly",
]);
// Only picks the reason for a rejected spec.
const TAG_SHAPED = /^[a-z][a-z0-9._-]*$/i;
const NON_REGISTRY: [RegExp, string][] = [
  [/^npm:/, "npm alias"],
  [/^workspace:/, "workspace"],
  [/^(file|link|portal):|^(\.|~?\/)/, "local file"],
  [/^https?:/, "URL"],
  [/[:/]/, "git or other non-registry"],
];

export type Dependency = {
  name: string;
  isDev: boolean;
  declaredRange: string | null;
  installed: string | null;
  reason: string | null;
};

type LockEntry = PackageLock["packages"][string];

function declaredProblem(range: string): string | null {
  if (range.length > MAX_RANGE_CHARS) {
    return `Declared range is longer than ${MAX_RANGE_CHARS} characters.`;
  }
  const match = NON_REGISTRY.find(([pattern]) => pattern.test(range));
  if (match) return `Declared as a ${match[1]} dependency.`;
  if (semver.validRange(range) !== null || RELEASE_TAGS.has(range)) return null;
  return TAG_SHAPED.test(range)
    ? "Declared tag is not a recognised release tag."
    : "Declared range is not a valid range or tag.";
}

// Workspaces and "overrides" can swap a package even when its range looks normal.
function readEntry(
  name: string,
  entry: LockEntry,
): Pick<Dependency, "installed" | "reason"> {
  const unknown = (reason: string) => ({ installed: null, reason });
  if (entry.link) return unknown("Lockfile entry is a link to a local folder.");
  if (entry.name && entry.name !== name) {
    return unknown("Lockfile entry is an alias for another package.");
  }
  if (/^(git|file)/.test(entry.resolved ?? "")) {
    return unknown("Lockfile entry was installed from git or a file.");
  }
  if (!entry.version || !semver.valid(entry.version)) {
    return unknown("Lockfile has no valid version.");
  }
  return { installed: entry.version, reason: null };
}

function findVersion(
  name: string,
  lock: PackageLock,
): Pick<Dependency, "installed" | "reason"> {
  const key = `node_modules/${name}`;
  if (!Object.hasOwn(lock.packages, key)) {
    return { installed: null, reason: "Not found in the lockfile." };
  }
  return readEntry(name, lock.packages[key]);
}

export function findInstalled(
  pkg: PackageJson,
  lock: PackageLock,
): Dependency[] {
  const entries = (map: Record<string, string> = {}, isDev: boolean) =>
    Object.entries(map).map(
      ([name, range]) => [name, { range, isDev }] as const,
    );
  // Later entries win, so a name in both lists counts as a normal dependency.
  const declared = new Map([
    ...entries(pkg.devDependencies, true),
    ...entries(pkg.dependencies, false),
  ]);

  return Array.from(declared, ([name, { range, isDev }]) => {
    const problem = declaredProblem(range);
    if (problem) {
      return {
        name,
        isDev,
        declaredRange: null,
        installed: null,
        reason: problem,
      };
    }
    return { name, isDev, declaredRange: range, ...findVersion(name, lock) };
  });
}
