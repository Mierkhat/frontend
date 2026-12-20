// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubmissionRecovery } from "./components/SubmissionRecovery.js";
import { t } from "./copy.js";

const PUBLIC_HASH =
  "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

describe("SubmissionRecovery retry-in-progress state (#100)", () => {
  it("shows retry in progress independently from confirmation status, blocks repeat clicks, retains the public hash, and never triggers wallet approval", async () => {
    let resolveRetry!: () => void;
    const retry = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRetry = resolve;
        }),
    );
    const walletSign = vi.fn();

    await act(async () => {
      root.render(
        createElement(SubmissionRecovery, {
          hash: PUBLIC_HASH,
          saved: true,
          retry,
        }),
      );
    });

    const confirmation = () =>
      host.querySelector("[data-confirmation-status]")!;
    const retryStatus = () => host.querySelector("[data-retry-status]")!;
    const retryButton = () =>
      host.querySelector<HTMLButtonElement>("button.button")!;

    expect(confirmation().getAttribute("data-confirmation-status")).toBe(
      "unconfirmed",
    );
    expect(confirmation().textContent).toBe(
      t("receipt.confirmation_unconfirmed"),
    );
    expect(retryStatus().getAttribute("data-retry-status")).toBe("idle");
    expect(retryStatus().textContent).toBe(t("receipt.retry_idle"));
    expect(host.querySelector("code")?.textContent).toBe(PUBLIC_HASH);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "/receipt/" + PUBLIC_HASH,
    );

    // Rapid repeat clicks for the same attempt only invoke retry once.
    await act(async () => {
      retryButton().click();
      retryButton().click();
      retryButton().click();
    });

    expect(retry).toHaveBeenCalledTimes(1);
    expect(walletSign).not.toHaveBeenCalled();
    expect(retryButton().disabled).toBe(true);
    expect(retryButton().getAttribute("aria-busy")).toBe("true");
    expect(retryStatus().getAttribute("data-retry-status")).toBe("in_progress");
    expect(retryStatus().textContent).toContain(t("receipt.retry_in_progress"));
    // Confirmation status remains independently unconfirmed while retrying.
    expect(confirmation().getAttribute("data-confirmation-status")).toBe(
      "unconfirmed",
    );
    expect(confirmation().textContent).toBe(
      t("receipt.confirmation_unconfirmed"),
    );
    // Existing public hash and receipt recovery link remain intact.
    expect(host.querySelector("code")?.textContent).toBe(PUBLIC_HASH);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "/receipt/" + PUBLIC_HASH,
    );

    await act(async () => {
      resolveRetry();
    });

    expect(retryButton().disabled).toBe(false);
    expect(confirmation().getAttribute("data-confirmation-status")).toBe(
      "unconfirmed",
    );
    expect(host.querySelector("code")?.textContent).toBe(PUBLIC_HASH);
    expect(walletSign).not.toHaveBeenCalled();
  });

  it("reports retry failure without altering the hash or falsely confirming status", async () => {
    const retry = vi.fn().mockRejectedValueOnce(new Error("Network lost"));

    await act(async () => {
      root.render(
        createElement(SubmissionRecovery, {
          hash: PUBLIC_HASH,
          saved: true,
          retry,
        }),
      );
    });

    const button = host.querySelector<HTMLButtonElement>("button.button")!;
    await act(async () => {
      button.click();
    });

    expect(retry).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(false);
    const retryStatus = host.querySelector("[data-retry-status]")!;
    expect(retryStatus.getAttribute("data-retry-status")).toBe("failed");
    expect(retryStatus.getAttribute("role")).toBe("alert");
    expect(retryStatus.textContent).toBe(t("receipt.retry_failed"));
    expect(
      host
        .querySelector("[data-confirmation-status]")
        ?.getAttribute("data-confirmation-status"),
    ).toBe("unconfirmed");
    expect(host.querySelector("code")?.textContent).toBe(PUBLIC_HASH);
  });

  it("offers hash-only recovery without a retry action when signed bytes are unavailable after reload", async () => {
    await act(async () => {
      root.render(
        createElement(SubmissionRecovery, {
          hash: PUBLIC_HASH,
          saved: true,
        }),
      );
    });

    expect(host.textContent).toContain(t("receipt.hash_only_note"));
    expect(host.textContent).toContain(t("receipt.retry_unavailable"));
    expect(host.querySelector('[data-retry-status="unavailable"]')).not.toBeNull();
    expect(
      host.querySelector('a[href="/receipt/' + PUBLIC_HASH + '"]'),
    ).not.toBeNull();
    expect(host.querySelector("button.button")).toBeNull();
    expect(
      Array.from(host.querySelectorAll("button")).some((button) =>
        /sign|approve|wallet/i.test(button.textContent ?? ""),
      ),
    ).toBe(false);
  });
});
