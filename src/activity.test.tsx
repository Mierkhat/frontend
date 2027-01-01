// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  rememberObservation,
  rememberPending,
  type Observation,
  type RecoveryRecord,
} from "@mierkhat/sdk";
import {
  Activity,
  ReceiptPage,
  classifyReceiptVerification,
  receiptExport,
  RECEIPT_EXPORT_FORMAT,
  isActivityStorageKey,
  normalizeActivityHash,
} from "./pages/Activity.js";
import { shorten } from "./components/Shared.js";
import { api, bundles } from "./api.js";
import { t } from "./copy.js";

vi.mock("./api.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, api: { ...real.api, status: vi.fn() } };
});

const PUBLIC_HASH =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const PUBLIC_OWNER =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

let host: HTMLDivElement;
let root: Root;

function seedPendingRecord(record: RecoveryRecord, observation?: Observation) {
  rememberPending(record, localStorage);
  if (observation) {
    rememberObservation(record, observation, localStorage);
  }
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

describe("Activity storage changes from other tabs (#93)", () => {
  it("refreshes relevant records promptly, keeps pending evidence unconfirmed, and does not duplicate the public hash", async () => {
    const record: RecoveryRecord = {
      environment: "testnet",
      epoch: bundles[0]!.epoch,
      hash: PUBLIC_HASH,
      intentHash: "",
      kind: "exit",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    seedPendingRecord(record);

    await act(async () => {
      root.render(createElement(Activity));
    });

    expect(host.querySelectorAll(".activity-row")).toHaveLength(1);

    rememberObservation(
      record,
      {
        hash: PUBLIC_HASH,
        state: "pending",
        observedAt: "2026-01-01T00:00:01.000Z",
      },
      localStorage,
    );

    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: `mierkhat.pending.testnet.${PUBLIC_HASH}`,
          storageArea: localStorage,
        }),
      );
    });

    expect(host.querySelectorAll(".activity-row")).toHaveLength(1);
    const row = host.querySelector(".activity-row")!;
    expect(row.textContent).toContain(t("activity.pending_state"));
    expect(row.textContent).not.toContain(t("activity.succeeded_state"));
    expect(isActivityStorageKey("mierkhat.theme")).toBe(false);
    expect(isActivityStorageKey("mierkhat.pending.testnet." + PUBLIC_HASH)).toBe(
      true,
    );
  });

  it("adds terminal evidence once and clears the activity view when storage is cleared", async () => {
    const record: RecoveryRecord = {
      environment: "testnet",
      epoch: bundles[0]!.epoch,
      hash: PUBLIC_HASH,
      intentHash: "",
      kind: "exit",
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    seedPendingRecord(record);
    rememberObservation(
      record,
      {
        hash: PUBLIC_HASH,
        state: "succeeded",
        observedAt: "2026-01-01T00:00:02.000Z",
      },
      localStorage,
    );

    await act(async () => {
      root.render(createElement(Activity));
    });
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: `mierkhat.terminal.testnet.${PUBLIC_HASH}`,
          storageArea: localStorage,
        }),
      );
    });

    expect(host.querySelectorAll(".activity-row")).toHaveLength(1);
    expect(host.querySelector(".activity-row")?.textContent).toContain(t("activity.succeeded_state"));

    localStorage.clear();
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });

    expect(host.querySelectorAll(".activity-row")).toHaveLength(0);
    expect(host.textContent).toContain(t("activity.empty"));
  });
});

