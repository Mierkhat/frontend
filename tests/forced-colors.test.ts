import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("defines forced-colors boundaries and focus states", () => {
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  expect(css).toContain("@media (forced-colors: active)");
  expect(css).toContain("outline: 3px solid Highlight");
  expect(css).toContain("border: 3px solid Highlight");
});
