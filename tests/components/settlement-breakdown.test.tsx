// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DeploymentBundle, ExitQuote } from "@mierkhat/sdk";
import { SettlementBreakdown } from "../../src/components/SettlementBreakdown.js";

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

const settlementAddress = "CDARIATHAO4DTSGHZDQQQRH7HUO6O2DOOVOCVYIIL4DXVFG3GXN6VTDR";
const otherAddress = "CCECTMZ4PJIIHUVCUTGFVOBNJ5WA5JQSCTHJIQCXILMU2WKYWGFNJ45G";

const bundle = {
  profile: {
    settlement: settlementAddress,
    assets: [{ asset: settlementAddress }, { asset: otherAddress }],
  },
  tokens: [
    { address: settlementAddress, symbol: "USDC", decimals: 6 },
    { address: otherAddress, symbol: "MKA", decimals: 7 },
  ],
} as unknown as DeploymentBundle;

it("explains direct and converted contributions without subtracting stroop fees from token amounts", async () => {
  const quote: ExitQuote = {
    sharesRaw: "100000000",
    withdrawnRaw: ["40000000", "250000000"],
    swappedRaw: ["0", "60000000"],
    receiveRaw: "100000000",
    ledger: 123,
    timestamp: "0",
  };

  await act(() =>
    root.render(
      createElement(SettlementBreakdown, {
        quote,
        bundle,
        feeCeilingStroops: "50000000",
      }),
    ),
  );

  expect(host.querySelector('[data-testid="breakdown-direct"]')?.textContent).toBe("40 USDC");
  expect(host.querySelector('[data-testid="breakdown-converted"]')?.textContent).toBe("60 USDC");
  expect(host.querySelector('[data-testid="breakdown-total"]')?.textContent).toBe("100 USDC");
  expect(host.querySelector('[data-testid="breakdown-fee"]')?.textContent).toBe("5 XLM");

  // Ensure the stroop fee is not subtracted from the 100 USDC estimate.
  expect(host.querySelector('[data-testid="breakdown-total"]')?.textContent).not.toBe("95 USDC");
  expect(host.querySelector('[data-testid="breakdown-total"]')?.textContent).not.toBe("50 USDC");

  // Ensure per-asset lines use their own precisions and explain contributions.
  expect(host.textContent).toContain("40 USDC contributes directly as 40 USDC");
  expect(host.textContent).toContain("25 MKA converts to an estimated 60 USDC");

  // Read-only: must not expose inputs or buttons that could alter typed bounds or reuse a review.
  expect(host.querySelector("input, button")).toBeNull();
});
