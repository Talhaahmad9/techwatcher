import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { describe, expect, test, vi } from "vitest";
import { LIMITS, requestPackage } from "./registry";

const fakeFetch = (response = new Response("{}")) =>
  vi.fn<typeof fetch>().mockResolvedValue(response);

// A body that sends what it is given and then never ends.
function openBody(chunk?: string) {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (chunk) controller.enqueue(new TextEncoder().encode(chunk));
    },
    cancel,
  });
  return { stream, cancel };
}

describe("requestPackage", () => {
  test("asks the fixed host for the small format, without redirects or credentials", async () => {
    const fetch = fakeFetch();

    await requestPackage("@types/node", fetch);

    expect(fetch.mock.calls).toStrictEqual([
      [
        "https://registry.npmjs.org/%40types%2Fnode",
        {
          headers: { Accept: "application/vnd.npm.install-v1+json" },
          redirect: "error",
          credentials: "omit",
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
  });

  test.each(["../../x", "__proto__", "https://evil.example/x", "a?b=1"])(
    "never sends a request for %j",
    async (name) => {
      const fetch = fakeFetch();

      await expect(requestPackage(name, fetch)).rejects.toThrow("Invalid name");
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  test('treats "constructor" as an ordinary package name', async () => {
    const fetch = fakeFetch();

    await requestPackage("constructor", fetch);

    expect(fetch.mock.calls[0][0]).toBe(
      "https://registry.npmjs.org/constructor",
    );
  });

  test("returns the body text", async () => {
    const result = await requestPackage("a", fakeFetch(new Response("héllo")));

    expect(result).toStrictEqual({ ok: true, body: "héllo" });
  });
});

describe("requestPackage limits", () => {
  test("uses 15 seconds and 50 MB by default", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");

    await requestPackage("a", fakeFetch());

    expect(timeout).toHaveBeenCalledWith(15_000);
    expect(LIMITS).toStrictEqual({
      timeoutMs: 15_000,
      maxBytes: 50 * 1024 * 1024,
    });
    timeout.mockRestore();
  });

  test("accepts a body of exactly the limit", async () => {
    const fetch = fakeFetch(new Response("12345"));

    const result = await requestPackage("a", fetch, { maxBytes: 5 });

    expect(result).toStrictEqual({ ok: true, body: "12345" });
  });

  test("counts bytes, not characters", async () => {
    const fetch = fakeFetch(new Response("ééé"));

    const result = await requestPackage("a", fetch, { maxBytes: 5 });

    expect(result).toStrictEqual({ ok: false, reason: "Too large" });
  });

  test("stops one byte over the limit and cancels the download", async () => {
    const { stream, cancel } = openBody("123456");

    const result = await requestPackage("a", fakeFetch(new Response(stream)), {
      maxBytes: 5,
    });

    expect(result).toStrictEqual({ ok: false, reason: "Too large" });
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  test("does not trust Content-Length", async () => {
    const response = new Response("123456", {
      headers: { "Content-Length": "1" },
    });

    const result = await requestPackage("a", fakeFetch(response), {
      maxBytes: 5,
    });

    expect(result).toStrictEqual({ ok: false, reason: "Too large" });
  });

  // A local server, so the real fetch does the decompressing.
  test("counts the size after decompression", async () => {
    const compressed = gzipSync(Buffer.alloc(1024 * 1024));
    const server = createServer((_request, response) => {
      response.writeHead(200, { "Content-Encoding": "gzip" });
      response.end(compressed);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;

    const result = await requestPackage(
      "a",
      (_url, init) => fetch(`http://127.0.0.1:${port}`, init),
      { maxBytes: 100 * 1024 },
    );
    server.close();

    expect(compressed.byteLength).toBeLessThan(100 * 1024);
    expect(result).toStrictEqual({ ok: false, reason: "Too large" });
  });

  test("times out when the body stalls, and cancels it", async () => {
    const { stream, cancel } = openBody("123");

    const result = await requestPackage("a", fakeFetch(new Response(stream)), {
      timeoutMs: 20,
    });

    expect(result).toStrictEqual({ ok: false, reason: "Timed out" });
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  test("times out when no response arrives", async () => {
    // The real fetch rejects like this when its signal fires.
    const silent: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
      });

    const result = await requestPackage("a", silent, { timeoutMs: 20 });

    expect(result).toStrictEqual({ ok: false, reason: "Timed out" });
  });
});

describe("requestPackage failures", () => {
  // retryAfterMs is present only when trying again could help.
  test.each([
    [404, { ok: false, reason: "Not found" }],
    [400, { ok: false, reason: "Registry error" }],
    [204, { ok: false, reason: "Registry error" }],
    [
      429,
      {
        ok: false,
        reason: "Registry error",
        retryAfterMs: 1000,
        pauseMs: 1000,
      },
    ],
    [500, { ok: false, reason: "Registry error", retryAfterMs: 1000 }],
  ])("turns status %i into a fixed reason", async (status, expected) => {
    const body = status === 204 ? null : "SECRET from the server";

    const result = await requestPackage(
      "a",
      fakeFetch(new Response(body, { status })),
    );

    expect(result).toStrictEqual(expected);
  });

  test("sends If-None-Match and reports 304 as an unchanged body", async () => {
    const fetch = fakeFetch(new Response(null, { status: 304 }));

    const result = await requestPackage("a", fetch, { etag: 'W/"1"' });

    expect(fetch.mock.calls[0][1]?.headers).toStrictEqual({
      Accept: "application/vnd.npm.install-v1+json",
      "If-None-Match": 'W/"1"',
    });
    expect(result).toStrictEqual({ ok: true, body: null });
  });

  test("returns the ETag of a new body", async () => {
    const response = new Response("{}", { headers: { ETag: 'W/"2"' } });

    const result = await requestPackage("a", fakeFetch(response));

    expect(result).toStrictEqual({ ok: true, body: "{}", etag: 'W/"2"' });
  });

  test("cancels the body it is not going to read", async () => {
    const { stream, cancel } = openBody();

    await requestPackage("a", fakeFetch(new Response(stream, { status: 404 })));

    expect(cancel).toHaveBeenCalled();
  });

  test("does not pass on a network error's message", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new TypeError("SECRET proxy address"));

    const result = await requestPackage("a", fetch);

    expect(result).toStrictEqual({
      ok: false,
      reason: "Registry error",
      retryAfterMs: 1000,
    });
  });
});
