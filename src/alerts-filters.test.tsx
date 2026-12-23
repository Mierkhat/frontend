// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MierkhatError } from "@mierkhat/sdk";
import { Alerts } from "./pages/WithdrawalTools.js";
import { bundles, request } from "./api.js";
import { t } from "./copy.js";
vi.mock("./api.js", async importOriginal => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, request: vi.fn() };
});
let host: HTMLDivElement, root: Root;
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const bundle = bundles[0]!;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  localStorage.clear(); vi.resetAllMocks();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); });
const watchState = (
  n: number,
  observation: Record<string, unknown> | null,
  epoch = bundle.epoch,
) => ({
  watch: {
    id: id(n), owner: "owner", epoch, kind: "exit", shares_raw: "100",
    minimum_raw: String(n * 10), movement_bps: 50,
    expires_at: "2026-12-25T00:00:00.000Z", observation,
  },
  notifications: [],
});
const checked = (iso: string) =>
  t("watch.checked", { date: new Date(iso).toLocaleString() });
it("shows no alerts as a distinct state after loading finishes", async () => {
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });
  expect(host.textContent).toContain(t("watch.empty"));
  expect(host.textContent).not.toContain(t("watch.loading"));
  expect(host.textContent).not.toContain(t("watch.no_results"));
  expect(host.querySelectorAll("select")).toHaveLength(0);
});
it("keeps initial loading distinct from no alerts and no results", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{ id: id(1), key: "a".repeat(64) }]));
  let resolve!: (v: unknown) => void;
  vi.mocked(request).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await act(() => root.render(createElement(Alerts)));
  expect(host.textContent).toContain(t("watch.loading"));
  expect(host.textContent).not.toContain(t("watch.empty"));
  expect(host.textContent).not.toContain(t("watch.no_results"));
  await act(async () => { resolve(watchState(1, { state: "met", checkedAt: "2026-02-01T00:00:00.000Z", reason: "test" })); });
  expect(host.textContent).not.toContain(t("watch.loading"));
  expect(host.querySelectorAll(".watch-card")).toHaveLength(1);
});
it("shows no results when filters hide every alert and clears the filters", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{ id: id(1), key: "a".repeat(64) }]));
  vi.mocked(request).mockResolvedValueOnce(watchState(1, { state: "met", checkedAt: "2026-02-01T00:00:00.000Z", reason: "test" }));
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });
  const [status] = Array.from(host.querySelectorAll("select"));
  await act(async () => {
    status!.value = "unmet";
    status!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.textContent).toContain(t("watch.no_results"));
  expect(host.textContent).not.toContain(t("watch.empty"));
  expect(host.querySelectorAll(".watch-card")).toHaveLength(0);
  const clear = Array.from(host.querySelectorAll("button")).find(b => b.textContent === t("watch.clear_filters"))!;
  await act(async () => clear.click());
  expect(host.querySelectorAll(".watch-card")).toHaveLength(1);
  expect(host.textContent).not.toContain(t("watch.no_results"));
});
it("filters alerts by status and sorts them by most recent check", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([1, 2, 3, 4].map(n => ({ id: id(n), key: String(n).repeat(64) }))));
  const jan = "2026-01-01T00:00:00.000Z", mar = "2026-03-01T00:00:00.000Z";
  vi.mocked(request)
    .mockResolvedValueOnce(watchState(1, { state: "unmet", checkedAt: jan, reason: "test" }))
    .mockResolvedValueOnce(watchState(2, { state: "met", checkedAt: mar, reason: "test" }))
    .mockResolvedValueOnce(watchState(3, null, "positions-mkout-mka-v1"))
    .mockRejectedValueOnce(new MierkhatError("Unavailable", "service.unavailable", true));
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });
  let cards = Array.from(host.querySelectorAll(".watch-card"));
  expect(cards).toHaveLength(4);
  expect(cards[0]!.textContent).toContain(checked(mar));
  expect(cards[1]!.textContent).toContain(checked(jan));
  expect(cards[2]!.textContent).toContain("Mierkhat MKOUT vault");
  expect(cards[3]!.textContent).toContain(t("watch.status_unavailable"));
  const [status, sort] = Array.from(host.querySelectorAll("select"));
  await act(async () => {
    sort!.value = "oldest";
    sort!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  cards = Array.from(host.querySelectorAll(".watch-card"));
  expect(cards[0]!.textContent).toContain(checked(jan));
  expect(cards[1]!.textContent).toContain(checked(mar));
  const choose = async (value: string) => {
    await act(async () => {
      status!.value = value;
      status!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    return Array.from(host.querySelectorAll(".watch-card"));
  };
  cards = await choose("unavailable");
  expect(cards).toHaveLength(1);
  expect(cards[0]!.textContent).toContain(t("watch.status_unavailable"));
  expect(host.textContent).toContain(t("watch.results", { shown: 1, total: 4 }));
  cards = await choose("pending");
  expect(cards).toHaveLength(1);
  expect(cards[0]!.textContent).toContain("Mierkhat MKOUT vault");
  cards = await choose("met");
  expect(cards).toHaveLength(1);
  expect(cards[0]!.textContent).toContain(checked(mar));
  cards = await choose("all");
  expect(cards).toHaveLength(4);
});
it("retries an unavailable alert row without replacing the other results", async () => {
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([1, 2].map(n => ({ id: id(n), key: String(n).repeat(64) }))));
  vi.mocked(request)
    .mockResolvedValueOnce(watchState(1, { state: "met", checkedAt: "2026-02-01T00:00:00.000Z", reason: "test" }))
    .mockRejectedValueOnce(new MierkhatError("Unavailable", "service.unavailable", true))
    .mockResolvedValueOnce(watchState(2, { state: "unmet", checkedAt: "2026-03-01T00:00:00.000Z", reason: "test" }));
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });

  const failedCard = Array.from(host.querySelectorAll(".watch-card")).find(card =>
    card.textContent?.includes(t("watch.status_unavailable")),
  )!;
  expect(host.querySelectorAll(".watch-card")).toHaveLength(2);
  await act(async () => {
    Array.from(failedCard.querySelectorAll("button")).find(button =>
      button.textContent === t("watch.retry"),
    )!.click();
    await Promise.resolve();
  });

  const cards = Array.from(host.querySelectorAll(".watch-card"));
  expect(cards).toHaveLength(2);
  expect(cards[0]!.textContent).toContain(t("watch.met"));
  expect(cards[1]!.textContent).toContain(t("watch.unmet"));
  expect(host.textContent).not.toContain(t("watch.status_unavailable"));
  expect(request).toHaveBeenCalledTimes(3);
  expect(vi.mocked(request).mock.calls[2]![0]).toBe("/watches/" + id(2));
});
it("keeps a changing alert usable without a signature prompt or watch access details", async () => {
  const key = "e".repeat(64);
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{ id: id(1), key }]));
  const state = watchState(1, { state: "met", checkedAt: "2026-02-01T00:00:00.000Z", reason: "test" });
  let resolveRearm!: (v: unknown) => void;
  vi.mocked(request).mockResolvedValueOnce(state)
    .mockImplementationOnce(() => new Promise(r => { resolveRearm = r; }))
    .mockResolvedValueOnce(state);
  await act(() => root.render(createElement(Alerts)));
  await act(async () => { await Promise.resolve(); });
  const rearm = Array.from(host.querySelectorAll("button")).find(b => b.textContent === t("watch.rearm"))!;
  await act(async () => rearm.click());
  expect(host.textContent).toContain(t("watch.updating"));
  expect(host.querySelector(".watch-card")!.getAttribute("aria-busy")).toBe("true");
  expect(host.innerHTML).not.toContain(key);
  expect(Array.from(host.querySelectorAll("button")).some(b => /sign|approve|confirm/i.test(b.textContent ?? ""))).toBe(false);
  expect(vi.mocked(request).mock.calls.every(([path]) => String(path).startsWith("/watches/" + id(1)))).toBe(true);
  expect(host.textContent).toContain(t("watch.read_only"));
  await act(async () => { resolveRearm({}); await Promise.resolve(); });
  expect(host.textContent).not.toContain(t("watch.updating"));
  expect(host.querySelector(".watch-card")!.getAttribute("aria-busy")).toBe("false");
});
