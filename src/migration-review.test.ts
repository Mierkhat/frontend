import { expect, it } from "vitest";
import { isCurrentMigrationReview } from "./migration-review.js";

it("accepts only a migration review for the active account and route", () => {
  const bundle = {
      epoch: "active-epoch",
      profileHash: "active-profile",
      profile: { vault: { address: "SOURCE" } },
      migration: { destination: { address: "DESTINATION" } },
    },
    review = {
      draft: {
        epoch: bundle.epoch,
        intent: {
          owner: "GACTIVE",
          profile_hash: bundle.profileHash,
          migration: {},
        },
      },
      profileHash: bundle.profileHash,
    };

  expect(isCurrentMigrationReview(review, bundle, "GACTIVE")).toBe(true);
  expect(isCurrentMigrationReview(review, bundle, "GOTHER")).toBe(false);
  expect(
    isCurrentMigrationReview(
      review,
      { ...bundle, epoch: "different-epoch" },
      "GACTIVE",
    ),
  ).toBe(false);
  expect(
    isCurrentMigrationReview(
      review,
      { ...bundle, profileHash: "different-profile" },
      "GACTIVE",
    ),
  ).toBe(false);
  expect(
    isCurrentMigrationReview(review, { ...bundle, migration: undefined }, "GACTIVE"),
  ).toBe(false);
  expect(
    isCurrentMigrationReview(
      review,
      { ...bundle, migration: { destination: { address: "SOURCE" } } },
      "GACTIVE",
    ),
  ).toBe(false);
});
