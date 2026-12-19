import { expect, it } from "vitest";
import type { MigrationQuote } from "@mierkhat/sdk";
import {
  isCurrentMigrationQuote,
  isCurrentMigrationReview,
} from "./migration-review.js";

it("accepts only a migration review for the active account and route", () => {
  const bundle = {
      epoch: "active-epoch",
      environment: "testnet",
      guard: "active-guard",
      profileHash: "active-profile",
      profile: {
        network_id: "active-network",
        vault: { address: "SOURCE" },
      },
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

it("accepts only a quote for the exact amount, owner, and active route", () => {
  const bundle = {
      epoch: "active-epoch",
      environment: "testnet",
      guard: "active-guard",
      profileHash: "active-profile",
      profile: {
        network_id: "active-network",
        vault: { address: "SOURCE" },
      },
      migration: { destination: { address: "DESTINATION" } },
    },
    quote = {
      draft: {
        epoch: bundle.epoch,
        environment: bundle.environment,
        intent: {
          owner: "GACTIVE",
          recipient: "GACTIVE",
          network_id: bundle.profile.network_id,
          guard: bundle.guard,
          profile_hash: bundle.profileHash,
          shares: "100",
          migration: {},
        },
      },
    } as MigrationQuote;

  expect(isCurrentMigrationQuote(quote, bundle, "GACTIVE", "100")).toBe(true);
  expect(isCurrentMigrationQuote(quote, bundle, "GOTHER", "100")).toBe(false);
  expect(isCurrentMigrationQuote(quote, bundle, "GACTIVE", "101")).toBe(false);
  expect(
    isCurrentMigrationQuote(
      quote,
      { ...bundle, epoch: "different-epoch" },
      "GACTIVE",
      "100",
    ),
  ).toBe(false);
  expect(
    isCurrentMigrationQuote(
      quote,
      { ...bundle, profileHash: "different-profile" },
      "GACTIVE",
      "100",
    ),
  ).toBe(false);
});
