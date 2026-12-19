// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  parseAmount,
  reviewLedger,
  signSetup,
  verifySetup,
  verifySetupSigned,
  type AccountState,
  type SetupReview,
} from "@mierkhat/sdk";
import { api, bundles } from "../../src/api.js";
import { t } from "../../src/copy.js";
import { Workspace } from "../../src/pages/Workspace.js";
import { wallet } from "../../src/wallet.js";

vi.mock("../../src/api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/api.js")>();
  return {
    ...real,
    api: {
      ...real.api,
      account: vi.fn(),
      setupPrepare: vi.fn(),
      setupSubmit: vi.fn(),
    },
  };
});

vi.mock("../../src/wallet.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/wallet.js")>();
  return {
    ...real,
    wallet: {
      ...real.wallet,
      identity: vi.fn(),
      sign: vi.fn(),
    },
  };
});

vi.mock("@mierkhat/sdk", async (importOriginal) => {
  const real = await importOriginal<typeof import("@mierkhat/sdk")>();
  return {
    ...real,
    reviewLedger: vi.fn(),
    verifySetup: vi.fn(),
    signSetup: vi.fn(),
    verifySetupSigned: vi.fn(),
  };
});

const bundle = bundles[0]!;
const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const MAINNET = "Public Global Stellar Network ; September 2015";
const assets = bundle.profile.assets.map((entry) =>
  bundle.tokens.find((token) => token.address === entry.asset)!,
);

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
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
  vi.restoreAllMocks();
});

function makeAccount(): AccountState {
  return {
    owner,
    funded: true,
    ledger: 1000,
    sharesRaw: "100000000",
    nativeBalanceRaw: "1000000000",
    tokens: bundle.tokens.map((token) => ({
      address: token.address,
      decimals: token.decimals,
      balanceRaw: "1000000000",
      trusted: true,
    })),
  } as unknown as AccountState;
}

function makeDepositReview(values: string[], digest: string): SetupReview {
  const amountsRaw = values.map((value, index) =>
    parseAmount(value, assets[index]!.decimals),
  );
  return {
    envelopeDigest: digest,
    preparedTime: String(Math.floor(Date.now() / 1000)),
    expectedSharesRaw: "250000000",
    expectedDepositedRaw: amountsRaw,
    feeMaximumStroops: "100000",
    draft: {
      kind: "deposit",
      owner,
      amountsRaw,
      minimumsRaw: amountsRaw.map((raw) =>
        ((BigInt(raw) * 9950n) / 10000n).toString(),
      ),
      trustAssets: [],
    },
  } as unknown as SetupReview;
}

function depositInput(symbol: string): HTMLInputElement {
  const label = Array.from(host.querySelectorAll("label")).find(
    (node) => node.textContent === t("deposit.amount", { token: symbol }),
  );
  return document.getElementById(label!.htmlFor) as HTMLInputElement;
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === text,
  );
}

async function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function renderWorkspace(networkPassphrase: string) {
  await act(async () => {
    root.render(
      createElement(Workspace, {
        bundle,
        identity: { address: owner, networkPassphrase },
        connect: async () => {},
        disconnect: () => {},
        mode: "deposit",
        onModeChange: () => {},
        positionSelected: true,
      }),
    );
  });
}

it("discards an in-flight deposit preparation when the wallet network changes without altering typed bounds", async () => {
  const typed = ["10", "20"];
  let resolvePrepare!: (review: SetupReview) => void;
  vi.mocked(api.account).mockResolvedValue(makeAccount());
  vi.mocked(api.setupPrepare).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePrepare = resolve;
      }),
  );
  vi.mocked(reviewLedger).mockResolvedValue({
    sequence: 1000,
    timestamp: String(Math.floor(Date.now() / 1000)),
  } as never);

  await renderWorkspace(bundle.networkPassphrase);
  for (let i = 0; i < assets.length; i++) {
    await setInputValue(depositInput(assets[i]!.symbol), typed[i]!);
  }

  const reviewButton = buttonByText(t("deposit.review"))!;
  expect(reviewButton.disabled).toBe(false);
  await act(async () => {
    reviewButton.click();
  });
  expect(api.setupPrepare).toHaveBeenCalledTimes(1);

  // Switch the wallet to a different network while the deposit review is pending.
  await renderWorkspace(MAINNET);
  await act(async () => {
    resolvePrepare(makeDepositReview(typed, "stale-deposit-digest"));
  });

  expect(verifySetup).not.toHaveBeenCalled();
  expect(reviewLedger).not.toHaveBeenCalled();
  expect(signSetup).not.toHaveBeenCalled();
  expect(wallet.sign).not.toHaveBeenCalled();
  expect(buttonByText(t("common.approve"))).toBeUndefined();
  expect(host.querySelector(".review-panel")).toBeNull();
  for (let i = 0; i < assets.length; i++) {
    const input = depositInput(assets[i]!.symbol);
    expect(input.value).toBe(typed[i]);
    expect(input.disabled).toBe(true);
  }

  // Returning to the original network must not reuse the discarded review.
  await renderWorkspace(bundle.networkPassphrase);
  expect(api.account).toHaveBeenCalledTimes(2);
  expect(buttonByText(t("common.approve"))).toBeUndefined();
  expect(host.querySelector(".review-panel")).toBeNull();
  for (let i = 0; i < assets.length; i++) {
    const input = depositInput(assets[i]!.symbol);
    expect(input.value).toBe(typed[i]);
    expect(input.disabled).toBe(false);
  }
  expect(buttonByText(t("deposit.review"))!.disabled).toBe(false);
});

