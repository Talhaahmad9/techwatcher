import semver from "semver";
import { z } from "zod";
import { MAX_VERSIONS, type PackageVersions } from "./shrink";

export type CacheEntry = { etag: string; data: PackageVersions };

// get returns unknown: a stored entry is checked before it is believed.
export type Cache = {
  get(name: string): Promise<unknown>;
  set(name: string, entry: CacheEntry): Promise<void>;
};

export const CACHE_TIMEOUT_MS = 2000;

// A hung cache must cost a moment, not the whole deadline.
function bounded<T>(call: T | Promise<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, CACHE_TIMEOUT_MS, undefined);
    Promise.resolve(call)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

const version = z.string().refine((text) => semver.valid(text) === text);

// The ETag goes into a request header, so it must be a plain quoted string.
const entrySchema = z.object({
  etag: z
    .string()
    .max(256)
    .regex(/^(W\/)?"[\x21\x23-\x7e]*"$/),
  data: z.object({
    versions: z
      .array(version.refine((text) => !semver.prerelease(text)))
      .max(MAX_VERSIONS),
    latest: version,
  }),
});

export async function readEntry(
  cache: Cache | undefined,
  name: string,
): Promise<CacheEntry | null> {
  // A broken cache or a bad entry only costs us a full download.
  try {
    const result = entrySchema.safeParse(await bounded(cache?.get(name)));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export async function writeEntry(
  cache: Cache | undefined,
  name: string,
  entry: CacheEntry,
): Promise<void> {
  // The same rules as reading: never store what we would refuse to load.
  try {
    if (!entrySchema.safeParse(entry).success) return;
    await bounded(cache?.set(name, entry));
  } catch {
    // The result is already in hand. The next run just downloads it again.
  }
}
