import { describe, expect, test } from "vitest";
import { splitNames } from "./names";

const rejected = { name: "(invalid name)", reason: "Invalid name" };

describe("splitNames", () => {
  test("keeps good names and reports every bad one without echoing it", () => {
    const result = splitNames(["next", "../../secret", 42, "@types/node"]);

    expect(result).toStrictEqual({
      valid: ["next", "@types/node"],
      failures: [rejected, rejected],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("removes duplicates", () => {
    expect(splitNames(["a", "b", "a"])).toStrictEqual({
      valid: ["a", "b"],
      failures: [],
    });
  });

  test("accepts 200 names and reports every other one", () => {
    const names = Array.from({ length: 202 }, (_, i) => `p${i}`);

    const { valid, failures } = splitNames(["p0", ...names]);

    expect(valid).toStrictEqual(names.slice(0, 200));
    expect(failures).toStrictEqual([
      { name: "p200", reason: "Too many packages" },
      { name: "p201", reason: "Too many packages" },
    ]);
  });

  // Both are also properties every object inherits. Only one is a legal npm name.
  test('keeps "constructor" and rejects "__proto__"', () => {
    expect(splitNames(["constructor", "__proto__"])).toStrictEqual({
      valid: ["constructor"],
      failures: [rejected],
    });
  });

  // A caller without TypeScript can pass anything.
  test.each([undefined, null, "next", { length: 1 }])(
    "reports %j, which is not a list, instead of throwing",
    (names) => {
      expect(splitNames(names)).toStrictEqual({
        valid: [],
        failures: [rejected],
      });
    },
  );
});
