import type { MigrationQuote } from "@mierkhat/sdk";

type ReviewBinding = {
  draft: {
    epoch: string;
    intent: { owner: string; profile_hash: string; migration?: unknown };
  };
  profileHash: string;
};

type RouteBinding = {
  epoch: string;
  environment: string;
  guard: string;
  profileHash: string;
  profile: { network_id: string; vault: { address: string } };
  migration?: { destination: { address: string } };
};

export function isDistinctMigrationRoute(
  bundle: Pick<RouteBinding, "profile" | "migration">,
): boolean {
  return (
    !!bundle.migration &&
    bundle.profile.vault.address !== bundle.migration.destination.address
  );
}

export function isCurrentMigrationQuote(
  quote: MigrationQuote,
  bundle: RouteBinding,
  owner: string,
  sharesRaw: string,
): boolean {
  const { draft } = quote,
    intent = draft.intent;

  return (
    isDistinctMigrationRoute(bundle) &&
    draft.epoch === bundle.epoch &&
    draft.environment === bundle.environment &&
    intent.owner === owner &&
    intent.recipient === owner &&
    intent.network_id === bundle.profile.network_id &&
    intent.guard === bundle.guard &&
    intent.profile_hash === bundle.profileHash &&
    intent.shares === sharesRaw &&
    !!intent.migration
  );
}

export function isCurrentMigrationReview(
  review: ReviewBinding,
  bundle: RouteBinding,
  owner: string,
): boolean {
  return (
    isDistinctMigrationRoute(bundle) &&
    !!review.draft.intent.migration &&
    review.draft.epoch === bundle.epoch &&
    review.draft.intent.profile_hash === bundle.profileHash &&
    review.profileHash === bundle.profileHash &&
    review.draft.intent.owner === owner
  );
}
