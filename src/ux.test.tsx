// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountState } from "@mierkhat/sdk";
import { AmountField } from "./components/AmountField.js";
import { validateAmount } from "./validation.js";
import { Workspace } from "./pages/Workspace.js";
import { MierkhatError, inspectSigned } from "@mierkhat/sdk";
import { ReviewPanel } from "./components/Review.js";
import committed from "../tests/fixtures/chain-success.json" with { type: "json" };
import { api, bundles } from "./api.js";
import { Home } from "./pages/Home.js";
import { t } from "./copy.js";
vi.mock("./api.js", async importOriginal => {
  const real = await importOriginal<typeof import("./api.js")>();
  return { ...real, api: { ...real.api, account: vi.fn(), fund: vi.fn(), faucet: vi.fn() } };
});
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); });
it("opens technical exit details without requesting a signature", async () => {
  const bundle = bundles[0]!;
  const review = inspectSigned(committed.envelopeXdr, bundle).review;
  const onSign = vi.fn();
  await act(() => root.render(createElement(ReviewPanel, {
    review, bundle, onSign, onEdit: vi.fn(), onConfirm: vi.fn(), signing: false, confirmed: false,
  })));
  const summary = Array.from(host.querySelectorAll("summary")).find(
    item => item.textContent === t("details.technical"),
  )!;
  const details = summary.closest("details")!;
  expect(details.open).toBe(false);
  await act(() => summary.click());
  expect(details.open).toBe(true);
  expect(details.textContent).toContain(review.profileHash);
  expect(details.textContent).toContain(review.intentHash);
  expect(onSign).not.toHaveBeenCalled();
});
it("gives precise errors without rounding financial inputs", () => {
  expect(validateAmount("1.0000001", 7).raw).toBe("10000001");
  expect(validateAmount("1.00000001", 7).issue).toBe("input.precision");
  expect(validateAmount("0", 7).issue).toBe("input.positive");
  expect(validateAmount("1e2", 7).issue).toBe("input.invalid");
  expect(validateAmount("170141183460469231731687303715884105728", 0).issue).toBe("input.too_large");
  expect(validateAmount("2", 7, { balanceRaw: "19999999" }).issue).toBe("exit.balance");
  expect(validateAmount("2", 7, { maximumRaw: "10000000" }).issue).toBe("exit.high_minimum");
});
it("describes the amount unit, hint, precision, and inline error without rounding", async () => {
  await act(() => root.render(createElement(AmountField, {
    label: "Amount",
    value: "1.00000001",
    decimals: 7,
    unit: "MKA",
    hint: "Enter the amount to send.",
    onChange: () => {},
  })));
  const input = host.querySelector("input")!;
  const describedBy = input.getAttribute("aria-describedby")!.split(" ");
  expect(host.querySelector("label")!.htmlFor).toBe(input.id);
  expect(input.hasAttribute("aria-invalid")).toBe(false);
  expect(host.querySelector("#" + input.id + "-unit")!.textContent).toBe("MKA");
  expect(describedBy).toContain(input.id + "-unit");
  expect(describedBy).toContain(input.id + "-precision");
  expect(describedBy).toContain(input.id + "-hint");
  await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const error = host.querySelector(".field-error")!;
  expect(input.getAttribute("aria-describedby")!.split(" ")).toContain(error.id);
  expect(error.textContent).toBe(t("input.precision", { decimals: 7 }));
  expect(input.value).toBe("1.00000001");
});
it("compares balances and quote minimums exactly above the safe integer limit", async () => {
  const amount = "9007199254740993";
  const oneRawUnitMore = "9007199254740994";
  const cases: {
    value: string;
    balanceRaw?: string;
    maximumRaw?: string;
    invalid: boolean;
    issue?: "exit.balance" | "exit.high_minimum";
  }[] = [
    { value: amount, balanceRaw: amount, invalid: false },
    {
      value: oneRawUnitMore,
      balanceRaw: amount,
      invalid: true,
      issue: "exit.balance",
    },
    { value: amount, maximumRaw: amount, invalid: false },
    {
      value: oneRawUnitMore,
      maximumRaw: amount,
      invalid: true,
      issue: "exit.high_minimum",
    },
  ];

  for (const [index, testCase] of cases.entries()) {
    await act(() =>
      root.render(
        createElement(AmountField, {
          key: index,
          label: "Amount",
          value: testCase.value,
          decimals: 0,
          unit: "MKA",
          onChange: () => {},
          balanceRaw: testCase.balanceRaw,
          maximumRaw: testCase.maximumRaw,
        }),
      ),
    );
    const input = host.querySelector("input")!;
    await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(input.getAttribute("aria-invalid") === "true").toBe(testCase.invalid);
    expect(input.value).toBe(testCase.value);
    expect(
      validateAmount(testCase.value, 0, {
        balanceRaw: testCase.balanceRaw,
        maximumRaw: testCase.maximumRaw,
      }).raw,
    ).toBe(testCase.invalid ? undefined : amount);
    if (testCase.issue)
      expect(host.querySelector(".field-error")!.textContent).toBe(
        t(testCase.issue, { decimals: 0 }),
      );
  }
});
it("keeps the home route headline and navigation available", async () => {
  await act(() =>
    root.render(
      createElement(Home, {
        bundle: bundles[0]!,
        networkStatus: "checking",
        error: undefined,
        refresh: () => {},
      }),
    ),
  );
  expect(host.querySelector("main.home-page")).not.toBeNull();
  expect(host.querySelector("h1")!.textContent).toContain(
    t("home.headline_a"),
  );
  const links = [...host.querySelectorAll("a")].map(link =>
    link.getAttribute("href"),
  );
  expect(links).toContain("/app");
  expect(links).toContain("/activity");
});
it("updates the asset precision hint without changing a focused amount", async () => {
  let value = "";
  let decimals = 4;
  const render = () => root.render(createElement(AmountField, {
    label: "Amount", value, decimals, unit: "MKA",
    onChange: next => { value = next; },
  }));
  await act(() => render());
  const input = host.querySelector("input")!;
  input.focus();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1.2345");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    render();
  });
  expect(value).toBe("1.2345");
  expect(host.querySelector(".amount-field-unit small")!.textContent).toBe("Max 4 decimal places");

  decimals = 2;
  await act(() => render());
  expect(host.querySelector(".amount-field-unit small")!.textContent).toBe("Max 2 decimal places");
  expect(input.value).toBe("1.2345");
  expect(document.activeElement).toBe(input);
  await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(input.value).toBe("1.2345");
  expect(input.getAttribute("aria-invalid")).toBe("true");
});
it("clears stale validation when the amount is deliberately emptied", async () => {
  let value = "1.00000001";
  const render = () => root.render(createElement(AmountField, {
    label: "Amount", value, decimals: 7, unit: "MKA",
    onChange: next => { value = next; },
  }));
  await act(() => render());
  const input = host.querySelector("input")!;
  await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(input.getAttribute("aria-invalid")).toBe("true");

  await act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    render();
  });
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
  expect(input.hasAttribute("aria-invalid")).toBe(false);

  await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const error = host.querySelector(".field-error")!;
  expect(error.textContent).toBe(t("input.positive"));
});
it("ignores an old owner's delayed balance and never calls the parent after unmount", async () => {
  const b = bundles[0]!;
  let oldResolve!: (a: AccountState) => void, newResolve!: (a: AccountState) => void;
  const signals: AbortSignal[] = [];
  vi.mocked(api.account).mockImplementationOnce((_owner, _epoch, signal) => {
      signals.push(signal!);
      return new Promise(resolve => { oldResolve = resolve; });
    })
    .mockImplementationOnce((_owner, _epoch, signal) => {
      signals.push(signal!);
      return new Promise(resolve => { newResolve = resolve; });
    });
  const changed = vi.fn();
  const props = { bundle: b, connect: async () => {}, disconnect: () => {}, mode: "deposit" as const, onModeChange: () => {}, onAccountChange: changed };
  await act(() => root.render(createElement(Workspace, { ...props, identity: { address: "old", networkPassphrase: b.networkPassphrase } })));
  await act(() => root.render(createElement(Workspace, { ...props, identity: { address: "new", networkPassphrase: b.networkPassphrase } })));
  expect(signals[0]!.aborted).toBe(true);
  expect(signals[1]!.aborted).toBe(false);
  await act(async () => { oldResolve({ owner: "old", funded: true, tokens: [], sharesRaw: "100" } as unknown as AccountState); });
  expect(changed).not.toHaveBeenCalled();
  expect(api.account).toHaveBeenCalledTimes(2);
  await act(() => root.unmount());
  await act(async () => { newResolve({ owner: "new", funded: true, tokens: [], sharesRaw: "200" } as unknown as AccountState); });
  expect(changed).not.toHaveBeenCalled();
  // Replace the unmounted root for shared cleanup.
  root = createRoot(host);
});