it("keeps active filters visible and clears them without changing unknown evidence", async () => {
  seedPendingRecord({
    environment: "testnet", epoch: bundles[0]!.epoch, hash: PUBLIC_HASH,
    intentHash: "", kind: "exit", createdAt: "2026-01-01T00:00:00.000Z",
  }, { hash: PUBLIC_HASH, state: "unknown", observedAt: "2026-01-01T00:00:01.000Z" });
  await act(() => root.render(createElement(Activity)));
  const filters = host.querySelectorAll<HTMLSelectElement>(".activity-controls select");
  await act(() => {
    filters[0]!.value = "terminal";
    filters[0]!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(() => {
    filters[1]!.value = "migration";
    filters[1]!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(Array.from(filters, filter => filter.value)).toEqual(["terminal", "migration"]);
  expect(host.textContent).toContain(t("activity.filtered_empty"));
  expect(host.textContent).not.toContain(t("activity.empty"));
  await act(() => host.querySelector<HTMLButtonElement>(".empty-state button")!.click());
  expect(Array.from(filters, filter => filter.value)).toEqual(["all", "all"]);
  expect(host.querySelector(".activity-row")?.textContent).toContain(t("activity.unknown_state"));
});

describe("Activity full hash copy action (#92)", () => {
  it("keeps the shortened visible hash, copies the full hash without navigating, and keeps unknown results unconfirmed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    seedPendingRecord(
      {
        environment: "testnet",
        epoch: bundles[0]!.epoch,
        hash: PUBLIC_HASH,
        intentHash: "fedcba98".repeat(8),
        kind: "exit",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        hash: PUBLIC_HASH,
        state: "unknown",
        observedAt: "2026-01-01T00:00:01.000Z",
      },
    );

    const hrefBefore = location.href;
    await act(async () => {
      root.render(createElement(Activity));
    });

    const row = host.querySelector(".activity-row")!;
    expect(row).toBeTruthy();
    expect(row.querySelector("code")?.textContent).toBe(shorten(PUBLIC_HASH));
    expect(row.textContent).toContain(t("activity.unknown_state"));
    expect(row.textContent).not.toContain(t("activity.succeeded_state"));

    const copyButton = row.querySelector<HTMLButtonElement>(
      "button.activity-copy",
    )!;
    expect(copyButton).toBeTruthy();
    expect(copyButton.closest("a")).toBeNull();

    await act(async () => {
      copyButton.click();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(PUBLIC_HASH);
    expect(location.href).toBe(hrefBefore);
    expect(copyButton.textContent).toContain(t("details.copied"));
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toBe(
      t("activity.hash_copied", { hash: shorten(PUBLIC_HASH) }),
    );
    expect(host.textContent).not.toContain("secret");
  });

  it("announces an accessible failure indication when clipboard writing fails without navigating", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    seedPendingRecord(
      {
        environment: "testnet",
        epoch: bundles[0]!.epoch,
        hash: PUBLIC_HASH,
        intentHash: "fedcba98".repeat(8),
        kind: "exit",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        hash: PUBLIC_HASH,
        state: "pending",
        observedAt: "2026-01-01T00:00:01.000Z",
      },
    );

    const hrefBefore = location.href;
    await act(async () => {
      root.render(createElement(Activity));
    });

    const copyButton = host.querySelector<HTMLButtonElement>(
      "button.activity-copy",
    )!;
    await act(async () => {
      copyButton.click();
    });

    expect(writeText).toHaveBeenCalledWith(PUBLIC_HASH);
    expect(location.href).toBe(hrefBefore);
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(
      t("activity.hash_copy_failed", { hash: shorten(PUBLIC_HASH) }),
    );
  });
});

describe("Activity transaction hash lookup (#91)", () => {
  it("normalizes whitespace before validating the hash length", () => {
    expect(normalizeActivityHash(` ${PUBLIC_HASH} `)).toBe(PUBLIC_HASH);
    expect(normalizeActivityHash(` ${PUBLIC_HASH}x `)).toBeUndefined();
    expect(normalizeActivityHash(` ${"g".repeat(64)} `)).toBeUndefined();
  });

  it("does not truncate a pasted hash before surrounding whitespace is removed", async () => {
    await act(async () => {
      root.render(createElement(Activity));
    });

    const input = host.querySelector<HTMLInputElement>("#lookup-hash")!;
    expect(input.maxLength).toBe(-1);
    input.value = ` ${PUBLIC_HASH} `;
    expect(input.value).toBe(` ${PUBLIC_HASH} `);
    expect(normalizeActivityHash(input.value)).toBe(PUBLIC_HASH);
  });

  it("distinguishes blocked recovery storage from an empty history", async () => {
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("Storage blocked");
    });

    await act(async () => {
      root.render(createElement(Activity));
    });

    expect(host.textContent).toContain(t("activity.storage_unavailable"));
    expect(host.textContent).not.toContain(t("activity.empty"));
    expect(host.textContent).toContain(t("activity.storage_unavailable_note"));
    expect(host.querySelector("#lookup-hash")).toBeTruthy();

    storage.mockRestore();
  });
});

describe("Receipt verification visibility (#94)", () => {
  const bundle = bundles[0]!;

  it("classifies decoded, confirmed without return metadata, and unconfirmed observations", () => {
    expect(
      classifyReceiptVerification(
        {
          hash: PUBLIC_HASH,
          state: "succeeded",
          observedAt: "2026-01-01T00:00:00.000Z",
        },
        true,
      ),
    ).toBe("decoded");
    expect(
      classifyReceiptVerification(
        {
          hash: PUBLIC_HASH,
          state: "succeeded",
          observedAt: "2026-01-01T00:00:00.000Z",
        },
        false,
      ),
    ).toBe("confirmed_no_metadata");
    expect(
      classifyReceiptVerification(
        {
          hash: PUBLIC_HASH,
          state: "pending",
          rawStatus: "SUCCESS_AWAITING_RECEIPT",
          observedAt: "2026-01-01T00:00:00.000Z",
        },
        false,
      ),
    ).toBe("confirmed_no_metadata");
    expect(
      classifyReceiptVerification(
        {
          hash: PUBLIC_HASH,
          state: "unknown",
          observedAt: "2026-01-01T00:00:00.000Z",
        },
        false,
      ),
    ).toBe("unconfirmed");
  });

  it("renders committed and decoded verification copy when guard receipt matches deployment", async () => {
    const decodedObservation: Observation = {
      hash: PUBLIC_HASH,
      state: "succeeded",
      ledger: 123456,
      observedAt: "2026-01-01T00:00:00.000Z",
      receipt: {
        owner: PUBLIC_OWNER,
        profileHash: bundle.profileHash,
        ledger: 123456,
        timestamp: "1700000000",
        sharesSpent: "10000000",
        received: "9500000",
      } as Observation["receipt"],
    };
    vi.mocked(api.status).mockResolvedValueOnce(decodedObservation);

    await act(async () => {
      root.render(createElement(ReceiptPage, { hash: PUBLIC_HASH, bundle }));
    });

    const verification = host.querySelector("[data-verification]");
    expect(verification?.getAttribute("data-verification")).toBe("decoded");
    expect(verification?.textContent).toBe(t("receipt.verification_decoded"));
    expect(host.querySelector("[data-public-ledger]")?.textContent).toBe("123456");
    expect(host.querySelector("[data-public-timestamp]")?.textContent).toBe(
      new Date(1700000000000).toLocaleString(),
    );
  });

  it("renders confirmed without return metadata copy when confirmed without decoded guard receipt", async () => {
    vi.mocked(api.status).mockResolvedValueOnce({
      hash: PUBLIC_HASH,
      state: "succeeded",
      ledger: 123456,
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    await act(async () => {
      root.render(createElement(ReceiptPage, { hash: PUBLIC_HASH, bundle }));
    });

    const verification = host.querySelector("[data-verification]");
    expect(verification?.getAttribute("data-verification")).toBe(
      "confirmed_no_metadata",
    );
    expect(verification?.textContent).toBe(
      t("receipt.verification_confirmed_no_metadata"),
    );
  });

  it("renders a public hash lookup without stored records as unconfirmed without exposing private wallet material", async () => {
    expect(localStorage.length).toBe(0);
    vi.mocked(api.status).mockResolvedValueOnce({
      hash: PUBLIC_HASH,
      state: "unknown",
      ledger: 123456,
      observedAt: "2026-01-01T00:00:00.000Z",
    });

    await act(async () => {
      root.render(
        createElement(ReceiptPage, {
          hash: PUBLIC_HASH,
          bundle,
          autoRefreshIntervalMs: 60000,
        }),
      );
    });

    const verification = host.querySelector("[data-verification]");
    expect(verification?.getAttribute("data-verification")).toBe("unconfirmed");
    expect(host.querySelector("[data-public-ledger], [data-public-timestamp]")).toBeNull();
    expect(verification?.textContent).toBe(
      t("receipt.verification_unconfirmed"),
    );
    expect(host.textContent).toContain(t("activity.unknown_state"));
    expect(host.textContent).not.toContain(t("withdrawal.confirmed"));
    expect(vi.mocked(api.status)).toHaveBeenCalledWith(PUBLIC_HASH, undefined, expect.any(AbortSignal));
    expect(host.textContent).not.toContain(PUBLIC_OWNER);
  });
});

describe("Versioned receipt JSON export (#96)", () => {
  const bundle = bundles[0]!;

  it("exports a format identifier for confirmed, receipt-less, and pending observations without signed data", () => {
    const confirmed: Observation = {
      hash: PUBLIC_HASH,
      state: "succeeded",
      ledger: 123456,
      actualFee: "55724",
      rawStatus: "SUCCESS",
      observedAt: "2026-01-01T00:00:00.000Z",
      receipt: {
        intentId: "a".repeat(64),
        intentHash: "b".repeat(64),
        profileHash: bundle.profileHash,
        owner: PUBLIC_OWNER,
        sharesSpent: "10000000",
        received: "9500000",
        withdrawn: ["5000000"],
        swappedOut: ["4750000"],
        ledger: 123456,
        timestamp: "1767225600",
      },
      signedXdr: "signed-secret-envelope",
    } as Observation;
    const receiptLess: Observation = {
      hash: PUBLIC_HASH,
      state: "succeeded",
      ledger: 123456,
      observedAt: "2026-01-01T00:00:00.000Z",
    };
    const pending: Observation = {
      hash: PUBLIC_HASH,
      state: "pending",
      observedAt: "2026-01-01T00:00:00.000Z",
    };
    const exported = JSON.stringify(
      [confirmed, receiptLess, pending].map((observation) =>
        receiptExport(PUBLIC_HASH, bundle, observation),
      ),
    );
    expect(exported).toContain(RECEIPT_EXPORT_FORMAT);
    for (const observation of [confirmed, receiptLess, pending]) {
      const data = receiptExport(PUBLIC_HASH, bundle, observation);
      expect(data.format).toBe(RECEIPT_EXPORT_FORMAT);
      expect(data.transaction).toBe(PUBLIC_HASH);
      expect(data.observation.state).toBe(observation.state);
      expect(data.observation).not.toHaveProperty("signedXdr");
    }
    expect(exported).not.toContain("signed-secret-envelope");
    expect(exported).not.toContain("secret");
  });

  it.each([
    ["succeeded", "decoded"],
    ["succeeded", "confirmed_no_metadata"],
    ["pending", "unconfirmed"],
    ["unknown", "unconfirmed"],
  ] as const)("downloads %s evidence with %s verification", async (state, verification) => {
    const observation = {
      hash: PUBLIC_HASH,
      state,
      observedAt: "2026-01-01T00:00:00.000Z",
      signedXdr: "secret-envelope",
      ...(verification === "decoded" && {
        receipt: {
          owner: PUBLIC_OWNER,
          profileHash: bundle.profileHash,
          ledger: 123456,
          timestamp: "1700000000",
          sharesSpent: "10000000",
          received: "9500000",
          signedXdr: "secret-nested-envelope",
        },
      }),
    } as Observation;
    vi.mocked(api.status).mockResolvedValueOnce(observation);
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:receipt";
    });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    try {
      await act(async () => {
        root.render(
          createElement(ReceiptPage, {
            hash: PUBLIC_HASH,
            bundle,
            autoRefreshIntervalMs: 60000,
          }),
        );
      });
      const download = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes(t("receipt.download")),
      );
      expect(download).toBeTruthy();
      await act(async () => {
        download!.click();
      });
      expect(blobs).toHaveLength(1);
      const data = JSON.parse(await blobs[0]!.text());
      expect(data.format).toBe(RECEIPT_EXPORT_FORMAT);
      expect(data.observation.state).toBe(state);
      if (verification === "decoded")
        expect(data.observation.receipt.received).toBe("9500000");
      else expect(data.observation.receipt).toBeUndefined();
      expect(JSON.stringify(data)).not.toContain("secret");
      expect(
        host.querySelector("[data-verification]")?.getAttribute("data-verification"),
      ).toBe(verification);
    } finally {
      create.mockRestore();
      revoke.mockRestore();
      click.mockRestore();
    }
  });
});

