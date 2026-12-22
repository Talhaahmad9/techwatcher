import { expect, test } from "vitest";
import { detectUpgrades } from "@/modules/detect";
import { fetchAvailable, type Cache } from "@/modules/monitor";

// Uses the real registry: run with LIVE=1.
test.skipIf(process.env.LIVE !== "1")(
  "fetches real packages, revalidates them and feeds detectUpgrades",
  async () => {
    const statuses: number[] = [];
    const spy: typeof fetch = async (url, init) => {
      const response = await fetch(url, init);
      statuses.push(response.status);
      return response;
    };
    const map = new Map<string, unknown>();
    const cache: Cache = {
      get: async (name) => map.get(name),
      set: async (name, entry) => {
        map.set(name, entry);
      },
    };
    const names = ["next", "@types/node"];

    const first = await fetchAvailable(names, { fetch: spy, cache });
    const second = await fetchAvailable(names, { fetch: spy, cache });

    expect(first.failures).toStrictEqual([]);
    expect(second).toStrictEqual(first);
    expect(statuses).toStrictEqual([200, 200, 304, 304]);

    const detected = detectUpgrades({
      packageJson: JSON.stringify({
        dependencies: { next: "^15.0.0" },
        devDependencies: { "@types/node": "^22.0.0" },
      }),
      packageLock: JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "node_modules/next": { version: "15.0.0" },
          "node_modules/@types/node": { version: "22.0.0" },
        },
      }),
      available: first.available,
    });

    expect(detected).toMatchObject({
      ok: true,
      findings: [
        { name: "@types/node", status: "DETECTED", update: "major" },
        { name: "next", status: "DETECTED", update: "major" },
      ],
    });
  },
  60_000,
);