it("discards a prepared unsigned deposit review on network switch and requires explicit re-preparation", async () => {
  const typed = ["12.5", "7.25"];
  vi.mocked(api.account).mockResolvedValue(makeAccount());
  vi.mocked(api.setupPrepare)
    .mockResolvedValueOnce(makeDepositReview(typed, "first-deposit-digest"))
    .mockResolvedValueOnce(makeDepositReview(typed, "second-deposit-digest"));
  vi.mocked(reviewLedger).mockResolvedValue({
    sequence: 1000,
    timestamp: String(Math.floor(Date.now() / 1000)),
  } as never);

  await renderWorkspace(bundle.networkPassphrase);
  for (let i = 0; i < assets.length; i++) {
    await setInputValue(depositInput(assets[i]!.symbol), typed[i]!);
  }
  await act(async () => {
    buttonByText(t("deposit.review"))!.click();
  });

  // Unsigned deposit review is active and ready for confirmation.
  expect(host.querySelector(".review-panel")).not.toBeNull();
  expect(buttonByText(t("common.approve"))).toBeDefined();
  const confirm = host.querySelector<HTMLInputElement>(
    '.review-panel input[type="checkbox"]',
  )!;
  await act(async () => {
    confirm.click();
  });
  expect(buttonByText(t("common.approve"))!.disabled).toBe(false);

  // Switch network: the prepared unsigned deposit must be discarded immediately.
  await renderWorkspace(MAINNET);
  expect(host.querySelector(".review-panel")).toBeNull();
  expect(buttonByText(t("common.approve"))).toBeUndefined();
  expect(signSetup).not.toHaveBeenCalled();
  expect(wallet.sign).not.toHaveBeenCalled();
  for (let i = 0; i < assets.length; i++) {
    const input = depositInput(assets[i]!.symbol);
    expect(input.value).toBe(typed[i]);
    expect(input.disabled).toBe(true);
  }

  // Returning to the original network keeps typed bounds and requires explicit review.
  await renderWorkspace(bundle.networkPassphrase);
  expect(host.querySelector(".review-panel")).toBeNull();
  expect(buttonByText(t("common.approve"))).toBeUndefined();
  expect(api.setupPrepare).toHaveBeenCalledTimes(1);
  for (let i = 0; i < assets.length; i++) {
    const input = depositInput(assets[i]!.symbol);
    expect(input.value).toBe(typed[i]);
    expect(input.disabled).toBe(false);
  }

  await act(async () => {
    buttonByText(t("deposit.review"))!.click();
  });
  expect(api.setupPrepare).toHaveBeenCalledTimes(2);
  expect(host.querySelector(".review-panel")).not.toBeNull();
  expect(
    host.querySelector<HTMLInputElement>('.review-panel input[type="checkbox"]')!
      .checked,
  ).toBe(false);
  expect(buttonByText(t("common.approve"))!.disabled).toBe(true);
});

it("discards an in-flight deposit signature result if the wallet network changes before completion", async () => {
  const typed = ["5", "8"];
  let resolveSign!: (signedXdr: string) => void;
  vi.mocked(api.account).mockResolvedValue(makeAccount());
  vi.mocked(api.setupPrepare).mockResolvedValueOnce(
    makeDepositReview(typed, "signing-deposit-digest"),
  );
  vi.mocked(reviewLedger).mockResolvedValue({
    sequence: 1000,
    timestamp: String(Math.floor(Date.now() / 1000)),
  } as never);
  vi.mocked(signSetup).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSign = resolve;
      }),
  );

  await renderWorkspace(bundle.networkPassphrase);
  for (let i = 0; i < assets.length; i++) {
    await setInputValue(depositInput(assets[i]!.symbol), typed[i]!);
  }
  await act(async () => {
    buttonByText(t("deposit.review"))!.click();
  });
  await act(async () => {
    host.querySelector<HTMLInputElement>(
      '.review-panel input[type="checkbox"]',
    )!.click();
  });
  await act(async () => {
    buttonByText(t("common.approve"))!.click();
  });
  expect(signSetup).toHaveBeenCalledTimes(1);

  await renderWorkspace(MAINNET);
  await act(async () => {
    resolveSign("signed-xdr-from-old-network");
  });

  expect(verifySetupSigned).not.toHaveBeenCalled();
  expect(api.setupSubmit).not.toHaveBeenCalled();
  expect(host.querySelector(".review-panel")).toBeNull();
  expect(buttonByText(t("common.approve"))).toBeUndefined();
  for (let i = 0; i < assets.length; i++) {
    expect(depositInput(assets[i]!.symbol).value).toBe(typed[i]);
  }
});