describe("Receipt automatic refresh with pause control (#97)", () => {
  const bundle = bundles[0]!;

  it("keeps refresh bounded while in flight, supports pausing with manual lookup retained, and stops on terminal evidence", async () => {
    vi.useFakeTimers();

    let resolveFirst!: (o: Observation) => void;
    vi.mocked(api.status)
      .mockImplementationOnce(
        () =>
          new Promise<Observation>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        hash: PUBLIC_HASH,
        state: "unknown",
        observedAt: "2026-01-01T00:00:05.000Z",
      })
      .mockResolvedValueOnce({
        hash: PUBLIC_HASH,
        state: "succeeded",
        ledger: 123460,
        observedAt: "2026-01-01T00:00:10.000Z",
      });

    await act(async () => {
      root.render(
        createElement(ReceiptPage, {
          hash: PUBLIC_HASH,
          bundle,
          autoRefreshIntervalMs: 1000,
        }),
      );
    });

    // While first read is in flight, advancing timers does not start overlapping reads.
    expect(api.status).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(api.status).toHaveBeenCalledTimes(1);

    // Resolve first read as pending (unconfirmed).
    await act(async () => {
      resolveFirst({
        hash: PUBLIC_HASH,
        state: "pending",
        observedAt: "2026-01-01T00:00:01.000Z",
      });
    });

    // Pause automatic refresh before the next scheduled interval fires.
    const pauseButton = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(t("receipt.pause_refresh")),
    )!;
    expect(pauseButton).toBeTruthy();

    await act(async () => {
      pauseButton.click();
    });
    expect(host.textContent).toContain(t("receipt.auto_refresh_paused"));

    // Advancing timers while paused must not trigger automatic reads.
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(api.status).toHaveBeenCalledTimes(1);

    // Manual lookup remains operational while paused and keeps unknown unconfirmed.
    const checkButton = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(t("pending.check")),
    )!;
    await act(async () => {
      checkButton.click();
    });
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(
      host.querySelector("[data-verification]")?.getAttribute("data-verification"),
    ).toBe("unconfirmed");

    // Resume automatic refresh; next read returns terminal evidence and stops polling.
    const resumeButton = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(t("receipt.resume_refresh")),
    )!;
    expect(resumeButton).toBeTruthy();

    await act(async () => {
      resumeButton.click();
    });
    expect(api.status).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain(t("receipt.auto_refresh_stopped"));

    // Pause control is gone and advancing timers triggers no further reads.
    expect(
      Array.from(host.querySelectorAll("button")).find(
        (b) =>
          b.textContent?.includes(t("receipt.pause_refresh")) ||
          b.textContent?.includes(t("receipt.resume_refresh")),
      ),
    ).toBeUndefined();

    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(api.status).toHaveBeenCalledTimes(3);
  });
});
