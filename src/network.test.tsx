// @vitest-environment happy-dom
import { StrictMode, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NetworkState } from "@mierkhat/sdk";
import { App } from "./App.js";
import { api } from "./api.js";
import { wallet } from "./wallet.js";
import { t } from "./copy.js";
vi.mock("./api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, api: { ...real.api, network: vi.fn() } };
});
vi.mock("./wallet.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./wallet.js")>();
  return { ...real, wallet: { ...real.wallet, identity: vi.fn() } };
});
vi.mock("./motion.js", () => ({ usePageMotion: () => {} }));
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers(); vi.resetAllMocks(); localStorage.clear();
  location.href = "http://localhost/";
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount()); host.remove(); vi.useRealTimers();
});
const TESTNET = "Test SDF Network ; September 2015";
const MAINNET = "Public Global Stellar Network ; September 2015";
const snapshot = (ledger: number) => ({ ledger, totalSharesRaw: "1", assets: [] }) as unknown as NetworkState;
it("bounds timer and manual refreshes while a network read is pending", async () => {
  let resolve!: (n: NetworkState) => void;
  vi.mocked(api.network).mockImplementation(() => new Promise((r) => { resolve = r; }));
  await act(() => root.render(createElement(App)));
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`button[aria-label="${t("workspace.refresh")}"]`)!.click();
    vi.advanceTimersByTime(45000);
  });
  expect(api.network).toHaveBeenCalledTimes(1);
  await act(async () => { resolve(snapshot(12345)); });
  expect(host.textContent).toContain("12345");
  await act(async () => { vi.advanceTimersByTime(15000); });
  expect(api.network).toHaveBeenCalledTimes(2);
});
it("rechecks after reconnecting and labels retained data stale after a failed check", async () => {
  vi.mocked(api.network)
    .mockResolvedValueOnce(snapshot(12345))
    .mockRejectedValueOnce(Error("network unavailable"))
    .mockResolvedValueOnce(snapshot(23456));
  await act(() => root.render(createElement(App)));
  await act(async () => {});
  expect(host.textContent).toContain("Fresh check complete");
  expect(host.textContent).toContain("12345");

  await act(async () => {
    vi.advanceTimersByTime(15000);
    await Promise.resolve();
  });
  expect(host.textContent).toContain("Latest check failed; showing last known data");
  expect(host.textContent).toContain("12345");

  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
  });
  expect(api.network).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain("Fresh check complete");
  expect(host.textContent).toContain("23456");
});
it("shows offline as a hint and force-checks the network on reconnect", async () => {
  let rejectInitial!: (error: Error) => void;
  vi.mocked(api.network)
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectInitial = reject; }))
    .mockResolvedValueOnce(snapshot(22222));
  await act(() => root.render(createElement(App)));
  expect(api.network).toHaveBeenCalledTimes(1);

  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(host.textContent).toContain(t("network.offline_hint"));
  expect(host.querySelector('[role="status"]')?.getAttribute("aria-live")).toBe("polite");

  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(api.network).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain(t("network.offline_hint"));
  expect(host.textContent).toContain("22222");

  await act(async () => {
    rejectInitial(new Error("obsolete offline request"));
  });
  expect(host.textContent).toContain("22222");
  expect(host.textContent).not.toContain("obsolete offline request");
});
it("ignores an obsolete success or failure after effect teardown and restart", async () => {
  let resolveOld!: (n: NetworkState) => void, rejectOld!: (e: Error) => void;
  vi.mocked(api.network)
    .mockImplementationOnce(() => new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
    .mockResolvedValueOnce(snapshot(54321));
  // StrictMode replays setup/cleanup while preserving the component refs.
  await act(() => root.render(createElement(StrictMode, {}, createElement(App))));
  expect(host.textContent).toContain("54321");
  await act(async () => { rejectOld(Error("obsolete provider failure")); });
  expect(host.textContent).toContain("54321");
  await act(() => root.unmount()); root = createRoot(host);
  vi.mocked(api.network)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce(snapshot(65432));
  await act(() => root.render(createElement(StrictMode, {}, createElement(App))));
  await act(async () => { resolveOld(snapshot(11111)); });
  expect(host.textContent).toContain("65432");
  expect(host.textContent).not.toContain("11111");
});
it("shows the wrong-network banner and does not persist the address when Freighter reports a wrong network on startup", async () => {
  localStorage.setItem("mierkhat.connected", "freighter");
  vi.mocked(wallet.identity).mockResolvedValue({ address: "GWRONG", networkPassphrase: MAINNET });
  await act(() => root.render(createElement(App)));
  // Let the identity() promise resolve.
  await act(async () => {});
  expect(host.textContent).toContain(t("network.wrong"));
  expect(host.querySelector(`button[class*="text-button"]`)?.textContent).toContain(t("network.recheck"));
  // The wrong address must not be stored as the connected identity.
  expect(host.textContent).not.toContain("GWRONG");
});
it("shows the wrong-network banner when the polling loop detects a network switch, then clears it after recheck", async () => {
  localStorage.setItem("mierkhat.connected", "freighter");
  let resolveRecheck!: (i: { address: string; networkPassphrase: string }) => void;
  vi.mocked(wallet.identity)
    // Startup: correct network — sets identity and starts the polling effect.
    .mockResolvedValueOnce({ address: "GCORRECT", networkPassphrase: TESTNET })
    // First poll tick at 2000 ms: network has switched to wrong network.
    .mockResolvedValueOnce({ address: "GCORRECT", networkPassphrase: MAINNET })
    // Recheck call after banner button click: back to correct network.
    .mockImplementationOnce(() => new Promise((r) => { resolveRecheck = r; }));
  await act(() => root.render(createElement(App)));
  // Flush all startup microtasks.
  await act(async () => {});
  await act(async () => {});
  expect(host.textContent).not.toContain(t("network.wrong"));
  // Advance 2 s to fire the first poll tick.
  await act(async () => { vi.advanceTimersByTime(2000); });
  await act(async () => {});
  expect(host.textContent).toContain(t("network.wrong"));
  // Click recheck; resolve with correct network.
  await act(async () => {
    host.querySelector<HTMLButtonElement>(`button[class*="text-button"]`)!.click();
  });
  await act(async () => { resolveRecheck({ address: "GCORRECT", networkPassphrase: TESTNET }); });
  expect(host.textContent).not.toContain(t("network.wrong"));
});