import type {
  AccountState,
  DeploymentBundle,
  MigrationQuote,
  Review,
} from "@mierkhat/sdk";
import { isDistinctMigrationRoute } from "./migration-review.js";

export const MIGRATION_FRESHNESS_MS = 20_000;

export type MigrationQuoteFreshness = "current" | "refreshing" | "unavailable";

function sameAmounts(left: string[], right: string[]) {
  return (
    left.length === right.length &&
    left.every((amount, index) => amount === right[index])
  );
}

export function isMigrationQuoteFresh(
  updatedAt: number | undefined,
  now: number,
) {
  if (updatedAt === undefined) return false;
  const age = now - updatedAt;
  return age >= 0 && age <= MIGRATION_FRESHNESS_MS;
}

export function migrationQuoteFreshness(
  updatedAt: number | undefined,
  now: number,
  refreshing: boolean,
  available: boolean,
): MigrationQuoteFreshness {
  if (refreshing) return "refreshing";
  return available && isMigrationQuoteFresh(updatedAt, now)
    ? "current"
    : "unavailable";
}

export function isMigrationReviewCurrent({
  review,
  quote,
  quoteUpdatedAt,
  quoteAvailable,
  account,
  identity,
  bundle,
  sharesRaw,
  minimumRaw,
  now,
}: {
  review: Review | undefined;
  quote: MigrationQuote | undefined;
  quoteUpdatedAt: number | undefined;
  quoteAvailable: boolean;
  account: AccountState | undefined;
  identity:
    | { address: string; networkPassphrase: string }
    | undefined;
  bundle: DeploymentBundle | undefined;
  sharesRaw: string;
  minimumRaw: string;
  now: number;
}) {
  if (
    !review ||
    !quote ||
    !account ||
    !identity ||
    !bundle ||
    !isDistinctMigrationRoute(bundle)
  )
    return false;

  const reviewDraft = review.draft,
    quoteDraft = quote.draft,
    intent = reviewDraft.intent,
    quoteIntent = quoteDraft.intent,
    reviewMigration = intent.migration;

  if (
    !isMigrationQuoteFresh(quoteUpdatedAt, now) ||
    !quoteAvailable ||
    !Number.isFinite(Number(review.preparedTime)) ||
    !isMigrationQuoteFresh(Number(review.preparedTime) * 1000, now) ||
    identity.networkPassphrase !== bundle.networkPassphrase ||
    account.owner !== identity.address ||
    !account.funded ||
    account.sharesRaw === undefined ||
    account.tokens.some((token) => !token.trusted) ||
    reviewDraft.environment !== bundle.environment ||
    quoteDraft.environment !== bundle.environment ||
    reviewDraft.epoch !== bundle.epoch ||
    quoteDraft.epoch !== bundle.epoch ||
    intent.owner !== identity.address ||
    intent.recipient !== identity.address ||
    quoteIntent.owner !== identity.address ||
    intent.network_id !== bundle.profile.network_id ||
    quoteIntent.network_id !== bundle.profile.network_id ||
    intent.guard !== bundle.guard ||
    intent.profile_hash !== bundle.profileHash ||
    review.profileHash !== bundle.profileHash ||
    quoteIntent.profile_hash !== bundle.profileHash ||
    intent.shares !== sharesRaw ||
    quoteIntent.shares !== sharesRaw ||
    intent.min_receive !== quoteIntent.min_receive ||
    !sameAmounts(intent.min_withdraw, quoteIntent.min_withdraw) ||
    !sameAmounts(intent.min_swap, quoteIntent.min_swap) ||
    !reviewMigration ||
    !quoteIntent.migration ||
    !sameAmounts(
      reviewMigration.convert_inputs,
      quoteIntent.migration.convert_inputs,
    ) ||
    !sameAmounts(
      reviewMigration.min_deposit,
      quoteIntent.migration.min_deposit,
    ) ||
    reviewMigration.min_destination_shares !== minimumRaw
  ) {
    return false;
  }

  return true;
}
