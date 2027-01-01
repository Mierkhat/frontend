// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountState, ExitQuote } from "@mierkhat/sdk";
import { api, bundles } from "../../src/api.js";
import { t } from "../../src/copy.js";
import { Workspace } from "../../src/pages/Workspace.js";

vi.mock("../../src/api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/api.js")>();
  return {
    ...real,
    api: {
      ...real.api,
      account: vi.fn(),
      quote: vi.fn(),
    },
  };
});

const routeA = bundles[0]!;
const routeB = bundles[1]!;
const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

let host: HTMLDivElement;
let root: Root;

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

function makeAccount(bundle = routeA): AccountState {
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

function makeQuote(): ExitQuote {
  return {
    sharesRaw: "20000000",
    withdrawnRaw: routeA.profile.assets.map(() => "10000000"),
    swappedRaw: routeA.profile.assets.map(() => "10000000"),
    receiveRaw: "20000000",
    ledger: 1000,
    timestamp: String(Math.floor(Date.now() / 1000)),
  };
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

async function renderRoute(bundle = routeA, key = routeA.epoch) {
  await act(async () => {
    root.render(
      createElement(Workspace, {
        key,
        bundle,
        identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
        connect: async () => {},
        disconnect: () => {},
        mode: "exit",
        onModeChange: () => {},
        positionSelected: true,
      }),
    );
  });
}

async function advanceToExitEditor() {
  const next = buttonByText(t("withdrawal.next"))!;
  await act(async () => {
    next.click();
  });
}

it("ignores a delayed quote from the previous route without populating the new route or moving focus", async () => {
  let resolveOldQuote!: (quote: ExitQuote) => void;
  vi.mocked(api.account)
    .mockResolvedValueOnce(makeAccount(routeA))
    .mockResolvedValueOnce(makeAccount(routeB));
  vi.mocked(api.quote).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOldQuote = resolve;
      }),
  );

  // Start on route A, enter shares, and request a quote that stays pending.
  await renderRoute(routeA, routeA.epoch);
  await advanceToExitEditor();
  const oldSharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await setInputValue(oldSharesInput, "2");
  await act(async () => {
    buttonByText(t("exit.quote"))!.click();
  });
  expect(api.quote).toHaveBeenCalledTimes(1);

  // Switch route (PositionsWorkspace keys Workspace by bundle.epoch).
  expect(routeB.epoch).not.toBe(routeA.epoch);
  await renderRoute(routeB, routeB.epoch);
  await advanceToExitEditor();
  const newSharesInput = host.querySelector<HTMLInputElement>(
    'input[inputmode="decimal"]',
  )!;
  await setInputValue(newSharesInput, "3.5");
  newSharesInput.focus();
  expect(document.activeElement).toBe(newSharesInput);

  // Resolve the delayed quote from route A after switching to route B.
  await act(async () => {
    resolveOldQuote(makeQuote());
  });

  // The delayed quote must not populate route B, alter its typed bound, reuse a review, or move focus.
  expect(host.querySelector(".live-quote")).toBeNull();
  expect(host.querySelector(".review-panel")).toBeNull();
  expect(newSharesInput.value).toBe("3.5");
  expect(document.activeElement).toBe(newSharesInput);
});
