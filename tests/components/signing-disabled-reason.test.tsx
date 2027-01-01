// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Review, SetupReview } from "@mierkhat/sdk";
import { bundles } from "../../src/api.js";
import { ReviewPanel, SetupPanel } from "../../src/components/Review.js";
import { WithdrawalConfirmation } from "../../src/components/WithdrawalConfirmation.js";
import { t } from "../../src/copy.js";

const bundle = bundles[0]!;
const settlement = bundle.tokens.find(
  (token) => token.address === bundle.profile.settlement,
)!;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

function makeReview(preparedTime: string): Review {
  return {
    envelopeDigest: "review-digest-1",
    intentHash: "a".repeat(64),
    preparedTime,
    preparedLedger: 1234,
    expectedReceiveRaw: "10000000",
    feeMaximumStroops: "100000",
    profileHash: bundle.profileHash,
    draft: {
      epoch: bundle.epoch,
      environment: "testnet",
      intent: {
        shares: "10000000",
        min_receive: "9500000",
        min_withdraw: bundle.profile.assets.map(() => "0"),
        min_swap: bundle.profile.assets.map(() => "0"),
        recipient: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        valid_before_time: String(Math.floor(Date.now() / 1000) + 180),
        valid_before_ledger: 1270,
      },
    },
  } as unknown as Review;
}

function makeSetupReview(preparedTime: string): SetupReview {
  return {
    envelopeDigest: "setup-digest-1",
    preparedTime,
    expectedSharesRaw: "10000000",
    expectedDepositedRaw: bundle.profile.assets.map(() => "10000000"),
    feeMaximumStroops: "100000",
    draft: {
      kind: "deposit",
      owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      amountsRaw: bundle.profile.assets.map(() => "10000000"),
      minimumsRaw: bundle.profile.assets.map(() => "9950000"),
      trustAssets: [],
    },
  } as unknown as SetupReview;
}

it.each([
  [false, false, 0, "review.confirm_to_sign"],
  [false, true, 60, "review.stale"],
  [true, true, 60, "withdrawal.wallet_waiting"],
] as const)("explains the final withdrawal signing state: %s, %s, %s", async (signing, confirmed, age, key) => {
  const onSign = vi.fn();
  const review = makeReview(String(Math.floor(Date.now() / 1000) - age));
  await act(() => root.render(createElement(WithdrawalConfirmation, {
    review,
    bundle,
    confirmed,
    signing,
    onConfirm: vi.fn(),
    onSign,
    onPrevious: vi.fn(),
    onRefresh: vi.fn(),
  })));
  const sign = host.querySelector<HTMLButtonElement>(".action-buttons button")!;
  expect(sign.disabled).toBe(true);
  const reason = document.getElementById(sign.getAttribute("aria-describedby")!)!;
  expect(reason.textContent).toBe(t(key));
  expect(reason.getAttribute("role")).toBe("status");
  expect(review.draft.intent.min_receive).toBe("9500000");
  expect(onSign).not.toHaveBeenCalled();
});

it("links the disabled sign button to a readable confirmation explanation in ReviewPanel", async () => {
  await act(() =>
    root.render(
      createElement(ReviewPanel, {
        review: makeReview(String(Math.floor(Date.now() / 1000))),
        bundle,
        onEdit: vi.fn(),
        onSign: vi.fn(),
        signing: false,
        confirmed: false,
        onConfirm: vi.fn(),
      }),
    ),
  );

  const signButton = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === t("action.sign"),
  )!;
  expect(signButton.disabled).toBe(true);
  const describedBy = signButton.getAttribute("aria-describedby")!;
  expect(describedBy).toBeTruthy();
  const reason = document.getElementById(describedBy)!;
  expect(reason.getAttribute("role")).toBe("status");
  expect(reason.textContent).toContain("Confirm that you reviewed");
  expect(host.textContent).toContain(settlement.symbol);
});

it("links the disabled sign button to the stale-review status notice without requiring interaction", async () => {
  await act(() =>
    root.render(
      createElement(ReviewPanel, {
        review: makeReview(String(Math.floor(Date.now() / 1000) - 60)),
        bundle,
        onEdit: vi.fn(),
        onSign: vi.fn(),
        signing: false,
        confirmed: true,
        onConfirm: vi.fn(),
      }),
    ),
  );

  const signButton = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === t("action.sign"),
  )!;
  expect(signButton.disabled).toBe(true);
  const reason = document.getElementById(
    signButton.getAttribute("aria-describedby")!,
  )!;
  expect(reason.getAttribute("role")).toBe("status");
  expect(reason.textContent).toBe(t("review.stale"));
});

it("links the disabled approve button to wallet-signing status in SetupPanel and clears it when ready", async () => {
  const review = makeSetupReview(String(Math.floor(Date.now() / 1000)));
  await act(() =>
    root.render(
      createElement(SetupPanel, {
        review,
        bundle,
        onEdit: vi.fn(),
        onSign: vi.fn(),
        signing: true,
        confirmed: true,
        onConfirm: vi.fn(),
      }),
    ),
  );

  const approveButton = host.querySelector<HTMLButtonElement>(
    ".action-buttons button.button",
  )!;
  expect(approveButton.disabled).toBe(true);
  const reason = document.getElementById(
    approveButton.getAttribute("aria-describedby")!,
  )!;
  expect(reason.getAttribute("role")).toBe("status");
  expect(reason.textContent).toContain("Waiting for wallet approval");

  await act(() =>
    root.render(
      createElement(SetupPanel, {
        review,
        bundle,
        onEdit: vi.fn(),
        onSign: vi.fn(),
        signing: false,
        confirmed: true,
        onConfirm: vi.fn(),
      }),
    ),
  );

  expect(approveButton.disabled).toBe(false);
  expect(approveButton.hasAttribute("aria-describedby")).toBe(false);
});
