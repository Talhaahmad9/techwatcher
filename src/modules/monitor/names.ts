import { isPackageName } from "@/shared/package-name";

export const MAX_NAMES = 200;

export type Failure = { name: string; reason: string };

// A new object each time, and never the rejected text itself.
const invalidName = (): Failure => ({
  name: "(invalid name)",
  reason: "Invalid name",
});

export function splitNames(names: unknown): {
  valid: string[];
  failures: Failure[];
} {
  if (!Array.isArray(names)) return { valid: [], failures: [invalidName()] };
  const unique = [...new Set(names.filter(isPackageName))];
  const invalid = names.filter((name) => !isPackageName(name)).map(invalidName);
  const overflow = unique
    .slice(MAX_NAMES)
    .map((name) => ({ name, reason: "Too many packages" }));
  return {
    valid: unique.slice(0, MAX_NAMES),
    failures: invalid.concat(overflow),
  };
}
