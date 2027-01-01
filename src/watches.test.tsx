// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MierkhatError } from "@mierkhat/sdk";
import {
  WATCH_STORAGE_KEY,
  WatchButton,
  readWatchAccess,
  type WatchState,
} from "./components/Watches.js";
import { Alerts } from "./pages/WithdrawalTools.js";
import { bundles, request } from "./api.js";
import { t } from "./copy.js";
vi.mock("./api.js", async importOriginal => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, request: vi.fn() };
});
let host: HTMLDivElement, root: Root;
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  localStorage.clear(); vi.resetAllMocks();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const props = { owner: "owner", bundle: bundles[0]!, shares: "100", minimum: "10", kind: "exit" as const };
const watchState = (overrides: Partial<WatchState["watch"]> = {}) => ({
  watch: {
    id: id(1), owner: props.owner, epoch: props.bundle.epoch, kind: props.kind,
    shares_raw: props.shares, minimum_raw: props.minimum, movement_bps: 50,
    expires_at: new Date().toISOString(), observation: null, ...overrides,
  },
  notifications: [],
});
it("serializes concurrent admissions and avoids identical watches", async () => {
  const href = location.href;
  let resolve!: (v: unknown) => void;
  vi.mocked(request).mockImplementationOnce(() => new Promise(r => { resolve = r; }))
    .mockResolvedValueOnce(watchState());
  await act(() => root.render(createElement("div", {}, createElement(WatchButton, props), createElement(WatchButton, props))));
  const buttons = host.querySelectorAll("button");
  await act(async () => { buttons[0]!.click(); buttons[0]!.click(); buttons[1]!.click(); });
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ id: id(1) }); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(readWatchAccess().map(a => a.id)).toEqual([id(1)]);
  expect(vi.mocked(request).mock.calls.map(([path]) => path)).toEqual([
    "/watches",
    `/watches/${id(1)}`,
  ]);
  expect(host.textContent).toContain(t("watch.duplicate"));
  expect(host.querySelector('a[href="/alerts"]')).not.toBeNull();
  expect(host.innerHTML).not.toContain(readWatchAccess()[0]!.key);
  expect(location.href).toBe(href);
});
it("creates a watch when the threshold differs", async () => {
  const key = "a".repeat(64);
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify([{ id: id(1), key }]));
  vi.mocked(request).mockResolvedValueOnce(watchState())
    .mockResolvedValueOnce({ id: id(2) });
  await act(() => root.render(createElement(WatchButton, { ...props, minimum: "20" })));
  await act(async () => host.querySelector("button")!.click());
  expect(vi.mocked(request).mock.calls.map(([path]) => path)).toEqual([
    `/watches/${id(1)}`,
    "/watches",
  ]);
  expect(vi.mocked(request).mock.calls[1]![1]).toMatchObject({ minimumRaw: "20" });
  expect(readWatchAccess().map(a => a.id)).toEqual([id(1), id(2)]);
  expect(host.textContent).not.toContain(t("watch.duplicate"));
  expect(host.innerHTML).not.toContain(key);
});
it("keeps a delayed capability without marking changed conditions as saved", async () => {
  let resolve!: (v: unknown) => void;
  vi.mocked(request).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await act(() => root.render(createElement(WatchButton, props)));
  await act(async () => host.querySelector("button")!.click());
  await act(() => root.render(createElement(WatchButton, { ...props, minimum: "20" })));
  await act(async () => { resolve({ id: id(1) }); });
  expect(readWatchAccess()).toHaveLength(1);
  expect(host.textContent).not.toContain(t("watch.created"));
  expect(host.querySelector("button")!.disabled).toBe(false);
});
it("explains the 20 alert limit before creating a remote alert", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify(Array.from({length:20}, (_,i) => ({id:id(i),key:"a".repeat(64)}))));
  vi.mocked(request).mockResolvedValue(watchState({ minimum_raw: "11" }));
  await act(() => root.render(createElement(WatchButton, props)));
  await act(async () => host.querySelector("button")!.click());
  expect(vi.mocked(request).mock.calls).toHaveLength(20);
  expect(vi.mocked(request).mock.calls.every(([path]) => path !== "/watches")).toBe(true);
  expect(host.textContent).toContain(t("watch.limit"));
});
it("reports blocked storage without exposing an access key in the UI or console", async () => {
  const key = "a".repeat(64);
  const href = location.href;
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{ id: id(1), key }]));
  vi.stubGlobal("localStorage", { getItem() {
    throw new DOMException(`Storage blocked for ${key}`);
  } });
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
  await act(() => root.render(createElement(Alerts)));
  expect(host.textContent).toContain(t("watch.storage"));
  expect(host.innerHTML).not.toContain(key);
  expect(location.href).toBe(href);
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
  expect(consoleLog).not.toHaveBeenCalled();
});
it("refreshes alerts after another tab adds or removes a watch without re-admitting it", async () => {
  const keys = ["a", "b"].map(char => char.repeat(64));
  const access = (n: number) => ({ id: id(n), key: keys[n - 1]! });
  const state = (index: number) => watchState({ id: id(index) });
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify([access(1)]));
  vi.mocked(request)
    .mockResolvedValueOnce(state(1))
    .mockResolvedValueOnce(state(1))
    .mockResolvedValueOnce(state(2))
    .mockResolvedValueOnce(state(2));
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelectorAll(".watch-card")).toHaveLength(1);

  const added = [access(1), access(2)];
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(added));
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", {
      key: WATCH_STORAGE_KEY,
      newValue: JSON.stringify(added),
    }));
  });
  expect(host.querySelectorAll(".watch-card")).toHaveLength(2);
  expect(readWatchAccess()).toEqual(added);

  const remaining = [access(2)];
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(remaining));
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", {
      key: WATCH_STORAGE_KEY,
      newValue: JSON.stringify(remaining),
    }));
  });
  expect(host.querySelectorAll(".watch-card")).toHaveLength(1);
  expect(readWatchAccess()).toEqual(remaining);
  expect(vi.mocked(request).mock.calls.map(([path]) => path)).toEqual([
    `/watches/${id(1)}`,
    `/watches/${id(1)}`,
    `/watches/${id(2)}`,
    `/watches/${id(2)}`,
  ]);
  expect(vi.mocked(request).mock.calls.every(([path]) => path !== "/watches")).toBe(true);
  expect(host.innerHTML).not.toContain(keys[0]!);
  expect(host.innerHTML).not.toContain(keys[1]!);
});
it("applies a cross-tab removal that arrives during a row retry", async () => {
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify([{ id: id(1), key: "a".repeat(64) }]));
  let finish!: (state: WatchState) => void;
  vi.mocked(request).mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(() => root.render(createElement(Alerts)));
  const retry = Array.from(host.querySelectorAll("button")).find(button => button.textContent === t("watch.retry"));
  await act(() => retry!.click());
  localStorage.removeItem(WATCH_STORAGE_KEY);
  await act(() => { window.dispatchEvent(new StorageEvent("storage", { key: WATCH_STORAGE_KEY })); });
  await act(async () => { finish(watchState()); });
  expect(host.querySelectorAll(".watch-card")).toHaveLength(0);
  expect(request).toHaveBeenCalledTimes(2);
});
it("shows initial alert loading and recovers a failed remove action", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{id:id(1),key:"a".repeat(64)}]));
  let resolve!: (v: unknown) => void;
  vi.mocked(request).mockImplementationOnce(() => new Promise(r => { resolve = r; }))
    .mockRejectedValueOnce(new MierkhatError("Unavailable", "service.unavailable", true));
  await act(() => root.render(createElement(Alerts)));
  expect(host.textContent).toContain(t("watch.loading"));
  await act(async () => { resolve(watchState()); });
  const remove = Array.from(host.querySelectorAll("button")).find(b => b.textContent === t("watch.remove"))!;
  await act(async () => remove.click());
  expect(remove.disabled).toBe(false);
  expect(host.textContent).toContain(t("service.unavailable"));
  expect(readWatchAccess()).toHaveLength(1);
});
