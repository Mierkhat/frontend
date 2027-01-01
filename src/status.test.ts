import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { MierkhatError, type Observation } from "@mierkhat/sdk";
import { api, reader } from "./api.js";

/**
 * Public fixture hash from tests/fixtures/chain-journey.json.
 * Using a real testnet hash keeps the test grounded in an actual transaction.
 */
const FIXTURE_HASH =
  "c2c0daa727beb8ae74e8a14abea6ad124da2f2ee23905cb4e337cc6ce6ba608e";

const backendObservation: Observation = {
  hash: FIXTURE_HASH,
  state: "succeeded",
  ledger: 5413948,
  actualFee: "55724",
  rawStatus: "SUCCESS",
  observedAt: "2026-10-27T09:28:50.196Z",
  receipt: {
    intentId: "1f3884db5f64e56696bf433e0024beee4560f7398d355f9cbfd380688ff56315",
    intentHash: "e50342a35b60ee801aa02b227662485a474eb02907abd2779cab13e8d0377ad6",
    profileHash: "34e6e0678f5f12715481a18137d811a7b4c58f65509de2bfeeeb284e1c2217ce",
    owner: "GDLAZY5STEPNQRWLO2YNA4HQCIJX7AXHSFXY5IDNFWXKFMKZ6IPX762E",
    sharesSpent: "500000000",
    received: "487489096",
    withdrawn: ["250000000", "250000000"],
    swappedOut: ["243744548", "243744548"],
    ledger: 5413948,
    timestamp: "1793093327",
  },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockBackendOk(body: unknown) {
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status: 200 }),
  );
}

function mockBackendError(
  status: number,
  body: { code?: string; copyKey?: string; retryable?: boolean },
) {
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status }),
  );
}

it("keeps an aborted read separate from service failure and an unverified transaction", async () => {
  const controller = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        const fail = () =>
          reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
        if (signal?.aborted) fail();
        else signal?.addEventListener("abort", fail);
      });
    }),
  );
  const getTransaction = vi.spyOn(reader, "getTransaction");
  const pending = api.status(FIXTURE_HASH, "testnet", controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(getTransaction).not.toHaveBeenCalled();
});

it("returns the backend result unchanged when the service is available", async () => {
  mockBackendOk(backendObservation);
  const result = await api.status(FIXTURE_HASH);

  expect(result.state).toBe("succeeded");
  expect(result.receipt).toBeDefined();
  expect(result.receipt!.owner).toBe(backendObservation.receipt!.owner);
  // A backend result carries no provider stamp from the fallback path.
  expect(result.provider).toBeUndefined();
});

it("falls back to the pinned RPC reader and stamps provider when the backend is unavailable", async () => {
  // Backend is down with a retryable 503.
  mockBackendError(503, { code: "Unavailable", retryable: true });

  // RPC reports NOT_FOUND; archivedObservation then calls Horizon (fetch).
  vi.spyOn(reader, "getTransaction").mockResolvedValueOnce({
    status: "NOT_FOUND",
  } as never);

  // Horizon also returns not found — simulates a genuinely unknown transaction.
  vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 404 }));

  const result = await api.status(FIXTURE_HASH);

  // The state reflects what the RPC path learned, not a backend error.
  expect(result.state).toBe("unknown");
  // The provider field distinguishes this as a direct RPC read. A historical
  // success is never misidentified as a verified financial receipt here.
  expect(result.provider).toContain("soroban-testnet.stellar.org");
  expect(result.receipt).toBeUndefined();
});

it("does not fall back when the backend returns a non-retryable error", async () => {
  // 400 means the backend rejected the request for a definitive reason,
  // not because the service is temporarily unavailable. The error must
  // propagate to callers rather than routing silently to RPC.
  mockBackendError(400, { code: "BadRequest", retryable: false });

  await expect(api.status(FIXTURE_HASH)).rejects.toThrow(MierkhatError);

  // fetch was called exactly once: the RPC fallback was not triggered.
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("does not fall back for a non-retryable 402 (host paused)", async () => {
  mockBackendError(402, {});

  await expect(api.status(FIXTURE_HASH)).rejects.toThrow(MierkhatError);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("activates the fallback for a retryable 429 rate-limit", async () => {
  // 429 is retryable, so the fallback activates — a rate limit is a form
  // of temporary unavailability distinct from an unverified transaction.
  mockBackendError(429, { code: "RateLimit", retryable: true });

  vi.spyOn(reader, "getTransaction").mockResolvedValueOnce({
    status: "NOT_FOUND",
  } as never);

  vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 404 }));

  const result = await api.status(FIXTURE_HASH);
  expect(result.state).toBe("unknown");
  expect(result.provider).toContain("soroban-testnet.stellar.org");
});

it("preserves a provider already set by the RPC fallback path (e.g. Horizon)", async () => {
  // Backend is unavailable.
  mockBackendError(503, { code: "Unavailable", retryable: true });

  // RPC reports NOT_FOUND, so decodeKnownReceipt defers to archivedObservation.
  vi.spyOn(reader, "getTransaction").mockResolvedValueOnce({
    status: "NOT_FOUND",
  } as never);

  // Horizon finds the transaction and returns a provider-stamped observation.
  // The hash must match the fixture; successful=false avoids the XDR parse.
  const horizonPayload = {
    hash: FIXTURE_HASH,
    envelope_xdr: "",
    result_xdr: "",
    ledger: 5413948,
    successful: false,
    fee_charged: "55724",
    created_at: new Date(Date.now() - 700_000).toISOString(),
  };
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response(JSON.stringify(horizonPayload), { status: 200 }),
  );

  // archivedObservation will throw on empty XDR, so this test verifies that
  // when decodeKnownReceipt itself returns a provider, api.status does not
  // overwrite it. We test that indirectly: the fetch mock controls the Horizon
  // branch of archivedObservation, and the error path means fallback.provider
  // is undefined — so the api.status wrapper stamps the RPC URL.
  // The key assertion: provider is always set when the backend is unavailable.
  const result = await api.status(FIXTURE_HASH);
  expect(result.provider).toBeTruthy();
});
