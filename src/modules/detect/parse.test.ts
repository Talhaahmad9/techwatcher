import { describe, expect, test } from "vitest";
import {
  MAX_PACKAGE_JSON_CHARS,
  MAX_PACKAGE_LOCK_CHARS,
  parseAvailable,
  parsePackageJson,
  parsePackageLock,
} from "./parse";

const SECRET = "hunter2";
const lock = (lockfileVersion: unknown) =>
  JSON.stringify({ lockfileVersion, packages: {} });

function errorOf(result: { ok: boolean; error?: string }): string {
  expect(result.ok).toBe(false);
  return result.error ?? "";
}

describe("parsePackageJson", () => {
  test("accepts a valid file and drops extra fields", () => {
    const text = JSON.stringify({
      name: "app",
      scripts: { dev: "next dev" },
      dependencies: { next: "^15.0.0" },
      devDependencies: { tailwindcss: "^3.4.0" },
    });

    expect(parsePackageJson(text)).toStrictEqual({
      ok: true,
      value: {
        dependencies: { next: "^15.0.0" },
        devDependencies: { tailwindcss: "^3.4.0" },
      },
    });
  });

  test("accepts a file with no dependencies", () => {
    expect(parsePackageJson("{}").ok).toBe(true);
  });

  test("accepts a leading byte order mark, as npm does", () => {
    expect(parsePackageJson("\uFEFF{}").ok).toBe(true);
  });

  test("rejects broken JSON without echoing it", () => {
    const error = errorOf(parsePackageJson(`{"token": ${SECRET}}`));

    expect(error).toBe("package.json is not valid JSON.");
    expect(error).not.toContain(SECRET);
  });

  test.each(["[]", "null", "42", '"text"'])("rejects %s as a file", (text) => {
    expect(errorOf(parsePackageJson(text))).toBe(
      "package.json must be a JSON object.",
    );
  });

  test("names the bad field but not the package or value", () => {
    const text = JSON.stringify({ dependencies: { [SECRET]: 5 } });

    expect(errorOf(parsePackageJson(text))).toBe(
      'package.json has an invalid "dependencies" field.',
    );
  });

  // Raw JSON text, so "__proto__" is a real key and not the object's prototype.
  const withName = (name: string, field = "dependencies") =>
    `{"${field}":{${JSON.stringify(name)}:"^1"}}`;

  test.each([
    "../../x",
    "a/node_modules/b",
    "<img src=x>",
    "a\nb",
    "a\n",
    "",
    "__proto__",
    "a".repeat(215),
  ])("rejects the dependency name %j", (name) => {
    for (const field of ["dependencies", "devDependencies"]) {
      expect(errorOf(parsePackageJson(withName(name, field)))).toBe(
        `package.json has an invalid "${field}" field.`,
      );
    }
  });

  test.each(["constructor", "JSONStream", "@types/node", "a".repeat(214)])(
    "accepts the dependency name %s",
    (name) => {
      expect(parsePackageJson(withName(name)).ok).toBe(true);
    },
  );

  test("rejects oversized text before parsing it", () => {
    const text = " ".repeat(MAX_PACKAGE_JSON_CHARS + 1);

    expect(errorOf(parsePackageJson(text))).toBe(
      `package.json is larger than ${MAX_PACKAGE_JSON_CHARS} characters.`,
    );
  });
});

describe("parsePackageLock", () => {
  test.each([2, 3])("accepts lockfileVersion %i", (version) => {
    expect(parsePackageLock(lock(version)).ok).toBe(true);
  });

  test("keeps only the entry fields we use", () => {
    const text = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "node_modules/next": {
          version: "15.1.0",
          integrity: "sha512-abc",
          license: "MIT",
        },
      },
    });

    expect(parsePackageLock(text)).toStrictEqual({
      ok: true,
      value: {
        lockfileVersion: 3,
        packages: { "node_modules/next": { version: "15.1.0" } },
      },
    });
  });

  test.each([1, 4, "3", undefined])("rejects lockfileVersion %s", (version) => {
    expect(errorOf(parsePackageLock(lock(version)))).toBe(
      "package-lock.json: only lockfileVersion 2 and 3 are supported.",
    );
  });

  test("rejects broken JSON", () => {
    expect(errorOf(parsePackageLock("{"))).toBe(
      "package-lock.json is not valid JSON.",
    );
  });

  test("rejects wrong types", () => {
    const text = JSON.stringify({
      lockfileVersion: 3,
      packages: { "node_modules/a": { version: 1 } },
    });

    expect(errorOf(parsePackageLock(text))).toBe(
      'package-lock.json has an invalid "packages" field.',
    );
  });

  test("rejects oversized text", () => {
    const text = " ".repeat(MAX_PACKAGE_LOCK_CHARS + 1);

    expect(errorOf(parsePackageLock(text))).toContain("is larger than");
  });
});

describe("parseAvailable", () => {
  // zod overflows the stack when it collects this many errors.
  test("does not throw on a huge list of bad versions", () => {
    const data = { a: { versions: Array(200_000).fill(1), latest: "1.0.0" } };

    expect(errorOf(parseAvailable(data))).toBe(
      "available has an invalid shape.",
    );
  });

  test("accepts version data and drops extra fields", () => {
    const data = { a: { versions: ["1.0.0"], latest: "1.0.0", time: 1 } };

    expect(parseAvailable(data)).toStrictEqual({
      ok: true,
      value: { a: { versions: ["1.0.0"], latest: "1.0.0" } },
    });
  });

  test.each([
    null,
    [],
    "text",
    { a: null },
    { a: { versions: "1.0.0", latest: "1.0.0" } },
    { a: { versions: [1], latest: "1.0.0" } },
    { a: { versions: [] } },
  ])("rejects %j", (data) => {
    expect(errorOf(parseAvailable(data))).toBe(
      "available has an invalid shape.",
    );
  });
});
