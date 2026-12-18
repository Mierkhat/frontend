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
export const knownDeployments: DeploymentBundle[] = pinned.map((b) =>
  bundleSchema.parse(b),
);
export const migrationBundles = knownDeployments.filter(
  (b) => b.enabled && !!b.migration,
);
export const bundles = knownDeployments.filter(
  (b) => b.enabled && !b.migration,
);
export const reader = new rpc.Server("https://soroban-testnet.stellar.org", {
  timeout: 12000,
});
const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SAFE_COPY_KEY = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/;

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

function unavailable(code = "Unavailable"): MierkhatError {
  return new MierkhatError(code, "service.unavailable", true);
}

function safeCode(value: unknown): string {
  return typeof value === "string" && SAFE_CODE.test(value)
    ? value
    : "Unavailable";
}

function safeCopyKey(value: unknown): string {
  return typeof value === "string" &&
    value.length <= 64 &&
    SAFE_COPY_KEY.test(value)
    ? value
    : "service.unavailable";
}

export async function request<T>(
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  let r: Response;
  try {
    r = await fetch("/v1" + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(45000),
    });
  } catch (error) {
    // A timeout or a dropped connection says nothing safe about the
    // server, so I keep the original message out of the error state.
    throw unavailable(isTimeout(error) ? "Timeout" : "Unavailable");
  }
  if (!r.ok) {
    let parsed: unknown;
    try {
      parsed = await r.json();
    } catch (error) {
      if (isTimeout(error)) throw unavailable("Timeout");
      parsed = undefined;
    }
    const e: Record<string, unknown> =
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    throw new MierkhatError(
      r.status === 408 ? "Timeout" : safeCode(e.code),
      r.status === 402
        ? "service.host_paused"
        : r.status === 429
          ? "service.rate_limited"
          : r.status === 408
            ? "service.unavailable"
            : safeCopyKey(e.copyKey),
      e.retryable === true ||
        r.status >= 500 ||
        r.status === 429 ||
        r.status === 408,
    );
  }
  let data: unknown;
  try {
    data = await r.json();
  } catch (error) {
    // A paused host can answer 200 with an HTML page, and a cut-off
    // body is just as unusable. Both read as unavailable here.
    throw unavailable(isTimeout(error) ? "Timeout" : "Unavailable");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw unavailable();
  }
  return data as T;
}
export const api = {
  readiness: (owner: string, epoch: string) =>
    request<WithdrawalReadiness>("/withdrawals/readiness", { owner, epoch }),
  plan: (
    owner: string,
    epoch: string,
    targetRaw: string,
    movementBps: number,
  ) =>
    request<WithdrawalPlan>("/withdrawals/plan", {
      owner,
      epoch,
      targetRaw,
      movementBps,
    }),
  migrationQuote: (
    owner: string,
    epoch: string,
    sharesRaw: string,
    movementBps: number,
  ) =>
    request<MigrationQuote>("/migrations/quote", {
      owner,
      epoch,
      sharesRaw,
      movementBps,
    }),
  network: () => request<NetworkState>("/network"),
  account: (owner: string, epoch?: string) =>
    request<AccountState>(
      "/accounts/" +
        encodeURIComponent(owner) +
        (epoch ? "?epoch=" + encodeURIComponent(epoch) : ""),
    ),
  positions: (owner: string) =>
    request<PositionsState>(
      "/accounts/" + encodeURIComponent(owner) + "/positions",
    ),
  fund: (owner: string) => request<AccountState>("/testnet/fund", { owner }),
  faucet: (owner: string, epoch?: string) =>
    request<{ hash: string; amounts: { symbol: string; amount: string }[] }>(
      "/testnet/faucet",
      { owner, epoch },
    ),
  quote: (owner: string, shares: string, epoch?: string) =>
    request<ExitQuote>("/exit/quote", { owner, shares, epoch }),
  prepare: (d: ExitDraft) => request<Review>("/exit/prepare", d),
  review: (id: string, environment = "testnet") =>
    request<Review>(
      `/reviews/${encodeURIComponent(id)}?environment=${environment}`,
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
  ): Promise<Observation> => {
    try {
      return await request<Observation>(
        `/transactions/${hash}?environment=${environment}`,
      );
    } catch {
      const b = knownDeployments.find((b) => b.environment === environment);
      if (!b) throw new MierkhatError("Environment", "network.wrong");
      return decodeKnownReceipt(
        reader,
        knownDeployments.filter((b) => b.environment === environment),
        hash,
      );
    }
  },
};
