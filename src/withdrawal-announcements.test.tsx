// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MierkhatError, type WithdrawalReadiness as Readiness } from "@mierkhat/sdk";
import { WithdrawalReadiness } from "./components/WithdrawalReadiness.js";
import { Alerts } from "./pages/WithdrawalTools.js";
import { api, bundles, request } from "./api.js";
import { t } from "./copy.js";
vi.mock("./api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api.js")>();
  return {
    ...real,
    api: { ...real.api, readiness: vi.fn() },
    request: vi.fn(),
  };
});
let host: HTMLDivElement, root: Root;
const bundle = bundles[0]!;
const owner = "GDLAZY5STEPNQRWLO2YNA4HQCIJX7AXHSFXY5IDNFWXKFMKZ6IPX762E";
const status = () => host.querySelector('[role="status"]')!;
const readiness = (
  statusValue: Readiness["status"],
  extra: Partial<Readiness> = {},
): Readiness => ({
  owner,
  epoch: bundle.epoch,
  status: statusValue,
  observedLedger: 41,
  observedAt: "2026-12-18T07:00:00.000Z",
  checkedAt: "2026-12-18T07:00:00.000Z",
  reason: "",
  testedCandidates: 1,
  ...extra,
});
const buttonWith = (label: string) =>
  Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  )!;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  vi.resetAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
});

it("announces only the finished planning summary and keeps focus on the check button", async () => {
  let resolve!: (v: Readiness) => void;
  vi.mocked(api.readiness)
    .mockResolvedValueOnce(readiness("unknown"))
    .mockImplementationOnce(
      () => new Promise((r) => { resolve = r; }),
    );
  await act(async () => {
    root.render(
      createElement(WithdrawalReadiness, { owner, bundle, autoCheck: true }),
    );
  });
  // Unavailable result: one bounded announcement, no account or amounts.
  expect(status().textContent).toBe(
    t("readiness.unknown") + " " + t("readiness.unavailable"),
  );
  expect(status().textContent).not.toContain(owner);
  expect(host.querySelector(".readiness-result")!.hasAttribute("aria-live")).toBe(false);

  const check = buttonWith(t("readiness.refresh"));
  check.focus();
  await act(async () => { check.click(); });
  // Intermediate read: nothing new is announced and focus has not moved,
  // even though the button is marked unavailable while checking.
  expect(document.activeElement).toBe(check);
  expect(check.getAttribute("aria-disabled")).toBe("true");
  expect(status().textContent).toBe("");
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  await act(async () => { check.click(); });
  expect(api.readiness).toHaveBeenCalledTimes(2);

  await act(async () => {
    resolve(
      readiness("full", {
        observedLedger: 42,
        holdingsRaw: "10000000",
        testedSharesRaw: "10000000",
        estimatedReceiveRaw: "9000000",
        feeMaximumStroops: "100",
        minimumReceiveRaw: "8000000",
      }),
    );
  });
  expect(document.activeElement).toBe(check);
  expect(check.hasAttribute("aria-disabled")).toBe(false);
  expect(status().textContent).toBe(t("readiness.full"));
  expect(status().textContent).not.toMatch(/sign|watch|10000000/i);
  // The detail is there to inspect, it just was not read out wholesale.
  expect(host.textContent).toContain(t("readiness.estimate"));
});

it("alerts once for a failed planning check, keeps focus, and can be retried", async () => {
  vi.mocked(api.readiness)
    .mockRejectedValueOnce(
      new MierkhatError("Unavailable", "service.unavailable", true),
    )
    .mockResolvedValueOnce(readiness("empty", { observedLedger: 7 }));
  await act(async () => {
    root.render(createElement(WithdrawalReadiness, { owner, bundle }));
  });
  const check = buttonWith(t("readiness.check"));
  check.focus();
  await act(async () => { check.click(); });
  expect(document.activeElement).toBe(check);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(
    t("service.unavailable"),
  );
  expect(status().textContent).toBe("");
  await act(async () => { check.click(); });
  expect(document.activeElement).toBe(check);
  expect(status().textContent).toBe(t("readiness.empty"));
});

it("keeps background alert reads silent and announces a bounded count after refresh and rearm", async () => {
  const id = "00000000-0000-0000-0000-000000000064";
  const key = "a".repeat(64);
  localStorage.setItem(
    "mierkhat.watches.v1",
    JSON.stringify([{ id, key }]),
  );
  const watch = {
    watch: {
      id,
      epoch: bundle.epoch,
      kind: "exit",
      minimum_raw: "10",
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      observation: null,
    },
    notifications: [],
  };
  let resolveRead!: (v: unknown) => void;
  vi.mocked(request)
    .mockResolvedValueOnce(watch)
    .mockImplementationOnce(
      () => new Promise((r) => { resolveRead = r; }),
    )
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      ...watch,
      watch: {
        ...watch.watch,
        observation: {
          state: "unknown",
          checkedAt: new Date().toISOString(),
          reason: "unavailable",
        },
      },
    });
  await act(async () => { root.render(createElement(Alerts)); });
  // First read finished, but the user did not ask for it: no announcement.
  expect(status().textContent).toBe("");
  expect(host.textContent).toContain(t("watch.pending"));

  const refresh = buttonWith(t("watch.refresh"));
  refresh.focus();
  await act(async () => { refresh.click(); });
  expect(document.activeElement).toBe(refresh);
  expect(status().textContent).toBe("");
  await act(async () => { resolveRead(watch); });
  expect(document.activeElement).toBe(refresh);
  expect(status().textContent).toBe(
    t("watch.announce_refreshed", { total: 1, met: 0, unavailable: 0 }),
  );
  expect(status().textContent).not.toContain(key);
  expect(status().textContent).not.toContain(id);

  const rearm = buttonWith(t("watch.rearm"));
  rearm.focus();
  await act(async () => { rearm.click(); });
  expect(document.activeElement).toBe(rearm);
  expect(status().textContent).toBe(
    t("watch.announce_updated", { total: 1, met: 0, unavailable: 1 }),
  );
  expect(status().textContent).not.toContain(key);
});

it("lands focus on Refresh when removing an alert removes the focused button", async () => {
  const id = "00000000-0000-0000-0000-000000000065";
  const key = "b".repeat(64);
  localStorage.setItem("mierkhat.watches.v1", JSON.stringify([{ id, key }]));
  vi.mocked(request)
    .mockResolvedValueOnce({
      watch: {
        id,
        epoch: bundle.epoch,
        kind: "exit",
        minimum_raw: "10",
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        observation: null,
      },
      notifications: [],
    })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});
  await act(async () => { root.render(createElement(Alerts)); });
  const remove = buttonWith(t("watch.remove"));
  remove.focus();
  await act(async () => { remove.click(); });
  expect(document.activeElement).toBe(buttonWith(t("watch.refresh")));
  expect(status().textContent).toBe(
    t("watch.announce_updated", { total: 0, met: 0, unavailable: 0 }),
  );
  expect(status().textContent).not.toContain(key);
});
