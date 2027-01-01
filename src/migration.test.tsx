// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatAmount,
  type AccountState,
  type MigrationQuote,
  type Review,
} from "@mierkhat/sdk";
import { Migration } from "./pages/Migration.js";
import { api, migrationBundles } from "./api.js";

vi.mock("./api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api.js")>();
  return {
    ...real,
    api: {
      ...real.api,
      account: vi.fn(),
      migrationQuote: vi.fn(),
      prepare: vi.fn(),
    },
  };
});

vi.mock("@mierkhat/sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@mierkhat/sdk")>();
  return {
    ...real,
    latestLedger: vi.fn().mockResolvedValue({ sequence: 1000, timestamp: "1700000000" }),
    reviewLedger: vi.fn().mockResolvedValue({ sequence: 1000, timestamp: "1700000000" }),
    verifyReview: vi.fn(),
  };
});

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
});

const [bundleA, bundleB] = migrationBundles as [
  (typeof migrationBundles)[0],
  (typeof migrationBundles)[0],
];

const identity = {
  address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN",
  networkPassphrase: bundleA.networkPassphrase,
};

function funded(): AccountState {
  return {
    owner: identity.address,
    funded: true,
    sharesRaw: "1000000000",
    tokens: bundleA.tokens.map((t) => ({ ...t, trusted: true, balance: "0" })),
  } as unknown as AccountState;
}

function makeQuote(bundle = bundleA): MigrationQuote {
  const minWithdraw = bundle.profile.assets.map(() => "0");
  const minSwap = bundle.profile.assets.map(() => "0");
  return {
    destinationSharesRaw: "950000000",
    depositedRaw: ["950000000"],
    refundsRaw: [],
    refundAssets: [],
    draft: {
      intent: {
        shares: "1000000000",
        owner: identity.address,
        recipient: identity.address,
        network_id: bundle.profile.network_id,
        guard: bundle.guard,
        profile_hash: bundle.profileHash,
        migration: {
          min_destination_shares: "900000000",
          min_deposit: bundle.migration!.destination_assets.map(() => "0"),
          convert_inputs: bundle.migration!.destination_assets.map(() => "0"),
        },
        min_withdraw: minWithdraw,
        min_swap: minSwap,
        min_receive: "0",
        valid_before_time: "9999999999",
        valid_before_ledger: 9999999,
      },
      epoch: bundle.epoch,
      environment: "testnet",
    },
  } as unknown as MigrationQuote;
}

function makeReview(bundle = bundleA): Review {
  return {
    envelopeDigest: "aabbcc",
    preparedTime: String(Math.floor(Date.now() / 1000)),
    intentHash: "ddeeff",
    reviewId: "test-review-id",
    feeMaximumStroops: "1000000",
    expectedDestinationSharesRaw: "950000000",
    draft: makeQuote(bundle).draft,
  } as unknown as Review;
}

/** Fire a React-compatible change on an input by updating its value via the
 *  native setter so React's synthetic event layer picks it up. */
function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Fire a React-compatible change on a select element. */
function setSelectValue(select: HTMLSelectElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    "value",
  )?.set;
  nativeSetter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Find a button by its full trimmed text content. */
function button(text: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.trim() === text,
  );
}

