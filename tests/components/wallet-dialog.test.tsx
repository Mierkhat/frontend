// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalletDialog } from "../../src/components/WalletDialog.js";
import { getFreighterAvailability } from "../../src/wallet.js";
import { t } from "../../src/copy.js";
import { MierkhatError } from "@mierkhat/sdk";

vi.mock("../../src/wallet.js", () => ({
  getFreighterAvailability: vi.fn(),
}));

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function buttons() {
  return Array.from(host.querySelectorAll("button"));
}

function button(name: string) {
  return buttons().find((b) => b.textContent === name);
}

it("shows installation guidance only and no recheck when Freighter is missing", async () => {
  vi.mocked(getFreighterAvailability).mockResolvedValueOnce("missing");
  const onClose = vi.fn();
  await act(() =>
    root.render(
      createElement(WalletDialog, {
        connecting: false,
        error: undefined,
        onSelect: async () => {},
        onClose,
      }),
    ),
  );
  await act(async () => {});
  const link = host.querySelector("a.wallet-option");
  expect(link?.getAttribute("href")).toBe("https://www.freighter.app/");
  expect(link?.textContent).toContain(t("wallet.missing"));
  expect(button(t("wallet.check_again"))).toBeUndefined();
  expect(host.querySelector("button.wallet-option")).toBeNull();
  // Keyboard navigation reaches the close button, then the install link.
  const close = buttons().find(
    (b) => b.getAttribute("aria-label") === t("wallet.close"),
  )!;
  expect(close).toBeDefined();
  close.focus();
  expect(document.activeElement).toBe(close);
  const dialog = host.querySelector("dialog")!;
  const cancel = new Event("cancel", { bubbles: true, cancelable: true });
  await act(() => {
    dialog.dispatchEvent(cancel);
  });
  expect(cancel.defaultPrevented).toBe(true);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("shows a recheck for unavailable Freighter and recovers on a new controlled response", async () => {
  vi.mocked(getFreighterAvailability)
    .mockResolvedValueOnce("unavailable")
    .mockResolvedValueOnce("available");
  await act(() =>
    root.render(
      createElement(WalletDialog, {
        connecting: false,
        error: undefined,
        onSelect: async () => {},
        onClose: () => {},
      }),
    ),
  );
  await act(async () => {});
  expect(host.querySelector("a.wallet-option")).toBeNull();
  const option = host.querySelector<HTMLButtonElement>("button.wallet-option")!;
  expect(option.disabled).toBe(true);
  expect(option.textContent).toContain(t("wallet.detection_failed"));
  const recheck = button(t("wallet.check_again"))!;
  expect(recheck).toBeDefined();
  recheck.focus();
  expect(document.activeElement).toBe(recheck);
  await act(async () => {
    recheck.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    recheck.click();
  });
  await act(async () => {});
  expect(getFreighterAvailability).toHaveBeenCalledTimes(2);
  expect(host.querySelector("a.wallet-option")).toBeNull();
  expect(button(t("wallet.check_again"))).toBeUndefined();
  const available = host.querySelector<HTMLButtonElement>(
    "button.wallet-option",
  )!;
  expect(available.disabled).toBe(false);
  expect(available.textContent).toContain(t("wallet.available"));
});

it("announces a wallet error concisely without repeating the dialog heading", async () => {
  vi.mocked(getFreighterAvailability).mockResolvedValueOnce("available");
  await act(() =>
    root.render(
      createElement(WalletDialog, {
        connecting: false,
        error: new MierkhatError("WalletUnavailable", "wallet.unavailable"),
        onSelect: async () => {},
        onClose: () => {},
      }),
    ),
  );
  await act(async () => {});
  const status = host.querySelector('[role="status"]')!;
  expect(status.textContent).toBe(t("wallet.unavailable"));
  expect(status.textContent).not.toContain(t("wallet.choose"));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("ignores a detection response that arrives after dismissal", async () => {
  let resolve!: (value: "missing" | "unavailable") => void;
  vi.mocked(getFreighterAvailability).mockImplementationOnce(
    () => new Promise((r) => { resolve = r; }),
  );
  const onClose = vi.fn();
  await act(() =>
    root.render(
      createElement(WalletDialog, {
        connecting: false,
        error: undefined,
        onSelect: async () => {},
        onClose,
      }),
    ),
  );
  await act(async () => {
    host.querySelector("dialog")!.dispatchEvent(
      new Event("cancel", { bubbles: true, cancelable: true }),
    );
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  const status = host.querySelector('[role="status"]')!;
  const announcement = status.textContent;
  await act(async () => {
    resolve("unavailable");
  });
  expect(status.textContent).toBe(announcement);
  expect(status.textContent).not.toContain(t("wallet.detection_failed"));
  expect(host.querySelector("a.wallet-option")).toBeNull();
  expect(button(t("wallet.check_again"))).toBeUndefined();
});
