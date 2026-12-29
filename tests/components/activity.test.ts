import { expect, it } from "vitest";
import { activityEmptyState } from "../../src/pages/Activity.js";

it("distinguishes stored activity from a filter with no matches", () => {
  expect(activityEmptyState(0, 0, "all", "all")).toBe("none");
  expect(activityEmptyState(1, 0, "terminal", "all")).toBe("filtered");
  expect(activityEmptyState(1, 1, "all", "all")).toBeUndefined();
});
