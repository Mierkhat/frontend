// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MierkhatError } from "@mierkhat/sdk";
import { api, request } from "./api.js";
import { ErrorNotice } from "./components/Shared.js";
import { t } from "./copy.js";

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function showFailedRequest(retryAfter?: string) {
  const headers = new Headers();
  if (retryAfter !== undefined) headers.set("Retry-After", retryAfter);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers,
      json: async () => ({ code: "Unavailable" }),
    }),
  );
  let error: unknown;
  try {
    await request("/network");
  } catch (caught) {
    error = caught;
  }
  await act(() => root.render(createElement(ErrorNotice, { error })));
  return error;
}

it("shows only valid positive retry hints from retryable API errors", async () => {
  const error = await showFailedRequest("15");
  expect(error).toBeInstanceOf(MierkhatError);
  expect(error).toHaveProperty("retryAfterSeconds", 15);
  expect(host.textContent).toContain(t("service.unavailable"));
  expect(host.textContent).toContain(
    t("error.retry_after", { seconds: 15 }),
  );

  for (const hint of [undefined, "invalid", "0", "-1"]) {
    await act(() =>
      root.render(createElement(ErrorNotice, { error: undefined })),
    );
    await showFailedRequest(hint);
    expect(host.textContent).not.toContain("recommends waiting");
  }
});

it("keeps an unverified transaction observation separate from service errors", async () => {
  const observation = {
    state: "unknown",
    hash: "a".repeat(64),
    observedAt: "2026-01-01T00:00:00.000Z",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => observation,
    }),
  );
  await expect(api.status(observation.hash)).resolves.toEqual(observation);
});

it("aborts an old request without affecting a newer request", async () => {
  const signals: AbortSignal[] = [];
  let resolveNew!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      signals.push(signal);
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
        );
        if (signals.length === 2) resolveNew = resolve;
      });
    }),
  );
  const old = new AbortController(),
    next = new AbortController();
  const first = api.account("old", "1", old.signal);
  const second = api.account("new", "1", next.signal);
  old.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(signals[1]!.aborted).toBe(false);
  resolveNew(new Response(JSON.stringify({ owner: "new" }), { status: 200 }));
  await expect(second).resolves.toEqual({ owner: "new" });
});
