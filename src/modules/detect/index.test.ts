import { describe, expect, test } from "vitest";
import { detectUpgrades } from "@/modules/detect";

const input = {
  packageJson: JSON.stringify({
    dependencies: { react: "^19.0.0", next: "^15.0.0" },
    devDependencies: { tailwindcss: "^3.4.0" },
  }),
  packageLock: JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "node_modules/next": { version: "15.1.0" },
      "node_modules/react": { version: "19.1.0" },
      "node_modules/tailwindcss": { version: "3.4.1" },
    },
  }),
  available: {
    next: { versions: ["15.1.0", "15.5.2", "16.0.0"], latest: "16.0.0" },
    react: { versions: ["19.1.0"], latest: "19.1.0" },
    tailwindcss: { versions: ["3.4.1", "3.4.17", "4.0.0"], latest: "4.0.0" },
  },
};

describe("detectUpgrades", () => {
  test("reports a Next.js 15 and Tailwind 3 project, sorted by name", () => {
    expect(detectUpgrades(input)).toStrictEqual({
      ok: true,
      findings: [
        {
          name: "next",
          isDev: false,
          declaredRange: "^15.0.0",
          installed: "15.1.0",
          latestInRange: "15.5.2",
          latestInMajor: "15.5.2",
          latest: "16.0.0",
          update: "major",
          status: "DETECTED",
          reason: null,
        },
        {
          name: "react",
          isDev: false,
          declaredRange: "^19.0.0",
          installed: "19.1.0",
          latestInRange: "19.1.0",
          latestInMajor: "19.1.0",
          latest: "19.1.0",
          update: "none",
          status: "DETECTED",
          reason: null,
        },
        {
          name: "tailwindcss",
          isDev: true,
          declaredRange: "^3.4.0",
          installed: "3.4.1",
          latestInRange: "3.4.17",
          latestInMajor: "3.4.17",
          latest: "4.0.0",
          update: "major",
          status: "DETECTED",
          reason: null,
        },
      ],
    });
  });

  test("returns plain JSON", () => {
    const result = detectUpgrades(input);

    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  });

  test("gives the same result twice", () => {
    expect(detectUpgrades(input)).toStrictEqual(detectUpgrades(input));
  });

  test.each([
    ["packageJson", { ...input, packageJson: "{" }],
    ["packageLock", { ...input, packageLock: "{" }],
    ["available", { ...input, available: null }],
    ["a missing text", { ...input, packageJson: undefined }],
    ["no input at all", undefined],
  ])("returns ok: false for bad %s", (_name, bad) => {
    // A caller without TypeScript can pass anything.
    const result = detectUpgrades(bad as unknown as typeof input);

    expect(result).toStrictEqual({ ok: false, error: expect.any(String) });
  });
});

describe("detectUpgrades with a rejected declaration", () => {
  const detect = (spec: string) =>
    detectUpgrades({
      packageJson: JSON.stringify({ dependencies: { a: spec } }),
      packageLock: input.packageLock,
      available: {},
    });

  test.each([
    "https://h/TOKEN/x.tgz",
    "https://h/x#TOKEN",
    "https://h/x;token=TOKEN",
    "npm:a@https://u:TOKEN@h/x",
    "git+https://TOKEN@github.com/o/r",
    "https://u:p@ss@host/a.tgz",
    "https://host/a.tgz?token=TOKEN",
    "git+https://TOKEN@host/r#v1",
    "u:TOKEN@github.com:o/r.git",
    "TOKEN@github.com:o/r.git",
    "https:/u:TOKEN@host/a.tgz",
    "git+https:\\\\TOKEN@host/r",
    "https://u:TO/KEN@host/a.tgz",
    "https://h/a?a=1#?token=TOKEN",
    "https://h/a.tgz#token=TOKEN",
    "npm:@scope/b@^1",
    "github:o/r#semver:>=1.0.0",
  ])("never copies %s into the output", (spec) => {
    const result = detect(spec);
    const output = JSON.stringify(result);

    expect(result).toMatchObject({
      ok: true,
      findings: [{ declaredRange: null, installed: null }],
    });
    expect(output).not.toContain("TOKEN");
    expect(output).not.toContain(JSON.stringify(spec).slice(1, -1));
  });

  test("rejects a million # characters in under a second", () => {
    const start = performance.now();
    const result = detect("#".repeat(1_000_000));

    expect(performance.now() - start).toBeLessThan(1000);
    expect(result).toMatchObject({
      ok: true,
      findings: [{ declaredRange: null }],
    });
  });
});

test("never copies a bare token into the output", () => {
  const result = detectUpgrades({
    ...input,
    packageJson: JSON.stringify({ dependencies: { next: "ghp_abc123" } }),
  });

  expect(result).toMatchObject({
    ok: true,
    findings: [{ declaredRange: null, installed: null, status: "UNKNOWN" }],
  });
  expect(JSON.stringify(result)).not.toContain("ghp_abc123");
});