it("keeps the deposit form and shows retry guidance when testnet funding is rate limited", async () => {
  const b = bundles[0]!;
  const account = {
    owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    funded: false,
    tokens: b.tokens.map(token => ({ address: token.address, balanceRaw: "10000000", trusted: false })),
    sharesRaw: "0",
  } as unknown as AccountState;
  vi.mocked(api.account).mockResolvedValue(account);
  const rateLimited = Object.assign(new MierkhatError("RateLimited", "service.rate_limited", true), { retryAfterSeconds: 30 });
  vi.mocked(api.fund).mockRejectedValue(rateLimited);

  await act(() => root.render(createElement(Workspace, {
    bundle: b,
    connect: async () => {},
    disconnect: () => {},
    mode: "deposit",
    onModeChange: () => {},
    identity: { address: account.owner, networkPassphrase: b.networkPassphrase },
  })));
  await act(async () => {});

  // Enter a deposit amount so we can prove it is preserved across the failed funding attempt.
  const amountInput = host.querySelector("input") as HTMLInputElement;
  expect(amountInput).toBeTruthy();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amountInput, "1.25");
    amountInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(amountInput.value).toBe("1.25");

  // Open wallet tools and click funding.
  const tools = host.querySelector("details.workspace-extras") as HTMLDetailsElement;
  expect(tools).toBeTruthy();
  tools.open = true;
  const fundBtn = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes(t("setup.fund"))) as HTMLButtonElement;
  expect(fundBtn).toBeTruthy();
  await act(async () => { fundBtn.click(); });

  // The typed amount must remain, the wallet/session UI must remain (no reconnect prompt),
  // and retry guidance must be shown.
  const amountInputAfter = host.querySelector("input") as HTMLInputElement;
  expect(amountInputAfter.value).toBe("1.25");
  expect(host.textContent).toContain(t("service.rate_limited"));
  expect(host.textContent).toContain(t("error.retry_after", { seconds: 30 }));
  expect(host.textContent).not.toContain(t("workspace.ready")); // no reconnect/connect panel takeover
  expect(host.textContent).not.toContain(t("wallet.connect"));

  // The funding button is still available for an in-place retry (no reconnect required).
  const fundBtnAfter = Array.from(host.querySelectorAll("button")).find(btn => btn.textContent?.includes(t("setup.fund"))) as HTMLButtonElement;
  expect(fundBtnAfter).toBeTruthy();
  expect(fundBtnAfter.disabled).toBe(false);
});

