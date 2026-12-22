import { isPackageName } from "@/shared/package-name";

const REGISTRY = "https://registry.npmjs.org";
const RETRY_WAIT_MS = 1000;
const MAX_RETRY_AFTER_MS = 5000;
// Date.parse alone reads "1.5" or "-1" as dates in the past.
const HTTP_DATE =
  /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

// "next" is about 26 MB decompressed, so keep maxBytes above 40 MB.
export const LIMITS = { timeoutMs: 15_000, maxBytes: 50 * 1024 * 1024 };

// body is null when the registry says our cached copy is still current (304).
// retryAfterMs is present only when trying again could help.
// pauseMs is present on a 429: every request should wait that long.
export type Attempt =
  | { ok: true; body: string | null; etag?: string }
  | { ok: false; reason: string; retryAfterMs?: number; pauseMs?: number };

export type RequestOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  etag?: string;
  signal?: AbortSignal;
};

const fail = (reason: string, retryAfterMs?: number): Attempt =>
  retryAfterMs === undefined
    ? { ok: false, reason }
    : { ok: false, reason, retryAfterMs };

// Retry-After is either seconds or a date.
function retryAfter(header: string | null): number {
  if (header === null) return RETRY_WAIT_MS;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  if (!HTTP_DATE.test(header)) return RETRY_WAIT_MS;
  const ms = Date.parse(header) - Date.now();
  return Number.isNaN(ms) ? RETRY_WAIT_MS : Math.max(ms, 0);
}

function failStatus({ status, headers }: Response): Attempt {
  if (status === 404) return fail("Not found");
  if (status !== 429 && status < 500) return fail("Registry error");
  const waitMs = retryAfter(headers.get("Retry-After"));
  return {
    ok: false,
    reason: "Registry error",
    // Retrying sooner than asked would ignore the registry, so give up instead.
    ...(waitMs <= MAX_RETRY_AFTER_MS && { retryAfterMs: waitMs }),
    ...(status === 429 && { pauseMs: Math.min(waitMs, MAX_RETRY_AFTER_MS) }),
  };
}

export async function requestPackage(
  name: string,
  fetchFn: typeof fetch,
  options: RequestOptions = {},
): Promise<Attempt> {
  const { timeoutMs = LIMITS.timeoutMs, maxBytes = LIMITS.maxBytes } = options;
  // Checked again where the URL is built, whoever the caller is.
  if (!isPackageName(name)) throw new Error("Invalid name");

  // One signal for the whole attempt: waiting for headers and reading the body.
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([timeout, options.signal])
    : timeout;
  let tooLarge = false;
  let bytes = 0;
  // Sees the body after fetch has decompressed it.
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      tooLarge = bytes > maxBytes;
      if (tooLarge) controller.error(new Error("Too large"));
      else controller.enqueue(chunk);
    },
  });

  try {
    const response = await fetchFn(`${REGISTRY}/${encodeURIComponent(name)}`, {
      headers: {
        Accept: "application/vnd.npm.install-v1+json",
        ...(options.etag && { "If-None-Match": options.etag }),
      },
      redirect: "error",
      credentials: "omit",
      signal,
    });
    if (response.status !== 200 || !response.body) {
      // Frees the connection. A failed cancel changes nothing about the result.
      await response.body?.cancel().catch(() => {});
      return response.status === 304
        ? { ok: true, body: null }
        : failStatus(response);
    }
    const counted = response.body.pipeThrough(counter, { signal });
    const body = await new Response(counted).text();
    const etag = response.headers.get("ETag");
    return etag ? { ok: true, body, etag } : { ok: true, body };
  } catch {
    // The error itself is dropped: it can quote the server or a proxy.
    if (tooLarge) return fail("Too large");
    if (signal.aborted) return fail("Timed out");
    return fail("Registry error", RETRY_WAIT_MS);
  }
}
