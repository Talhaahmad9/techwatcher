// detect: compare a repo's dependencies with available versions.
import { compareVersions, type Finding } from "./compare";
import { findInstalled } from "./installed";
import {
  parseAvailable,
  parsePackageJson,
  parsePackageLock,
  type Available,
} from "./parse";

export type { Finding, Update } from "./compare";

export type DetectInput = {
  packageJson: string;
  packageLock: string;
  available: Available;
};

export type DetectResult =
  { ok: true; findings: Finding[] } | { ok: false; error: string };

export function detectUpgrades(input: DetectInput): DetectResult {
  // The types vanish at runtime, and .length on a missing text would throw.
  if (
    typeof input?.packageJson !== "string" ||
    typeof input.packageLock !== "string"
  ) {
    return { ok: false, error: "packageJson and packageLock must be strings." };
  }
  const pkg = parsePackageJson(input.packageJson);
  if (!pkg.ok) return pkg;
  const lock = parsePackageLock(input.packageLock);
  if (!lock.ok) return lock;
  const available = parseAvailable(input.available);
  if (!available.ok) return available;

  const findings = findInstalled(pkg.value, lock.value)
    .map((dependency) => compareVersions(dependency, available.value))
    // Not localeCompare: its order can differ between machines. Names are unique.
    .sort((a, b) => (a.name < b.name ? -1 : 1));

  return { ok: true, findings };
}
