import { describe, expect, test } from "vitest";
import { isPackageName } from "@/shared/package-name";

describe("isPackageName", () => {
  test.each(["next", "@types/node", "JSONStream", "a".repeat(214)])(
    "accepts %s",
    (name) => {
      expect(isPackageName(name)).toBe(true);
    },
  );

  test.each([
    "",
    "..",
    "../../x",
    "a/b",
    "a\n",
    "__proto__",
    "a?b=1",
    "a#b",
    "%2e%2e",
    "https://evil.example/x",
    "a".repeat(215),
    42,
    null,
    undefined,
    ["next"],
  ])("rejects %j", (name) => {
    expect(isPackageName(name)).toBe(false);
  });
});
