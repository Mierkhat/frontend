import { expect, it } from "vitest";
import type {
  AccountState,
  ExitDraft,
  ExitIntent,
  MigrationQuote,
  Review,
} from "@mierkhat/sdk";
import { migrationBundles } from "./api.js";
import {
  isMigrationQuoteFresh,
  isMigrationReviewCurrent,
  migrationQuoteFreshness,
} from "./migration-freshness.js";

const now = 1_000_000;

function currentContext() {
  const bundle = migrationBundles[0]!,
    owner = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    identity = { address: owner, networkPassphrase: bundle.networkPassphrase },
    account: AccountState = {
      owner,
      funded: true,
      sharesRaw: "100",
      tokens: [],
      ledger: 1,
    },
    quoteIntent: ExitIntent = {
      schema: 1,
      intent_id: "1".repeat(64),
      valid_before_time: String(now / 1000 + 60),
      valid_before_ledger: 50,
      owner,
      recipient: owner,
      network_id: bundle.profile.network_id,
      guard: bundle.guard,
      profile_hash: bundle.profileHash,
      shares: "10",
      min_withdraw: [],
      min_swap: [],
      min_receive: "0",
      migration: {
        convert_inputs: [],
        min_deposit: [],
        min_destination_shares: "4",
      },
    },
    quoteDraft: ExitDraft = {
      intent: quoteIntent,
      revision: 1,
      environment: bundle.environment,
      epoch: bundle.epoch,
    },
    quote: MigrationQuote = {
      draft: quoteDraft,
      review: { draft: quoteDraft, profileHash: bundle.profileHash, preparedTime: String(now / 1000) } as Review,
      settlementRaw: "0",
      destinationSharesRaw: "6",
      depositedRaw: [],
      refundAssets: [],
      refundsRaw: [],
    },
    review: Review = {
      draft: {
        ...quoteDraft,
        intent: {
          ...quoteIntent,
          migration: {
            ...quoteIntent.migration!,
            min_destination_shares: "5",
          },
        },
      },
      profileHash: bundle.profileHash,
      preparedTime: String(now / 1000),
    } as Review;

  return {
    review,
    quote,
    quoteUpdatedAt: now - 10_000,
    quoteAvailable: true,
    account,
    identity,
    bundle,
    sharesRaw: "10",
    minimumRaw: "5",
    now,
  };
}

it("allows signing only for the fresh review on the active account and route", () => {
  const current = currentContext();
  expect(isMigrationReviewCurrent(current)).toBe(true);

  expect(
    isMigrationReviewCurrent({
      ...current,
      identity: { ...current.identity, address: "GDIFFERENT" },
    }),
  ).toBe(false);
  expect(
    isMigrationReviewCurrent({
      ...current,
      bundle: { ...current.bundle, epoch: "changed-route" },
    }),
  ).toBe(false);
  expect(
    isMigrationReviewCurrent({
      ...current,
      bundle: {
        ...current.bundle,
        migration: {
          ...current.bundle.migration!,
          destination: {
            ...current.bundle.migration!.destination,
            address: current.bundle.profile.vault.address,
          },
        },
      },
    }),
  ).toBe(false);
});

it("blocks unavailable quotes and expires quotes and reviews against a fixed clock", () => {
  const current = currentContext();
  expect(
    isMigrationReviewCurrent({ ...current, quoteAvailable: false }),
  ).toBe(false);
  expect(isMigrationQuoteFresh(now - 20_000, now)).toBe(true);
  expect(isMigrationQuoteFresh(now - 20_001, now)).toBe(false);
  expect(
    migrationQuoteFreshness(current.quoteUpdatedAt, now, true, true),
  ).toBe("refreshing");
  expect(
    migrationQuoteFreshness(current.quoteUpdatedAt, now, false, false),
  ).toBe("unavailable");
  expect(
    migrationQuoteFreshness(current.quoteUpdatedAt, now, false, true),
  ).toBe("current");
  expect(
    isMigrationReviewCurrent({
      ...current,
      quoteUpdatedAt: now - 20_001,
    }),
  ).toBe(false);
  expect(
    isMigrationReviewCurrent({
      ...current,
      review: {
        ...current.review,
        preparedTime: String((now - 20_001) / 1000),
      },
    }),
  ).toBe(false);
});
