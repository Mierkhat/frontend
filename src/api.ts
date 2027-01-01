import {
  bundleSchema,
  decodeKnownReceipt,
  MierkhatError,
  rpc,
  type DeploymentBundle,
  type ExitDraft,
  type Review,
  type SignedAttempt,
  type Observation,
  type NetworkState,
  type AccountState,
  type PositionsState,
  type ExitQuote,
  type SetupDraft,
  type SetupReview,
  type WithdrawalReadiness,
  type WithdrawalPlan,
  type MigrationQuote,
} from "@mierkhat/sdk";
import pinned from "./deployments.json" with { type: "json" };
import { isDistinctMigrationRoute } from "./migration-review.js";
export const knownDeployments: DeploymentBundle[] = pinned.map((b) =>
  bundleSchema.parse(b),
);
export const migrationBundles = knownDeployments.filter(
  (b) => b.enabled && isDistinctMigrationRoute(b),
);
export const bundles = knownDeployments.filter(
  (b) => b.enabled && !b.migration,
);
export const reader = new rpc.Server("https://soroban-testnet.stellar.org", {
  timeout: 12000,
});
export interface ApiError extends MierkhatError {
  retryAfterSeconds?: number;
}
function parseRetryAfter(value: string | null): number | undefined {
  const hint = value?.trim();
  if (!hint) return;
  if (/^\d+$/.test(hint)) {
    const seconds = Number(hint);
    return Number.isSafeInteger(seconds) && seconds > 0
      ? seconds
      : undefined;
  }
  const timestamp = Date.parse(hint);
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toUTCString() !== hint
  )
    return;
  const seconds = Math.ceil((timestamp - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
}
function combineSignals(signal?: AbortSignal, timeoutMs = 45000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  const any = (
    AbortSignal as unknown as {
      any?: (signals: AbortSignal[]) => AbortSignal;
    }
  ).any;
  if (typeof any === "function") return any.call(AbortSignal, [signal, timeout]);
  const controller = new AbortController();
  function cleanup() {
    signal!.removeEventListener("abort", onCaller);
    timeout.removeEventListener("abort", onTimeout);
  }
  function abort(source: AbortSignal) {
    cleanup();
    controller.abort(source.reason);
  }
  function onCaller() {
    abort(signal!);
  }
  function onTimeout() {
    abort(timeout);
  }
  if (signal.aborted) onCaller();
  else if (timeout.aborted) onTimeout();
  else {
    signal.addEventListener("abort", onCaller, { once: true });
    timeout.addEventListener("abort", onTimeout, { once: true });
  }
  return controller.signal;
}
export async function request<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
  timeoutOrSignal: number | AbortSignal = 45000,
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetch("/v1" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: typeof timeoutOrSignal === "number"
      ? combineSignals(signal, timeoutOrSignal)
      : combineSignals(timeoutOrSignal),
  });
  if (!r.ok) {
    let code: string | undefined;
    let copyKey: string | undefined;
    let retryable = false;
    try {
      const body: unknown = await r.json();
      if (typeof body === "object" && body !== null) {
        const error = body as Record<string, unknown>;
        code = typeof error.code === "string" ? error.code : undefined;
        copyKey =
          typeof error.copyKey === "string" ? error.copyKey : undefined;
        retryable = error.retryable === true;
      }
    } catch {}
    const canRetry = retryable || r.status >= 500 || r.status === 429;
    const error: ApiError = new MierkhatError(
      code ?? "Unavailable",
      r.status === 402
        ? "service.host_paused"
        : r.status === 429
          ? "service.rate_limited"
          : copyKey ?? "service.unavailable",
      canRetry,
    );
    const retryAfterSeconds = canRetry
      ? parseRetryAfter(r.headers.get("Retry-After"))
      : undefined;
    if (retryAfterSeconds !== undefined)
      Object.assign(error, { retryAfterSeconds });
    throw error;
  }
  return r.json() as Promise<T>;
}
export const api = {
  readiness: (owner: string, epoch: string, signal?: AbortSignal) =>
    request<WithdrawalReadiness>(
      "/withdrawals/readiness",
      { owner, epoch },
      undefined,
      signal,
    ),
  plan: (
    owner: string,
    epoch: string,
    targetRaw: string,
    movementBps: number,
    signal?: AbortSignal,
  ) =>
    request<WithdrawalPlan>(
      "/withdrawals/plan",
      {
        owner,
        epoch,
        targetRaw,
        movementBps,
      },
      undefined,
      signal,
    ),
  migrationQuote: (
    owner: string,
    epoch: string,
    sharesRaw: string,
    movementBps: number,
    signal?: AbortSignal,
  ) =>
    request<MigrationQuote>(
      "/migrations/quote",
      {
        owner,
        epoch,
        sharesRaw,
        movementBps,
      },
      undefined,
      signal,
    ),
  network: (signal?: AbortSignal) =>
    request<NetworkState>("/network", undefined, undefined, 12000, signal),
  account: (owner: string, epoch?: string, signal?: AbortSignal) =>
    request<AccountState>(
      "/accounts/" +
        encodeURIComponent(owner) +
        (epoch ? "?epoch=" + encodeURIComponent(epoch) : ""),
      undefined,
      undefined,
      signal,
    ),
  positions: (owner: string, signal?: AbortSignal) =>
    request<PositionsState>(
      "/accounts/" + encodeURIComponent(owner) + "/positions",
      undefined,
      undefined,
      signal,
    ),
  fund: (owner: string) => request<AccountState>("/testnet/fund", { owner }),
  faucet: (owner: string, epoch?: string) =>
    request<{ hash: string; amounts: { symbol: string; amount: string }[] }>(
      "/testnet/faucet",
      { owner, epoch },
    ),
  quote: (owner: string, shares: string, epoch?: string, signal?: AbortSignal) =>
    request<ExitQuote>(
      "/exit/quote",
      { owner, shares, epoch },
      undefined,
      signal,
    ),
  prepare: (d: ExitDraft) => request<Review>("/exit/prepare", d),
  review: (id: string, environment = "testnet", signal?: AbortSignal) =>
    request<Review>(
      `/reviews/${encodeURIComponent(id)}?environment=${environment}`,
      undefined,
      undefined,
      signal,
    ),
  submit: (a: SignedAttempt) =>
    request<{ hash: string }>(
      "/exit/submit",
      {
        environment: a.environment,
        epoch: a.epoch,
        signedXdr: a.signedXdr,
        claimedHash: a.txHash,
        reviewId: a.review.reviewId,
      },
      { "Idempotency-Key": a.signedEnvelopeDigest },
    ),
  setupPrepare: (d: SetupDraft, epoch?: string) =>
    request<SetupReview>("/setup/prepare", { ...d, epoch }),
  setupSubmit: (signedXdr: string, review: SetupReview) =>
    request<{ hash: string }>("/setup/submit", { signedXdr, review }),
  status: async (
    hash: string,
    environment = "testnet",
    signal?: AbortSignal,
  ): Promise<Observation> => {
    try {
      return await request<Observation>(
        `/transactions/${hash}?environment=${environment}`,
        undefined,
        undefined,
        signal,
      );
    } catch (e) {
      if (!(e instanceof MierkhatError) || !e.retryable) throw e;
    }
    if (signal?.aborted)
      throw signal.reason ?? new DOMException("Aborted", "AbortError");
    const b = knownDeployments.find((b) => b.environment === environment);
    if (!b) throw new MierkhatError("Environment", "network.wrong");
    const fallback = await decodeKnownReceipt(
      reader,
      knownDeployments.filter((b) => b.environment === environment),
      hash,
    );
    signal?.throwIfAborted();
    return {
      ...fallback,
      provider: fallback.provider ?? reader.serverURL.toString().replace(/\/$/, ""),
    };
  },
};
