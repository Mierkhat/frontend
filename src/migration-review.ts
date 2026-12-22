type ReviewBinding = {
  draft: {
    epoch: string;
    intent: { owner: string; profile_hash: string; migration?: unknown };
  };
  profileHash: string;
};

type RouteBinding = {
  epoch: string;
  profileHash: string;
  profile: { vault: { address: string } };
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
