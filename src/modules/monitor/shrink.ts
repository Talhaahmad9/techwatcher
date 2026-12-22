import semver from "semver";
import { z } from "zod";

export const MAX_VERSIONS = 5000;
export const DEPRECATED_LATEST = "Latest version is deprecated";
// Before filtering. "next" has about 4,100.
const MAX_RAW_VERSIONS = 50_000;

export type PackageVersions = { versions: string[]; latest: string };

// z.object drops unknown keys, and z.record drops "__proto__".
const packumentSchema = z.object({
  "dist-tags": z.object({ latest: z.string() }),
  versions: z.record(
    z.string(),
    z.object({ deprecated: z.unknown().optional() }),
  ),
});

// Returns null for anything we cannot use. No error text leaves this function.
export function shrink(
  body: string,
): PackageVersions | typeof DEPRECATED_LATEST | null {
  // Both can throw: JSON.parse on bad JSON, zod on a huge number of errors.
  try {
    const json = JSON.parse(body);
    // Counted before zod, which would copy every entry first.
    if (Object.keys(json?.versions ?? {}).length > MAX_RAW_VERSIONS) {
      return null;
    }
    const packument = packumentSchema.parse(json);
    const latest = semver.valid(packument["dist-tags"].latest);
    if (latest === null) return null;
    const entries = Object.entries(packument.versions);
    // No substitute: choosing another version is not this module's decision.
    const deprecated = entries.some(
      ([raw, entry]) => entry.deprecated && semver.valid(raw) === latest,
    );
    if (deprecated) return DEPRECATED_LATEST;
    // semver.valid returns a normalised copy, so raw registry text goes no further.
    const versions = entries.flatMap(
      ([raw, { deprecated }]) => {
        const version = semver.valid(raw);
        const stable = version !== null && !semver.prerelease(version);
        return stable && !deprecated ? [version] : [];
      },
    );
    if (versions.length > MAX_VERSIONS) return null;
    return { versions, latest };
  } catch {
    return null;
  }
}