describe("Migration route guard: stale quote from a changed route", () => {
  it("falls back from an invalid requested epoch to a distinct-vault route", async () => {
    vi.mocked(api.account).mockResolvedValue(funded());
    window.history.replaceState(null, "", "/?epoch=unsupported");
    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );

    expect(host.querySelector<HTMLSelectElement>("select")?.value).toBe(
      bundleA.epoch,
    );
    expect(bundleA.profile.vault.address).not.toBe(
      bundleA.migration!.destination.address,
    );
    expect(host.textContent).toContain(
      "A migration must move shares to a different vault.",
    );
  });

  it("exposes each exact refund with its token label inside a keyboard-operable disclosure", async () => {
    const refundTokens = bundleA.tokens.slice(0, 2);
    vi.mocked(api.account).mockResolvedValue(funded());
    vi.mocked(api.migrationQuote).mockResolvedValue({
      ...makeQuote(),
      refundsRaw: ["1234", "5678"],
      refundAssets: refundTokens.map((token) => token.address),
    });

    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );
    const amountInput = host.querySelector<HTMLInputElement>("input")!;
    await act(() => setInputValue(amountInput, "100"));
    await act(() => button("Check this move")!.click());

    const disclosure = host.querySelector<HTMLDetailsElement>(
      ".migration-quote details",
    )!;
    const summary = disclosure.querySelector("summary")!;
    expect(disclosure.open).toBe(false);
    await act(async () => summary.click());
    expect(disclosure.open).toBe(true);

    const refundRows = Array.from(
      disclosure.querySelectorAll(".migration-refunds > div"),
    );
    expect(refundRows).toHaveLength(2);
    refundRows.forEach((row, index) => {
      const token = refundTokens[index]!;
      expect(row.querySelector("dt")?.textContent).toBe(
        `Refund in ${token.symbol}`,
      );
      expect(row.querySelector("dd")?.textContent).toContain(
        formatAmount(index === 0 ? "1234" : "5678", token.decimals),
      );
      expect(row.querySelector("dd")?.textContent).toContain(token.symbol);
    });
  });

  it("shows the quote panel and enables the review button for the active route", async () => {
    vi.mocked(api.account).mockResolvedValue(funded());
    vi.mocked(api.migrationQuote).mockResolvedValue(makeQuote());

    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );

    // Set a valid share amount.
    const amountInput = host.querySelector<HTMLInputElement>("input")!;
    await act(() => setInputValue(amountInput, "100"));

    // Request a quote.
    await act(() => button("Check this move")!.click());

    // The quote panel should appear with "Review migration" enabled.
    expect(host.querySelector(".migration-quote")).not.toBeNull();
    expect(amountInput.value).toBe("100");
    expect(api.migrationQuote).toHaveBeenCalledTimes(1);
    expect(api.migrationQuote).toHaveBeenLastCalledWith(
      identity.address,
      bundleA.epoch,
      "1000000000",
      50,
      expect.any(AbortSignal),
    );
    await act(() => button("Check this move")!.click());
    expect(amountInput.value).toBe("100");
    expect(api.migrationQuote).toHaveBeenCalledTimes(2);
    expect(api.migrationQuote).toHaveBeenLastCalledWith(
      identity.address,
      bundleA.epoch,
      "1000000000",
      50,
      expect.any(AbortSignal),
    );
    const reviewBtn = button("Review migration");
    expect(reviewBtn).not.toBeUndefined();
    expect(reviewBtn!.disabled).toBe(false);
  });

  it("discards a stale in-flight quote response when the route changes before it resolves", async () => {
    vi.mocked(api.account).mockResolvedValue(funded());

    let resolveRouteA!: (q: MigrationQuote) => void;
    vi.mocked(api.migrationQuote)
      // First call (route A) hangs until manually resolved.
      .mockImplementationOnce(
        () => new Promise<MigrationQuote>((r) => { resolveRouteA = r; }),
      )
      // Second call (after route switch) is never reached in this test.
      .mockResolvedValue(makeQuote(bundleB));

    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );

    // Set shares and start a quote fetch for route A.
    const amountInput = host.querySelector<HTMLInputElement>("input")!;
    await act(() => setInputValue(amountInput, "100"));
    await act(() => button("Check this move")!.click());

    // Switch to route B while the quote for A is still in-flight.
    const select = host.querySelector<HTMLSelectElement>("select")!;
    await act(() => setSelectValue(select, bundleB.epoch));

    // The stale route-A quote now resolves.
    await act(() => resolveRouteA(makeQuote(bundleA)));

    // No quote panel should be shown — the response belonged to the old route.
    expect(host.querySelector(".migration-quote")).toBeNull();

    // "Review migration" must not appear for the newly selected route B.
    expect(button("Review migration")).toBeUndefined();
  });

  it("clears an existing quote immediately when the route selector changes", async () => {
    vi.mocked(api.account).mockResolvedValue(funded());
    vi.mocked(api.migrationQuote).mockResolvedValue(makeQuote());

    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );

    // Obtain a settled quote for route A.
    const amountInput = host.querySelector<HTMLInputElement>("input")!;
    await act(() => setInputValue(amountInput, "100"));
    await act(() => button("Check this move")!.click());

    expect(host.querySelector(".migration-quote")).not.toBeNull();

    // Switching the route must remove the quote panel immediately.
    const select = host.querySelector<HTMLSelectElement>("select")!;
    await act(() => setSelectValue(select, bundleB.epoch));

    expect(host.querySelector(".migration-quote")).toBeNull();
  });

  it("does not enable signing for a review that was prepared for a different route", async () => {
    vi.mocked(api.account).mockResolvedValue(funded());
    vi.mocked(api.migrationQuote).mockResolvedValue(makeQuote());
    vi.mocked(api.prepare).mockResolvedValue(makeReview());

    await act(() =>
      root.render(createElement(Migration, { identity, connect: async () => {} })),
    );

    // Complete the full quote → review flow for route A.
    const amountInput = host.querySelector<HTMLInputElement>("input")!;
    await act(() => setInputValue(amountInput, "100"));
    await act(() => button("Check this move")!.click());
    await act(() => button("Review migration")!.click());

    // The review panel must be visible for route A.
    expect(host.querySelector(".migration-review")).not.toBeNull();

    // Switch to route B.
    const select = host.querySelector<HTMLSelectElement>("select")!;
    await act(() => setSelectValue(select, bundleB.epoch));

    // Route A's review panel must be gone.
    expect(host.querySelector(".migration-review")).toBeNull();

    // No sign button for route A's review must remain.
    expect(button("Sign migration")).toBeUndefined();
    expect(button("Waiting for your wallet")).toBeUndefined();
  });
});