it("clears only the unsigned deposit draft and keeps saved recovery intact", async () => {
  const bundle = bundles[0]!;
  const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const hash = "ab".repeat(32);
  const key = `mierkhat.pending.testnet.${hash}`;
  localStorage.setItem(key, JSON.stringify({ hash }));
  vi.mocked(api.account).mockResolvedValue({
    owner, funded: true, sharesRaw: "0",
    tokens: bundle.tokens.map(token => ({ address: token.address, balanceRaw: "10000000", trusted: true })),
  } as unknown as AccountState);
  await act(() => root.render(createElement(Workspace, {
    bundle, connect: async () => {}, disconnect: () => {}, mode: "deposit",
    onModeChange: () => {}, identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
  })));
  const amount = host.querySelector("input")!;
  const edit = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, value);
    amount.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await edit("2.5");
  expect(amount.value).toBe("2.5");
  const clear = Array.from(host.querySelectorAll("button")).find(button => button.textContent === t("workspace.clear_draft"))!;
  await act(() => clear.click());
  expect(amount.value).toBe("");
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ hash }));
  await edit("3.0");
  expect(amount.value).toBe("3.0");
});

it("waits for a known wallet before distinguishing funding, trustlines and restoration", async () => {
  const bundle = bundles[0]!;
  const owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const base = {
    owner, funded: false, sharesRaw: "0",
    tokens: bundle.tokens.map(token => ({ address: token.address, balanceRaw: "0", trusted: false })),
  } as unknown as AccountState;
  let resolveAccount!: (account: AccountState) => void;
  vi.mocked(api.account).mockImplementationOnce(() => new Promise(resolve => { resolveAccount = resolve; }));
  await act(() => root.render(createElement(Workspace, {
    bundle, connect: async () => {}, disconnect: () => {}, mode: "exit", onModeChange: () => {},
    identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
  })));
  expect(host.textContent).toContain(t("withdrawal.checking_wallet"));
  expect(host.querySelector('a[href="#wallet-tools"]')).toBeNull();
  expect(host.querySelector("details.workspace-extras[open]")).toBeNull();
  await act(async () => { resolveAccount(base); });
  expect(host.textContent).toContain(t("withdrawal.setup_needed_funding"));
  expect(host.textContent).toContain(t("withdrawal.next_step_funding"));
  expect(host.textContent).not.toContain(t("withdrawal.next_step_trustline"));
  vi.mocked(api.account).mockResolvedValueOnce({ ...base, funded: true });
  await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("workspace.refresh")}"]`)!.click());
  expect(host.textContent).toContain(t("withdrawal.setup_needed_trustline"));
  expect(host.textContent).toContain(t("withdrawal.next_step_trustline"));
  expect(host.textContent).not.toContain(t("withdrawal.next_step_funding"));
  expect(host.textContent).toContain(t("withdrawal.next_step_restore"));
  expect(host.textContent).toContain(t("restore.maintenance"));
  expect(host.textContent).not.toContain(t("review.heading"));
});

