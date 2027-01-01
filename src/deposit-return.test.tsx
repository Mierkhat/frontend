// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  formatAmount,
  type AccountState,
  type DeploymentBundle,
} from "@mierkhat/sdk";
import { api, bundles } from "./api.js";
import { t } from "./copy.js";
import {
  completedTrustline,
  depositReturnHref,
  readDepositReturn,
} from "./depositReturn.js";
import { ReceiptNext } from "./pages/Activity.js";
import { Workspace } from "./pages/Workspace.js";
vi.mock("./api.js", async importOriginal => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, api: { ...real.api, account: vi.fn() } };
});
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
});
const hash = "00000000-0000-0000-0000-000000000001";
function next(props: {
  success: boolean;
  failed?: boolean;
  recordKind?: string;
  withdrawalReceipt?: boolean;
}) {
  return renderToStaticMarkup(
    createElement(ReceiptNext, {
      hash,
      success: props.success,
      failed: props.failed ?? false,
      recordKind: props.recordKind,
      withdrawalReceipt: props.withdrawalReceipt ?? false,
    }),
  );
}
it("returns a completed trustline to the deposit review in one click", () => {
  expect(completedTrustline("trustlines", true)).toBe(true);
  const html = next({ success: true, recordKind: "trustlines" });
  expect(html).toContain(depositReturnHref(hash));
  expect(html).toContain(t("receipt.return_deposit"));
  expect(html).toContain(t("receipt.deposit_return_note"));
  expect(html).not.toContain(t("action.another"));
  expect(html).not.toContain(t("withdrawal.another"));
  expect(
    readDepositReturn("?fresh_account=" + encodeURIComponent(hash)),
  ).toBe(hash);
});
it("does not reuse the return link for pending or unrelated receipts", () => {
  expect(completedTrustline("trustlines", false)).toBe(false);
  expect(completedTrustline("deposit", true)).toBe(false);
  expect(next({ success: false, recordKind: "trustlines" })).not.toContain(
    t("receipt.return_deposit"),
  );
  const exit = next({
    success: true,
    recordKind: "exit",
    withdrawalReceipt: true,
  });
  expect(exit).not.toContain(t("receipt.return_deposit"));
  expect(exit).toContain(t("withdrawal.another"));
  expect(readDepositReturn("")).toBeUndefined();
});
it("reads fresh account data and discards stale review state on return", async () => {
  const bundle: DeploymentBundle = bundles[0]!;
  const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const account = (trusted: boolean) =>
    ({
      owner,
      funded: true,
      sharesRaw: "10000000",
      nativeBalanceRaw: "1000000000",
      tokens: bundle.tokens.map(token => ({
        address: token.address,
        decimals: token.decimals,
        balanceRaw: "10000000",
        trusted,
      })),
    }) as unknown as AccountState;
  const stale = account(false);
  const fresh = account(true);
  vi.mocked(api.account).mockResolvedValue(fresh);
  sessionStorage.setItem(
    "mierkhat.watchReview",
    JSON.stringify({
      owner,
      epoch: bundle.epoch,
      kind: "exit",
      shares_raw: "12345678",
      minimum_raw: "7654321",
      movement_bps: 50,
    }),
  );
  const changed = vi.fn();
  await act(async () => {
    root.render(
      createElement(Workspace, {
        bundle,
        identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
        connect: async () => {},
        disconnect: () => {},
        mode: "deposit",
        onModeChange: () => {},
        selection: createElement("p", null, "deposit form"),
        positionSelected: true,
        initialAccount: stale,
        onAccountChange: changed,
        freshAccountToken: hash,
      }),
    );
  });
  expect(api.account).toHaveBeenCalledWith(
    owner,
    bundle.epoch,
    expect.any(AbortSignal),
  );
  expect(changed).toHaveBeenCalledWith(fresh, bundle);
  expect(changed).not.toHaveBeenCalledWith(stale, bundle);
  expect(sessionStorage.getItem("mierkhat.watchReview")).toBeNull();
  expect(host.textContent).not.toContain(t("setup.trust_review"));
  expect(host.textContent).not.toContain(t("deposit.review"));
  expect(host.textContent).not.toContain("0.7654321");
});
