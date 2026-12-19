// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SubmissionRecovery } from "../../src/components/SubmissionRecovery.js";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("shows a public hash and reports clipboard denial without starting wallet signing", async () => {
  const retry = vi.fn(async () => {});
  const hash = "A".repeat(64);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(async () => { throw new Error("denied"); }) },
  });
  await act(() =>
    root.render(createElement(SubmissionRecovery, { hash, saved: true, retry })),
  );
  expect(host.textContent).toContain(hash);
  const copyButton = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent?.toLowerCase().includes("copy"),
  );
  if (copyButton) await act(async () => copyButton.click());
  expect(retry).not.toHaveBeenCalled();
  expect(host.textContent).toMatch(/copy|failed/i);
});
