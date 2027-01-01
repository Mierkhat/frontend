// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountState, ExitQuote, WithdrawalReadiness } from "@mierkhat/sdk";
import { api, bundles } from "./api.js";
import { t } from "./copy.js";
import { Workspace } from "./pages/Workspace.js";

vi.mock("./api.js", async importOriginal => {
  const real = await importOriginal<typeof import("./api.js")>();
  return {
    ...real,
    api: {
      ...real.api,
      account: vi.fn(),
      readiness: vi.fn(),
      quote: vi.fn(),
      prepare: vi.fn(),
    },
  };
});

const bundle = bundles[0]!;
const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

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
  vi.useRealTimers();
});

function account(
  balanceRaw: string,
  sharesRaw = "10000000",
  accountOwner = owner,
  selectedBundle = bundle,
) {
  return {
    owner: accountOwner,
    funded: true,
    sharesRaw,
    nativeBalanceRaw: "1000000000",
    tokens: selectedBundle.tokens.map(token => ({
      address: token.address,
      decimals: token.decimals,
      balanceRaw,
      trusted: true,
    })),
  } as unknown as AccountState;
}

function Harness({ initialMode = "exit" }: { initialMode?: "exit" | "deposit" }) {
  const [mode, setMode] = useState<"exit" | "deposit">(initialMode);
  return createElement(Workspace, {
    bundle,
    identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
    connect: async () => {},
    disconnect: () => {},
    mode,
    onModeChange: setMode,
    selection: createElement("p", null, "selection"),
    positionSelected: true,
  });
}

async function renderHarness(initialMode: "exit" | "deposit" = "exit") {
  vi.mocked(api.account).mockResolvedValue(account("10000000"));
  await act(async () => {
    root.render(createElement(Harness, { initialMode }));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!
    .set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function buttonNamed(name: string) {
  return [...host.querySelectorAll("button")].find(
    button => button.textContent?.trim() === name,
  )!;
}

it("moves focus with arrow keys and keeps the panel ID associated with the focused tab", async () => {
  await renderHarness("exit");
  const exitTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-selected="true"]',
  )!;
  expect(exitTab.textContent).toBe(t("workspace.exit"));
  exitTab.focus();
  const panel = document.getElementById(exitTab.getAttribute("aria-controls")!)!;
  expect(panel).not.toBeNull();
  expect(panel.getAttribute("role")).toBe("tabpanel");
  expect(panel.getAttribute("aria-labelledby")).toBe(exitTab.id);

  await act(async () => {
    exitTab.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const depositTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-selected="true"]',
  )!;
  expect(depositTab.textContent).toBe(t("workspace.deposit"));
  expect(document.activeElement).toBe(depositTab);
  expect(document.getElementById(depositTab.getAttribute("aria-controls")!)).toBe(
    panel,
  );
  expect(panel.getAttribute("aria-labelledby")).toBe(depositTab.id);

  await act(async () => {
    depositTab.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const exitAgain = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-selected="true"]',
  )!;
  expect(exitAgain).toBe(exitTab);
  expect(document.activeElement).toBe(exitTab);
  expect(document.getElementById(exitAgain.getAttribute("aria-controls")!)).toBe(
    panel,
  );
  expect(panel.getAttribute("aria-labelledby")).toBe(exitTab.id);
});

it("keeps the focused tab, panel ID and typed bound stable during read-only refreshes", async () => {
  await renderHarness("exit");
  const next = [...host.querySelectorAll("button")].find(button =>
    button.textContent?.includes(t("withdrawal.next")),
  )!;
  await act(async () => {
    next.click();
  });

  const exitTab = host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-selected="true"]',
  )!;
  exitTab.focus();
  const panel = document.getElementById(exitTab.getAttribute("aria-controls")!)!;
  const sharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(sharesInput, "2.5");
    sharesInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(sharesInput.value).toBe("2.5");

  vi.mocked(api.account).mockResolvedValue(account("20000000"));
  const refresh = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${t("workspace.refresh")}"]`,
  )!;
  await act(async () => {
    refresh.click();
  });
  expect(host.querySelector('[role="tab"][aria-selected="true"]')).toBe(exitTab);
  expect(document.activeElement).toBe(exitTab);
  expect(document.getElementById(exitTab.getAttribute("aria-controls")!)).toBe(
    panel,
  );
  expect(
    host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value,
  ).toBe("2.5");

  vi.mocked(api.readiness).mockResolvedValue({
    status: "full",
    observedLedger: 123,
    holdingsRaw: "10000000",
    testedSharesRaw: "10000000",
    estimatedReceiveRaw: "10000000",
    feeMaximumStroops: "100000",
    minimumReceiveRaw: "9000000",
  } as unknown as WithdrawalReadiness);
  const readinessButton = host.querySelector<HTMLButtonElement>(
    ".withdrawal-readiness button",
  )!;
  await act(async () => {
    readinessButton.click();
  });
  expect(host.querySelector('[role="tab"][aria-selected="true"]')).toBe(exitTab);
  expect(document.activeElement).toBe(exitTab);
  expect(document.getElementById(exitTab.getAttribute("aria-controls")!)).toBe(
    panel,
  );
  expect(
    host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value,
  ).toBe("2.5");
  expect(host.textContent).not.toContain(t("review.heading"));
});