it.each(["deposit", "exit"] as const)("shows independent faucet progress in %s without claiming delivery", async mode => {
  const bundle = bundles[0]!;
  const address = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const hash = "ab".repeat(32);
  vi.mocked(api.account).mockImplementation(async owner => ({
    owner, funded: true, sharesRaw: "0",
    tokens: bundle.tokens.map(token => ({ address: token.address, balanceRaw: "0", trusted: true })),
  } as unknown as AccountState));
  let resolveFaucet!: (value: Awaited<ReturnType<typeof api.faucet>>) => void;
  vi.mocked(api.faucet).mockImplementationOnce(() => new Promise(resolve => { resolveFaucet = resolve; }));
  const render = (owner: string) => act(() => root.render(createElement(Workspace, {
    bundle, connect: async () => {}, disconnect: () => {}, mode, onModeChange: () => {},
    identity: { address: owner, networkPassphrase: bundle.networkPassphrase },
  })));
  await render(address);
  const tools = host.querySelector<HTMLDetailsElement>("details.workspace-extras")!;
  tools.open = true;
  const request = Array.from(tools.querySelectorAll("button")).find(button => button.textContent!.includes(t("setup.faucet")))!;
  const amount = host.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
  if (mode === "deposit") await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "1.25");
    amount!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => request.click());
  expect(request.disabled).toBe(true);
  expect(tools.textContent).toContain(t("faucet.progress_requesting"));
  expect(host.querySelector<HTMLButtonElement>(`button[aria-label="${t("workspace.refresh")}"]`)!.disabled).toBe(false);
  if (mode === "exit") await render("different-owner");
  await act(async () => { resolveFaucet({ hash, amounts: [{ symbol: "USDC", amount: "54321" }] }); });
  expect(host.textContent).not.toContain("54321");
  const receipt = host.querySelector(`a[href="/receipt/${hash}"]`);
  if (mode === "exit") {
    expect(receipt).toBeNull();
    expect(host.textContent).not.toContain(t("faucet.progress_requesting"));
  } else {
    expect(receipt).toBeTruthy();
    expect(tools.textContent).toContain(t("faucet.progress_submitted"));
    expect(amount!.value).toBe("1.25");
  }
});
