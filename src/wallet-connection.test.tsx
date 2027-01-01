// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MierkhatError } from "@mierkhat/sdk";
import { App } from "./App.js";
import { connectWallet, getFreighterAvailability } from "./wallet.js";
import { t } from "./copy.js";

vi.mock("./api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, api: { ...real.api, network: vi.fn() } };
});
vi.mock("./wallet.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./wallet.js")>();
  return {
    ...real,
    connectWallet: vi.fn(),
    getFreighterAvailability: vi.fn(),
    wallet: { ...real.wallet, identity: vi.fn() },
  };
});
vi.mock("./motion.js", () => ({ usePageMotion: () => {} }));

const TESTNET = "Test SDF Network ; September 2015";
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useRealTimers();
  vi.resetAllMocks();
  localStorage.clear();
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
  vi.mocked(getFreighterAvailability).mockResolvedValue("available");
  location.href = "http://localhost/app";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(() => root.unmount());
  host.remove();
});

/** Let pending microtasks and macrotasks (lazy chunk imports) flush. */
async function settle() {
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
}

function dialog() {
  return host.querySelector("dialog");
}

function option() {
  return host.querySelector<HTMLButtonElement>("button.wallet-option");
}

function closeButton() {
  return host.querySelector<HTMLButtonElement>("button.dialog-close");
}

function connectButton() {
  return Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === t("wallet.connect"),
  )!;
}

async function renderApp() {
  await act(() => root.render(createElement(App)));
  await settle();
}

async function openSelector() {
  await renderApp();
  const connect = connectButton();
  expect(connect).toBeDefined();
  await act(async () => {
    connect.click();
  });
  await act(async () => {});
  expect(dialog()).not.toBeNull();
  expect(option()).not.toBeNull();
  expect(option()!.disabled).toBe(false);
}

it("keeps cancel usable while the connection request hangs and drops the late reply", async () => {
  let resolveLate!: (identity: {
    address: string;
    networkPassphrase: string;
  }) => void;
  vi.mocked(connectWallet).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveLate = resolve;
      }),
  );
  await openSelector();
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  // The request is in flight: the status names the waiting request and the
  // cancel control is still operable.
  expect(host.textContent).toContain(t("wallet.connecting"));
  expect(closeButton()!.disabled).toBe(false);
  await act(async () => {
    closeButton()!.click();
  });
  expect(dialog()).toBeNull();
  expect(host.textContent).not.toContain(t("wallet.connecting"));
  // A reply that lands after dismissal must not connect the abandoned attempt.
  await act(async () => {
    resolveLate({ address: "GLATE", networkPassphrase: TESTNET });
  });
  expect(localStorage.getItem("mierkhat.connected")).toBeNull();
  expect(host.textContent).not.toContain("GLATE");
});

it("starts a fresh attempt after cancelling a hung request instead of reporting a stale open request", async () => {
  let resolveLate!: (identity: {
    address: string;
    networkPassphrase: string;
  }) => void;
  vi.mocked(connectWallet)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    )
    .mockResolvedValueOnce({ address: "GFRESH", networkPassphrase: TESTNET });
  await openSelector();
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  await act(async () => {
    closeButton()!.click();
  });
  expect(dialog()).toBeNull();
  // Reopening the selector and choosing Freighter again must reach the wallet
  // instead of telling the user an abandoned request is still waiting.
  await act(async () => {
    connectButton().click();
  });
  await act(async () => {});
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  expect(connectWallet).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain(t("wallet.request_open"));
  expect(localStorage.getItem("mierkhat.connected")).toBe("freighter");
  expect(dialog()).toBeNull();
  await act(async () => {
    resolveLate({ address: "GLATE", networkPassphrase: TESTNET });
  });
  expect(host.textContent).not.toContain("GLATE");
});

it("times out a silent request, frees the controls and refuses the late reply", async () => {
  let resolveLate!: (identity: {
    address: string;
    networkPassphrase: string;
  }) => void;
  vi.mocked(connectWallet)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    )
    .mockResolvedValueOnce({ address: "GRETRY", networkPassphrase: TESTNET });
  await openSelector();
  vi.useFakeTimers();
  await act(async () => {
    option()!.click();
  });
  await act(async () => {
    vi.advanceTimersByTime(30000);
  });
  await act(async () => {});
  expect(host.textContent).toContain(t("wallet.timeout"));
  expect(host.textContent).not.toContain(t("wallet.connecting_note"));
  expect(option()!.disabled).toBe(false);
  // The retry after a timeout starts a new wallet request rather than reporting
  // that the abandoned one is still open.
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  expect(connectWallet).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain(t("wallet.request_open"));
  expect(localStorage.getItem("mierkhat.connected")).toBe("freighter");
  await act(async () => {
    resolveLate({ address: "GLATE", networkPassphrase: TESTNET });
  });
  expect(host.textContent).not.toContain("GLATE");
});

it("still connects on a prompt approval", async () => {
  vi.mocked(connectWallet).mockResolvedValueOnce({
    address: "GPROMPT",
    networkPassphrase: TESTNET,
  });
  await openSelector();
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  expect(localStorage.getItem("mierkhat.connected")).toBe("freighter");
  expect(dialog()).toBeNull();
});

it("keeps the selector open with the reason when Freighter reports no account", async () => {
  vi.mocked(connectWallet).mockRejectedValueOnce(
    new MierkhatError("WalletUnavailable", "wallet.unavailable"),
  );
  await openSelector();
  await act(async () => {
    option()!.click();
  });
  await act(async () => {});
  expect(dialog()).not.toBeNull();
  expect(host.textContent).toContain(t("wallet.unavailable"));
  expect(localStorage.getItem("mierkhat.connected")).toBeNull();
});
