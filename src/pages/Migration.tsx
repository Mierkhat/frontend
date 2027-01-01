import { useEffect, useRef, useState } from "react";
import {
  formatAmount,
  parseAmount,
  latestLedger,
  reviewLedger,
  verifyReview,
  signExit,
  rememberPending,
  MierkhatError,
  type AccountState,
  type MigrationQuote,
  type Review,
  type RecoveryRecord,
} from "@mierkhat/sdk";
import { api, migrationBundles, reader } from "../api.js";
import { wallet } from "../wallet.js";
import { t } from "../copy.js";
import {
  Busy,
  ErrorNotice,
  Identity,
  PageHeading,
} from "../components/Shared.js";
import { SubmissionRecovery } from "../components/SubmissionRecovery.js";
import { AmountField } from "../components/AmountField.js";
import { validateAmount } from "../validation.js";
import { MigrationReviewPanel } from "../components/MigrationReview.js";
import { WatchButton } from "../components/Watches.js";
import { isCurrentMigrationQuote, isCurrentMigrationReview } from "../migration-review.js";
import {
  isMigrationReviewCurrent,
  migrationQuoteFreshness,
} from "../migration-freshness.js";
import type { WalletIdentity } from "./Workspace.js";
function validAmount(value: string, decimals: number) {
  try {
    return parseAmount(value, decimals);
  } catch {
    return "";
  }
}
export function Migration({
  identity,
  connect,
}: {
  identity?: WalletIdentity;
  connect: () => Promise<void>;
}) {
  const initial = new URLSearchParams(location.search).get("epoch");
  const [epoch, setEpoch] = useState(
      migrationBundles.find((b) => b.epoch === initial)?.epoch ??
        migrationBundles[0]?.epoch ??
        "",
    ),
    [shares, setShares] = useState(""),
    [minimum, setMinimum] = useState(""),
    [account, setAccount] = useState<AccountState>(),
    [quote, setQuote] = useState<MigrationQuote>(),
    [quoteUpdatedAt, setQuoteUpdatedAt] = useState<number>(),
    [quoteRefreshing, setQuoteRefreshing] = useState(false),
    [quoteUnavailable, setQuoteUnavailable] = useState(false),
    [now, setNow] = useState(Date.now()),
    [review, setReview] = useState<Review>(),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [signing, setSigning] = useState(false),
    [error, setError] = useState<unknown>(),
    [unsent, setUnsent] = useState<{
      hash: string;
      send: () => Promise<unknown>;
      saved: boolean;
    }>();
  const generation = useRef(0),
    abort = useRef(new AbortController()),
    prompt = useRef(false);
  const b = migrationBundles.find((b) => b.epoch === epoch),
    owner = identity?.address;
  const locked = busy || quoteRefreshing || signing || !!unsent;
  const quoteForCurrent =
    !!quote &&
    !!owner &&
    !!b &&
    identity?.networkPassphrase === b.networkPassphrase &&
    isCurrentMigrationQuote(
      quote,
      b,
      owner,
      validAmount(shares, b.shareDecimals),
    );
  const quoteFreshness = migrationQuoteFreshness(
    quoteUpdatedAt,
    now,
    quoteRefreshing,
    !quoteUnavailable && quoteForCurrent,
  );
  const quoteFresh = quoteFreshness === "current";
  const reviewCurrent = isMigrationReviewCurrent({
    review,
    quote,
    quoteUpdatedAt,
    quoteAvailable:
      !quoteUnavailable && !quoteRefreshing && quoteForCurrent,
    account,
    identity,
    bundle: b,
    sharesRaw: b ? validAmount(shares, b.shareDecimals) : "",
    minimumRaw: b?.migration
      ? validAmount(minimum, b.migration.destinationShareDecimals)
      : "",
    now,
  });
  function invalidate() {
    generation.current++;
    setQuote(undefined);
    setReview(undefined);
    setConfirmed(false);
    setError(undefined);
  }
  useEffect(() => {
    generation.current++;
    abort.current.abort();
    abort.current = new AbortController();
    setQuote(undefined);
    setQuoteUpdatedAt(undefined);
    setQuoteRefreshing(false);
    setQuoteUnavailable(false);
    setReview(undefined);
    setAccount(undefined);
    setConfirmed(false);
    setBusy(false);
    setShares("");
    setMinimum("");
    const g = generation.current;
    if (owner && b)
      void api
        .account(owner, b.epoch, abort.current.signal)
        .then((a) => {
          if (g === generation.current) setAccount(a);
        })
        .catch((e) => {
          if (g === generation.current) setError(e);
        });
    try {
      const d = JSON.parse(
        sessionStorage.getItem("mierkhat.watchReview") ?? "null",
      );
      if (
        d?.owner === owner &&
        d?.epoch === epoch &&
        d.kind === "migration" &&
        b
      ) {
        setShares(formatAmount(d.shares_raw, b.shareDecimals));
        setMinimum(
          formatAmount(d.minimum_raw, b.migration!.destinationShareDecimals),
        );
        sessionStorage.removeItem("mierkhat.watchReview");
      }
    } catch {}
    return () => {
      generation.current++;
      abort.current.abort();
    };
  }, [owner, identity?.networkPassphrase, epoch]);
  useEffect(() => {
    if (!quote || !owner || !b || !quoteForCurrent || review || busy) return;
    let active = true,
      reading = false;
    const g = generation.current;
    const raw = validAmount(shares, b.shareDecimals);
    async function refreshQuote() {
      if (reading || !raw) return;
      reading = true;
      setQuoteRefreshing(true);
      try {
        const q = await api.migrationQuote(
          owner!,
          b!.epoch,
          raw,
          50,
          abort.current.signal,
        );
        if (!active || g !== generation.current) return;
        if (!isCurrentMigrationQuote(q, b!, owner!, raw)) {
          throw new MierkhatError("QuoteMismatch", "service.unavailable");
        }
        setQuote(q);
        const updatedAt = Date.now();
        setQuoteUpdatedAt(updatedAt);
        setNow(updatedAt);
        setQuoteUnavailable(false);
      } catch (e) {
        if (active && g === generation.current) {
          setQuoteUnavailable(true);
          setError(e);
        }
      } finally {
        reading = false;
        if (active && g === generation.current) setQuoteRefreshing(false);
      }
    }
    const timer = setInterval(() => void refreshQuote(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    quote?.draft.intent.shares,
    quoteForCurrent,
    shares,
    owner,
    identity?.networkPassphrase,
    epoch,
    review,
    busy,
  ]);
  useEffect(() => {
    if (!quote) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [quote]);
  async function work(fn: () => Promise<void>) {
    if (prompt.current) return;
    const g = generation.current;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      if (g === generation.current) setError(e);
    } finally {
      if (g === generation.current) setBusy(false);
    }
  }
  function assertOwner() {
    if (!identity || !b || identity.networkPassphrase !== b.networkPassphrase)
      throw new MierkhatError("Identity", "network.wrong");
    return identity.address;
  }
  async function getQuote() {
    invalidate();
    setQuoteRefreshing(true);
    setQuoteUnavailable(false);
    await work(async () => {
      const g = generation.current;
      try {
        const owner = assertOwner(),
          raw = parseAmount(shares, b!.shareDecimals);
        const q = await api.migrationQuote(
          owner,
          b!.epoch,
          raw,
          50,
          abort.current.signal,
        );
        if (g !== generation.current) return;
        if (!isCurrentMigrationQuote(q, b!, owner, raw)) {
          throw new MierkhatError("QuoteMismatch", "service.unavailable");
        }
        setQuote(q);
        const updatedAt = Date.now();
        setQuoteUpdatedAt(updatedAt);
        setNow(updatedAt);
        setQuoteUnavailable(false);
        if (!minimum)
          setMinimum(
            formatAmount(
              q.draft.intent.migration!.min_destination_shares,
              b!.migration!.destinationShareDecimals,
            ),
          );
      } catch (e) {
        if (g === generation.current) setQuoteUnavailable(true);
        throw e;
      } finally {
        if (g === generation.current) setQuoteRefreshing(false);
      }
    });
  }
  async function prepare() {
    invalidate();
    await work(async () => {
      const owner = assertOwner(),
        g = generation.current;
      if (!quote) throw new MierkhatError("QuoteRequired", "exit.empty");
      // The fresh full-flow preflight is authoritative. Retain every reviewed
      // bound and conversion budget; changed conditions require a new quote.
      const q = quote;
      const draft = structuredClone(q.draft);
      draft.intent.migration!.min_destination_shares = parseAmount(
        minimum,
        b!.migration!.destinationShareDecimals,
      );
      const l = await latestLedger(reader);
      draft.intent.valid_before_time = (BigInt(l.timestamp) + 180n).toString();
      draft.intent.valid_before_ledger = l.sequence + 36;
      const r = await api.prepare(draft);
      verifyReview(r, draft, b!, await reviewLedger(reader, owner));
      if (g === generation.current) {
        setQuote(q);
        setReview(r);
      }
    });
  }
  async function sign() {
    if (prompt.current || !review || !b) return;
    if (!reviewCurrent) {
      setConfirmed(false);
      setError(
        new MierkhatError("ReviewOutdated", "migration.review_not_current"),
      );
      return;
    }
    prompt.current = true;
    setSigning(true);
    setError(undefined);
    const g = generation.current;
    try {
      const owner = assertOwner();
      if (!isCurrentMigrationReview(review, b, owner)) {
        setReview(undefined);
        setConfirmed(false);
        throw new MierkhatError("ReviewContext", "review.context_changed");
      }
      const attempt = await signExit(
        review,
        b,
        wallet,
        reader,
        abort.current.signal,
      );
      if (!attempt || g !== generation.current) return;
      const record: RecoveryRecord = {
        environment: "testnet",
        epoch: b.epoch,
        hash: attempt.txHash,
        intentHash: review.intentHash,
        kind: "exit",
        owner,
        createdAt: new Date().toISOString(),
      };
      const send = () => api.submit(attempt);
      let saved = false;
      try {
        saved = rememberPending(record, localStorage);
      } catch {}
      if (!saved) {
        setUnsent({ hash: attempt.txHash, send, saved: false });
        return;
      }
      try {
        await send();
        location.assign("/receipt/" + attempt.txHash);
      } catch {
        setUnsent({ hash: attempt.txHash, send, saved: true });
      }
    } catch (e) {
      setError(e);
    } finally {
      prompt.current = false;
      setSigning(false);
    }
  }
  const m = b?.migration,
    quoteTime =
      quoteUpdatedAt === undefined
        ? t("common.unknown")
        : new Date(quoteUpdatedAt).toLocaleTimeString();
  return (
    <main id="main" className="wrap standard-page tools-page migration-page">
      <PageHeading
        title={t("migration.heading")}
        intro={t("migration.intro")}
      />
      {!b || !m ? (
        <p>{t("migration.empty")}</p>
      ) : (
        <>
          <p className="fine-print">{t("migration.scope")}</p>
          <ErrorNotice error={error} />
          <label className="tool-route">
            {t("migration.route")}
            <select
              disabled={locked}
              value={epoch}
              onChange={(e) => {
                invalidate();
                setEpoch(e.target.value);
              }}
            >
              {migrationBundles.map((b) => (
                <option key={b.epoch} value={b.epoch}>
                  {b.vaultName} → {b.migration!.destinationName}
                </option>
              ))}
            </select>
          </label>
          <p className="fine-print">{t("migration.route_explanation")}</p>
          {!identity ? (
            <section className="tool-panel">
              <p>{t("migration.connect")}</p>
              <button className="button" onClick={() => void connect()}>
                {t("wallet.connect")}
              </button>
            </section>
          ) : (
            <>
              <section className="tool-panel">
                <Identity
                  label={t("migration.source")}
                  value={b.profile.vault.address}
                  link
                />
                <Identity
                  label={t("migration.destination")}
                  value={m.destination.address}
                  link
                />
                <p>
                  {t("migration.balance")}:{" "}
                  {account?.sharesRaw !== undefined
                    ? formatAmount(account.sharesRaw, b.shareDecimals) + " " + t("app.shares_unit")
                    : t("common.loading_balance")}
                </p>
                {account?.tokens.some((t) => !t.trusted) && (
                  <a className="text-link" href="/app">
                    {t("plan.setup")}
                  </a>
                )}
                {unsent ? (
                  <SubmissionRecovery
                    hash={unsent.hash}
                    saved={unsent.saved}
                    retry={async () => {
                      await unsent.send();
                      location.assign("/receipt/" + unsent.hash);
                    }}
                  />
                ) : review ? (
                  <MigrationReviewPanel
                    review={review}
                    bundle={b}
                    canSign={reviewCurrent}
                    onEdit={invalidate}
                    onSign={() => void sign()}
                    signing={signing}
                    confirmed={confirmed}
                    onConfirm={() => setConfirmed(!confirmed)}
                  />
                ) : (
                  <>
                    <AmountField label={t("migration.shares")} value={shares} decimals={b.shareDecimals}
                      unit={t("app.shares_unit")} balanceRaw={account?.sharesRaw} disabled={locked}
                      onChange={value => { invalidate(); setQuote(undefined); setShares(value); setMinimum(""); }}
                      action={<button className="text-button" disabled={locked || !account?.sharesRaw}
                        onClick={() => { invalidate(); setQuote(undefined); setShares(formatAmount(account!.sharesRaw!, b.shareDecimals)); }}>
                        {t("action.max")}</button>}
                    />
                    <button
                      className="button secondary"
                      disabled={
                        locked ||
                        !!validateAmount(shares, b.shareDecimals, { balanceRaw: account?.sharesRaw }).issue ||
                        !account?.funded ||
                        account.tokens.some((t) => !t.trusted)
                      }
                      onClick={() => void getQuote()}
                    >
                      {t("migration.quote")}
                    </button>
                    {quoteForCurrent && quote && (
                      <div className="migration-quote">
                        <dl className="tool-facts">
                          <div>
                            <dt>{t("migration.expected")}</dt>
                            <dd>
                              {formatAmount(
                                quote.destinationSharesRaw,
                                m.destinationShareDecimals,
                              ) + " " + t("app.shares_unit")}
                            </dd>
                          </div>
                          <div>
                            <dt>{t("migration.remainder")}</dt>
                            <dd>
                              {account?.sharesRaw &&
                              BigInt(account.sharesRaw) >=
                                BigInt(quote.draft.intent.shares)
                                ? formatAmount(
                                    (
                                      BigInt(account.sharesRaw) -
                                      BigInt(quote.draft.intent.shares)
                                    ).toString(),
                                    b.shareDecimals,
                                  ) + " " + t("app.shares_unit")
                                : t("common.unknown")}
                            </dd>
                          </div>
                        </dl>
                        <p className="migration-freshness" role="status">
                          {quoteFreshness === "refreshing"
                            ? t("migration.quote_refreshing", {
                                time: quoteTime,
                              })
                            : quoteFreshness === "unavailable"
                              ? t("migration.quote_unavailable", {
                                  time: quoteTime,
                                })
                              : t("migration.quote_current", {
                                  time: quoteTime,
                                })}
                        </p>
                        <AmountField label={t("migration.minimum")} value={minimum} decimals={m.destinationShareDecimals}
                          unit={t("app.shares_unit")} maximumRaw={quote.destinationSharesRaw} disabled={locked}
                          onChange={value => { invalidate(); setMinimum(value); }} />
                        <p>{t("migration.refund_note")}</p>
                        <details>
                          <summary>{t("migration.deposit")}</summary>
                          {quote.depositedRaw.map((v, i) => {
                            const token = b.tokens.find(
                              (t) =>
                                t.address === m.destination_assets[i]!.asset,
                            )!;
                            return (
                              <p key={token.address}>
                                {formatAmount(v, token.decimals)} {token.symbol}
                              </p>
                            );
                          })}
                          <h3>{t("migration.refund")}</h3>
                          <dl className="tool-facts migration-refunds">
                            {quote.refundsRaw.map((v, i) => {
                              const token = b.tokens.find(
                                (t) => t.address === quote.refundAssets[i],
                              )!;
                              return (
                                <div key={token.address}>
                                  <dt>
                                    {t("migration.refund_token", {
                                      token: token.symbol,
                                    })}
                                  </dt>
                                  <dd>
                                    {formatAmount(v, token.decimals)}{" "}
                                    {token.symbol}
                                  </dd>
                                </div>
                              );
                            })}
                          </dl>
                        </details>
                        <div className="tool-actions">
                          <button
                            className="button"
                            disabled={
                              locked ||
                              !quoteFresh ||
                              !!validateAmount(minimum, m.destinationShareDecimals, {
                                maximumRaw: quote.destinationSharesRaw,
                              }).issue
                            }
                            onClick={() => void prepare()}
                          >
                            {t("migration.review")}
                          </button>
                          <WatchButton
                            owner={identity.address}
                            bundle={b}
                            shares={quote.draft.intent.shares}
                            minimum={validAmount(
                              minimum,
                              m.destinationShareDecimals,
                            )}
                            kind="migration"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
                {busy && <Busy label={t("migration.quote")} />}
              </section>
            </>
          )}
        </>
      )}
    </main>
  );
}