it("uses the selected owner's latest vault balance for Max, not a delayed prior selection", async () => {
  const nextBundle = bundles[1]!;
  const nextOwner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWXY";
  let resolveOld!: (value: AccountState) => void;
  vi.mocked(api.account)
    .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValueOnce(account("10000000", "10000000", nextOwner, nextBundle))
    .mockResolvedValueOnce(account("10000000", "25000000", nextOwner, nextBundle));

  const props = {
    connect: async () => {},
    disconnect: () => {},
    mode: "exit" as const,
    onModeChange: () => {},
    positionSelected: true,
  };
  await act(async () => {
    root.render(createElement(Workspace, {
      ...props,
      bundle,
      identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
    }));
  });
  await act(async () => {
    root.render(createElement(Workspace, {
      ...props,
      bundle: nextBundle,
      identity: {
        address: nextOwner,
        networkPassphrase: nextBundle.networkPassphrase,
      },
    }));
  });
  await act(async () => {
    resolveOld(account("10000000", "99000000", owner, bundle));
  });

  await act(async () => buttonNamed(t("withdrawal.next")).click());
  await act(async () => buttonNamed(t("action.max")).click());

  expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value)
    .toBe("2.5");
  expect(api.account).toHaveBeenNthCalledWith(3, nextOwner, nextBundle.epoch, expect.any(AbortSignal));
});

it("keeps a typed minimum and clears the old quote when Max refreshes shares", async () => {
  await renderHarness();
  vi.mocked(api.quote).mockImplementation(async (_owner, sharesRaw) => ({
    sharesRaw,
    withdrawnRaw: bundle.profile.assets.map(() => sharesRaw),
    swappedRaw: bundle.profile.assets.map(() => "0"),
    receiveRaw: "9000000",
    ledger: 123,
    timestamp: String(Math.floor(Date.now() / 1000)),
  }) as unknown as ExitQuote);

  await act(async () => buttonNamed(t("withdrawal.next")).click());
  const sharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await act(async () => setInputValue(sharesInput, "1"));
  await act(async () => buttonNamed(t("exit.quote")).click());
  const minimumInput = [...host.querySelectorAll<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )][1]!;
  await act(async () => setInputValue(minimumInput, "0.4"));

  vi.mocked(api.account).mockResolvedValue(account("10000000", "25000000"));
  await act(async () => buttonNamed(t("action.max")).click());
  expect(host.querySelector(".live-quote")).toBeNull();
  expect(
    host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value,
  ).toBe("2.5");

  await act(async () => buttonNamed(t("exit.quote")).click());
  expect(
    [...host.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')][1]!
      .value,
  ).toBe("0.4");
});

it("replaces a stale quote age after refresh without changing the typed minimum", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
  await renderHarness();
  vi.mocked(api.quote).mockImplementation(async (_owner, sharesRaw) => ({
    sharesRaw,
    withdrawnRaw: bundle.profile.assets.map(() => sharesRaw),
    swappedRaw: bundle.profile.assets.map(() => "0"),
    receiveRaw: "9000000",
    ledger: 123,
    timestamp: String(Math.floor(Date.now() / 1000)),
  }) as unknown as ExitQuote);

  await act(async () => buttonNamed(t("withdrawal.next")).click());
  const sharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await act(async () => setInputValue(sharesInput, "1"));
  await act(async () => buttonNamed(t("exit.quote")).click());
  const minimumInput = [...host.querySelectorAll<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )][1]!;
  await act(async () => setInputValue(minimumInput, "0.4"));

  expect(host.querySelector(".quote-freshness")?.textContent).toBe(
    t("exit.quote_age", { age: "0s", ledger: 123 }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(21_000);
  });
  expect(host.querySelector(".quote-freshness")?.textContent).toBe(
    t("exit.quote_stale", { age: "21s", ledger: 123 }),
  );

  await act(async () => buttonNamed(t("exit.quote")).click());
  expect(host.querySelector(".quote-freshness")?.textContent).toBe(
    t("exit.quote_age", { age: "0s", ledger: 123 }),
  );
  expect(sharesInput.value).toBe("1");
  expect(
    [...host.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')][1]!
      .value,
  ).toBe("0.4");
});

it("explains a lower refreshed estimate without changing shares or minimum", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T00:00:00.000Z"));
  await renderHarness();
  const timestamp = String(Math.floor(Date.now() / 1000));
  vi.mocked(api.quote)
    .mockResolvedValueOnce({
      sharesRaw: "10000000",
      withdrawnRaw: bundle.profile.assets.map(() => "10000000"),
      swappedRaw: bundle.profile.assets.map(() => "0"),
      receiveRaw: "9000000",
      ledger: 123,
      timestamp: String(Number(timestamp) - 21),
    } as unknown as ExitQuote)
    .mockResolvedValueOnce({
      sharesRaw: "10000000",
      withdrawnRaw: bundle.profile.assets.map(() => "10000000"),
      swappedRaw: bundle.profile.assets.map(() => "0"),
      receiveRaw: "7000000",
      ledger: 124,
      timestamp,
    } as unknown as ExitQuote);

  await act(async () => buttonNamed(t("withdrawal.next")).click());
  const sharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await act(async () => setInputValue(sharesInput, "1"));
  await act(async () => buttonNamed(t("exit.quote")).click());
  const minimumInput = [...host.querySelectorAll<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )][1]!;
  await act(async () => setInputValue(minimumInput, "0.8"));

  await act(async () => buttonNamed(t("withdrawal.next")).click());

  expect(sharesInput.value).toBe("1");
  expect(minimumInput.value).toBe("0.8");
  expect(host.querySelector(".minimum-unreachable")?.textContent).toBe(
    t("exit.minimum_unreachable"),
  );
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector(".review-panel")).toBeNull();
  expect(api.prepare).not.toHaveBeenCalled();
});
