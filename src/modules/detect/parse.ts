import { z } from "zod";

// Counted as string length, so the check costs nothing and runs before parsing.
export const MAX_PACKAGE_JSON_CHARS = 1024 * 1024;
export const MAX_PACKAGE_LOCK_CHARS = 20 * 1024 * 1024;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

// Names are copied into the output, so only npm-shaped ones get through.
const MAX_NAME_CHARS = 214;
const PACKAGE_NAME =
  /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;

function isDependencyMap(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([name, range]) =>
        name.length <= MAX_NAME_CHARS &&
        PACKAGE_NAME.test(name) &&
        typeof range === "string",
    )
  );
}

// Not z.record: it silently drops "__proto__" where we want the file rejected.
const dependencyMap = z
  .custom<Record<string, string>>(isDependencyMap)
  .optional();

// z.object drops unknown keys, so extra fields are ignored.
const packageJsonSchema = z.object({
  dependencies: dependencyMap,
  devDependencies: dependencyMap,
});

const lockVersionSchema = z.object({ lockfileVersion: z.literal([2, 3]) });

const packageLockSchema = lockVersionSchema.extend({
  packages: z.record(
    z.string(),
    z.object({
      name: z.string().optional(),
      version: z.string().optional(),
      resolved: z.string().optional(),
      link: z.boolean().optional(),
    }),
  ),
});

export type PackageJson = z.infer<typeof packageJsonSchema>;
export type PackageLock = z.infer<typeof packageLockSchema>;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

// The parser's own message quotes the file, so it is never passed on.
function parseJson(
  text: string,
  file: string,
  maxChars: number,
): Parsed<unknown> {
  if (text.length > maxChars) {
    return fail(`${file} is larger than ${maxChars} characters.`);
  }
  try {
    return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, "")) };
  } catch {
    return fail(`${file} is not valid JSON.`);
  }
}

// path[0] is a key from our schema. Deeper path parts come from the file.
function validate<S extends z.ZodType>(
  schema: S,
  data: unknown,
  file: string,
): Parsed<z.output<S>> {
  const result = schema.safeParse(data);
  if (result.success) return { ok: true, value: result.data };
  const field = result.error.issues[0]?.path[0];
  return fail(
    field === undefined
      ? `${file} must be a JSON object.`
      : `${file} has an invalid "${String(field)}" field.`,
  );
}

export function parsePackageJson(text: string): Parsed<PackageJson> {
  const json = parseJson(text, "package.json", MAX_PACKAGE_JSON_CHARS);
  if (!json.ok) return json;
  return validate(packageJsonSchema, json.value, "package.json");
}

export function parsePackageLock(text: string): Parsed<PackageLock> {
  const json = parseJson(text, "package-lock.json", MAX_PACKAGE_LOCK_CHARS);
  if (!json.ok) return json;
  // Checked first: a v1 lockfile has no "packages", which would hide the real problem.
  if (!lockVersionSchema.safeParse(json.value).success) {
    return fail(
      "package-lock.json: only lockfileVersion 2 and 3 are supported.",
    );
  }
  return validate(packageLockSchema, json.value, "package-lock.json");
}

// Untrusted too. Version strings are checked one by one when they are compared.
const availableSchema = z.record(
  z.string(),
  z.object({ versions: z.array(z.string()), latest: z.string() }),
);

export type Available = z.infer<typeof availableSchema>;

export function parseAvailable(data: unknown): Parsed<Available> {
  const invalid = "available has an invalid shape.";
  // safeParse itself throws when there are too many errors to collect.
  try {
    const result = availableSchema.safeParse(data);
    return result.success ? { ok: true, value: result.data } : fail(invalid);
  } catch {
    return fail(invalid);
  }
}
