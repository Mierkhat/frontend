import { afterEach, describe, expect, it, vi } from "vitest";
import { MierkhatError } from "@mierkhat/sdk";
import { api } from "./api.js";

// Stands in for any server fragment that must never reach the screen.
const FRAGMENT = "SECRET-FRAGMENT-9f3";
const HTML_PAUSE =
  "<html><body><h1>Hosting paused</h1><p>" + FRAGMENT + "</p></body></html>";

function respond(body: string, status = 200, contentType = "text/html") {
  const fetchMock = vi.fn(async () =>
    new Response(body, { status, headers: { "Content-Type": contentType } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function rejectWith(error: Error) {
  const fetchMock = vi.fn(async () => {
    throw error;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function expectStable(
  promise: Promise<unknown>,
  code: string,
  copyKey: string,
) {
  const error: unknown = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MierkhatError);
  const stable = error as MierkhatError;
  expect(stable.code).toBe(code);
  expect(stable.copyKey).toBe(copyKey);
  expect(String(stable)).not.toContain(FRAGMENT);
  expect(stable.code).not.toContain(FRAGMENT);
  expect(stable.copyKey).not.toContain(FRAGMENT);
  return stable;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("availability responses that are not clean JSON", () => {
  it("turns a health request timeout into a stable unavailable state", async () => {
    rejectWith(new DOMException(FRAGMENT, "TimeoutError"));
    const error = await expectStable(
      api.network(),
      "Timeout",
      "service.unavailable",
    );
    expect(error.retryable).toBe(true);
  });

  it("turns a dropped quote connection into unavailable, not unverified", async () => {
    rejectWith(new TypeError("fetch failed: " + FRAGMENT));
    const error = await expectStable(
      api.quote("GOWNER", "100"),
      "Unavailable",
      "service.unavailable",
    );
    expect(error.copyKey).not.toBe("success.receipt_unavailable");
    expect(error.retryable).toBe(true);
  });

  it("maps an HTML hosting pause on the quote API to host paused", async () => {
    respond(HTML_PAUSE, 402);
    await expectStable(api.quote("GOWNER", "100"), "Unavailable", "service.host_paused");
  });

  it("maps an HTML 503 on the health API to unavailable", async () => {
    respond(HTML_PAUSE, 503);
    const error = await expectStable(
      api.network(),
      "Unavailable",
      "service.unavailable",
    );
    expect(error.retryable).toBe(true);
  });

  it("maps an HTML 429 to rate limited", async () => {
    respond(HTML_PAUSE, 429);
    await expectStable(api.network(), "Unavailable", "service.rate_limited");
  });

  it("maps an HTML 408 to a timeout state", async () => {
    respond(HTML_PAUSE, 408);
    const error = await expectStable(
      api.quote("GOWNER", "100"),
      "Timeout",
      "service.unavailable",
    );
    expect(error.retryable).toBe(true);
  });

  it("rejects an HTML page returned with a 200 status", async () => {
    respond(HTML_PAUSE, 200);
    await expectStable(api.network(), "Unavailable", "service.unavailable");
  });

  it("rejects malformed JSON returned with a 200 status", async () => {
    respond('{"quote": "' + FRAGMENT, 200, "application/json");
    await expectStable(
      api.quote("GOWNER", "100"),
      "Unavailable",
      "service.unavailable",
    );
  });

  it("rejects an empty 200 body", async () => {
    respond("", 200, "application/json");
    await expectStable(api.network(), "Unavailable", "service.unavailable");
  });

  it.each(['"' + FRAGMENT + '"', "null", '["' + FRAGMENT + '"]', "42"])(
    "rejects a 200 JSON body that is not an object: %s",
    async (body) => {
      respond(body, 200, "application/json");
      await expectStable(
        api.quote("GOWNER", "100"),
        "Unavailable",
        "service.unavailable",
      );
    },
  );

  it("does not show fragment-like code or copy key from a JSON error", async () => {
    respond(
      JSON.stringify({
        code: "<b>" + FRAGMENT + "</b>",
        copyKey: "Server said: " + FRAGMENT,
        retryable: false,
      }),
      400,
      "application/json",
    );
    await expectStable(
      api.quote("GOWNER", "100"),
      "Unavailable",
      "service.unavailable",
    );
  });

  it("keeps a clean JSON error code, copy key and retry flag as sent", async () => {
    respond(
      JSON.stringify({
        code: "NotFound",
        copyKey: "exit.not_found",
        retryable: true,
      }),
      404,
      "application/json",
    );
    const error = await expectStable(
      api.quote("GOWNER", "100"),
      "NotFound",
      "exit.not_found",
    );
    expect(error.retryable).toBe(true);
  });

  it("returns a clean health response unchanged", async () => {
    const payload = { environment: "testnet", ledger: 123 };
    const fetchMock = respond(
      JSON.stringify(payload),
      200,
      "application/json",
    );
    await expect(api.network()).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/network",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("returns a clean quote response unchanged with the same request", async () => {
    const payload = { shares: "100", amount: "250" };
    const fetchMock = respond(
      JSON.stringify(payload),
      200,
      "application/json",
    );
    await expect(api.quote("GOWNER", "100")).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/exit/quote",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ owner: "GOWNER", shares: "100" }),
      }),
    );
  });
});
