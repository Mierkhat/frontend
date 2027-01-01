import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Share2,
} from "lucide-react";
import {
  formatAmount,
  hashSchema,
  readPendingRecords,
  rememberPending,
  rememberObservation,
  type DeploymentBundle,
  type Observation,
  type RecoveryRecord,
} from "@mierkhat/sdk";
import { api, knownDeployments } from "../api.js";
import { t, type CopyKey } from "../copy.js";
import {
  completedTrustline,
  depositReturnHref,
} from "../depositReturn.js";
import {
  Busy,
  ErrorNotice,
  Identity,
  PageHeading,
  icon,
  shorten,
} from "../components/Shared.js";
function readActivityRecords(): {
  items: RecoveryRecord[];
  storageAvailable: boolean;
} {
  try {
    return {
      items: readPendingRecords(localStorage),
      storageAvailable: true,
    };
  } catch {
    return {
      items: [],
      storageAvailable: false,
    };
  }
}

export function isActivityStorageKey(key: string | null): boolean {
  return key === null || /^mierkhat\.(pending|terminal)\./.test(key);
}

export type ReceiptVerificationKind =
  | "decoded"
  | "confirmed_no_metadata"
  | "unconfirmed";

export function classifyReceiptVerification(
  observation: Observation | undefined,
  hasVerifiedReceipt: boolean,
): ReceiptVerificationKind {
  if (observation?.state === "succeeded" && hasVerifiedReceipt) {
    return "decoded";
  }
  if (
    observation?.state === "succeeded" ||
    observation?.state === "failed" ||
    observation?.rawStatus === "SUCCESS_AWAITING_RECEIPT"
  ) {
    return "confirmed_no_metadata";
  }
  return "unconfirmed";
}

function isTerminalObservation(observation: Observation | undefined): boolean {
  return observation?.state === "succeeded" || observation?.state === "failed";
}
export const RECEIPT_EXPORT_FORMAT = "mierkhat.receipt.v1";
function exportReceipt(receipt: NonNullable<Observation["receipt"]>) {
  const copy: Record<string, unknown> = {};
  for (const key of [
    "intentId",
    "intentHash",
    "profileHash",
    "owner",
    "sharesSpent",
    "received",
    "withdrawn",
    "swappedOut",
    "ledger",
    "timestamp",
  ] as const) {
    const value = receipt[key];
    if (value !== undefined) copy[key] = Array.isArray(value) ? [...value] : value;
  }
  if (receipt.migration) {
    const migration: Record<string, unknown> = {};
    for (const key of [
      "destination",
      "destinationShares",
      "deposited",
      "converted",
      "refundAssets",
      "refunds",
    ] as const) {
      const value = receipt.migration[key];
      if (value !== undefined)
        migration[key] = Array.isArray(value) ? [...value] : value;
    }
    copy.migration = migration;
  }
  return copy;
}
function exportObservation(observation: Observation) {
  const copy: Record<string, unknown> = {};
  for (const key of [
    "state",
    "hash",
    "ledger",
    "actualFee",
    "provider",
    "observedAt",
    "rawStatus",
  ] as const) {
    const value = observation[key];
    if (value !== undefined) copy[key] = value;
  }
  if (observation.receipt) copy.receipt = exportReceipt(observation.receipt);
  return copy;
}
export function receiptExport(
  hash: string,
  bundle: DeploymentBundle,
  observation: Observation,
) {
  return {
    format: RECEIPT_EXPORT_FORMAT,
    network: bundle.networkPassphrase,
    guard: bundle.guard,
    profileHash: bundle.profileHash,
    transaction: hash,
    observation: exportObservation(observation),
  };
}

export function normalizeActivityHash(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  return hashSchema.safeParse(normalized).success ? normalized : undefined;
}

export function activityEmptyState(
  itemCount: number,
  filteredCount: number,
  filter: string,
  kindFilter: string,
): "none" | "filtered" | undefined {
  if (!itemCount) return "none";
  if (!filteredCount && (filter !== "all" || kindFilter !== "all")) {
    return "filtered";
  }
  return undefined;
}

export function Activity() {
  const [history, setHistory] = useState(readActivityRecords),
    [filter, setFilter] = useState("all"),
    [kindFilter, setKindFilter] = useState("all"),
    [hash, setHash] = useState(""),
    [invalid, setInvalid] = useState(false),
    [copyFeedback, setCopyFeedback] = useState<{
      hash: string;
      ok: boolean;
    }>();
  const items = history.items;
  useEffect(() => {
    const refresh = () => setHistory(readActivityRecords());
    const timer = setInterval(refresh, 3000);
    const onStorage = (event: StorageEvent) => {
      if (isActivityStorageKey(event.key)) refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearInterval(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  async function copyHash(targetHash: string) {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(targetHash);
      setCopyFeedback({ hash: targetHash, ok: true });
    } catch {
      setCopyFeedback({ hash: targetHash, ok: false });
    }
  }
  const filtered = items.filter(
    (r) =>
      (filter === "all" || (filter === "pending" ? !r.terminal : !!r.terminal)) &&
      (kindFilter === "all" || (r.kind ?? "unknown") === kindFilter),
  );
  const emptyState = activityEmptyState(items.length, filtered.length, filter, kindFilter);
  return (
    <main id="main" className="wrap standard-page">
      <PageHeading title={t("activity.heading")} intro={t("activity.scope")} />
      <form
        className="hash-search"
        onSubmit={(e) => {
          e.preventDefault();
          const h = normalizeActivityHash(hash);
          if (!h) {
            setInvalid(true);
            return;
          }
          location.assign("/receipt/" + h);
        }}
      >
        <div>
          <label htmlFor="lookup-hash">{t("activity.lookup")}</label>
          <p>{t("activity.lookup_note")}</p>
        </div>
        <div className="search-control">
          <Search {...icon} />
          <input
            id="lookup-hash"
            autoComplete="off"
            value={hash}
            onChange={(e) => {
              setHash(e.target.value);
              setInvalid(false);
            }}
            aria-label={t("activity.hash_label")}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "lookup-error" : undefined}
          />
          <button className="button" type="submit">
            {t("activity.track")}
            <ArrowUpRight {...icon} />
          </button>
        </div>
        {invalid && (
          <p id="lookup-error" role="alert" className="field-error">
            {t("input.hash_required")}
          </p>
        )}
      </form>
      <div className="activity-controls">
        <h2>{t("nav.activity")}</h2>
        <label>
          <span className="sr-only">{t("activity.filter")}</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">{t("activity.all")}</option>
            <option value="pending">{t("activity.unresolved")}</option>
            <option value="terminal">{t("activity.terminal")}</option>
          </select>
        </label>
        <label>
          <span className="sr-only">Transaction kind</span>
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="all">All kinds</option>
            <option value="exit">Withdrawals</option>
            <option value="migration">Migrations</option>
            <option value="setup">Setup</option>
            <option value="unknown">Unknown kind</option>
          </select>
        </label>
      </div>
      {copyFeedback && (
        <p
          className={
            copyFeedback.ok
              ? "fine-print activity-copy-status"
              : "field-error activity-copy-status"
          }
          role={copyFeedback.ok ? "status" : "alert"}
          aria-live={copyFeedback.ok ? "polite" : "assertive"}
        >
          {t(
            copyFeedback.ok
              ? "activity.hash_copied"
              : "activity.hash_copy_failed",
            { hash: shorten(copyFeedback.hash) },
          )}
        </p>
      )}
      <div className="activity-list">
        {!history.storageAvailable ? (
          <div className="empty-state activity-storage-unavailable">
            <Clock size={32} strokeWidth={1.2} aria-hidden="true" />
            <h3>{t("activity.storage_unavailable")}</h3>
            <p>{t("activity.storage_unavailable_note")}</p>
          </div>
        ) : filtered.length ? (
          filtered.map((r) => (
            <div key={r.hash} className="activity-row">
              <a href={"/receipt/" + r.hash} className="activity-link">
                <span
                  className={"activity-icon " + (r.terminal ? "terminal" : "")}
                >
                  {r.state === "succeeded" ? (
                    <Check {...icon} />
                  ) : (
                    <Clock {...icon} />
                  )}
                </span>
                <div className="activity-meta">
                  <strong>
                    {r.kind
                      ? t(("activity.kind_" + r.kind) as CopyKey)
                      : t("receipt.hash")}
                  </strong>
                  <code>{shorten(r.hash)}</code>
                </div>
                <div className="activity-state">
                  <span>
                    {t(
                      ("activity." +
                        (r.state ?? "recorded") +
                        "_state") as CopyKey,
                    )}
                  </span>
                  <small>{new Date(r.createdAt).toLocaleString()}</small>
                </div>
                <ArrowUpRight {...icon} />
              </a>
              <button
                type="button"
                className="text-button activity-copy"
                aria-label={t("activity.copy_hash", { hash: shorten(r.hash) })}
                onClick={() => void copyHash(r.hash)}
              >
                {copyFeedback?.hash === r.hash && copyFeedback.ok ? (
                  <Check {...icon} />
                ) : (
                  <Copy {...icon} />
                )}
                <span>
                  {t(
                    copyFeedback?.hash === r.hash && copyFeedback.ok
                      ? "details.copied"
                      : "details.copy",
                  )}
                </span>
              </button>
            </div>
          ))
        ) : (
          <div className="empty-state">
            {emptyState === "filtered" ? (
              <>
                <Search size={32} strokeWidth={1.2} aria-hidden="true" />
                <h3>{t("activity.filtered_empty")}</h3>
                <p>{t("activity.filtered_empty_note")}</p>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    setFilter("all");
                    setKindFilter("all");
                  }}
                >
                  {t("activity.clear_filters")}
                </button>
              </>
            ) : (
              <>
                <Clock size={32} strokeWidth={1.2} aria-hidden="true" />
                <h3>{t("activity.empty")}</h3>
                <a className="text-link" href="/app">
                  {t("home.open")}
                  <ArrowUpRight {...icon} />
                </a>
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
export function ReceiptNext({
  hash,
  success,
  failed,
  recordKind,
  withdrawalReceipt,
}: {
  hash: string;
  success: boolean;
  failed: boolean;
  recordKind: string | undefined;
  withdrawalReceipt: boolean;
}) {
  const returnToDeposit = completedTrustline(recordKind, success);
  return (
    <div className="receipt-next">
      <p>
        {t(returnToDeposit ? "receipt.deposit_return_note" : "receipt.resume_note")}
      </p>
      {returnToDeposit ? (
        <a
          className="button"
          href={depositReturnHref(hash)}
          data-testid="deposit-return"
        >
          {t("receipt.return_deposit")}
          <ArrowUpRight {...icon} />
        </a>
      ) : (
        (success || failed) && (
          <a className="button" href="/app">
            {t(withdrawalReceipt ? "withdrawal.another" : "action.another")}
            <ArrowUpRight {...icon} />
          </a>
        )
      )}
    </div>
  );
}
export function ReceiptPage({
  hash,
  bundle: initialBundle,
  autoRefreshIntervalMs = 3000,
}: {
  hash: string;
  bundle: DeploymentBundle;
  autoRefreshIntervalMs?: number;
}) {
  const [observation, setObservation] = useState<Observation>(),
    [checking, setChecking] = useState(true),
    [saved, setSaved] = useState(true),
    [copied, setCopied] = useState(false),
    [autoRefresh, setAutoRefresh] = useState(true),
    [error, setError] = useState<unknown>(),
    inFlight = useRef(false),
    statusAbort = useRef<AbortController | undefined>(undefined),
    terminalRef = useRef(false),
    mountedRef = useRef(true);
  const valid = hashSchema.safeParse(hash).success;
  const [record] = useState<RecoveryRecord>(
    () =>
      readActivityRecords().items.find((r) => r.hash === hash) ?? {
        environment: "testnet",
        epoch: initialBundle.epoch,
        hash,
        intentHash: "",
        createdAt: new Date().toISOString(),
      },
  );
  const bundle =
    knownDeployments.find(
      (b) => b.profileHash === observation?.receipt?.profileHash,
    ) ??
    knownDeployments.find(
      (b) => b.epoch === record.epoch && b.environment === record.environment,
    ) ??
    initialBundle;
  const terminal = isTerminalObservation(observation);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      statusAbort.current?.abort();
      statusAbort.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (!valid) return;
    terminalRef.current = false;
    try {
      setSaved(rememberPending(record, localStorage));
    } catch {
      setSaved(false);
    }
  }, [hash, valid, record]);
  const fetchStatus = useCallback(async (): Promise<Observation | undefined> => {
    if (!valid || inFlight.current) return undefined;
    inFlight.current = true;
    const abort = new AbortController();
    statusAbort.current = abort;
    setChecking(true);
    setError(undefined);
    try {
      const o = await api.status(hash, undefined, abort.signal);
      if (!mountedRef.current || abort.signal.aborted) return undefined;
      let resolved: Observation = o;
      setObservation((prior) => {
        resolved = isTerminalObservation(prior) ? prior! : o;
        return resolved;
      });
      if (isTerminalObservation(resolved)) {
        terminalRef.current = true;
      }
      try {
        rememberObservation(record, resolved, localStorage);
      } catch {}
      return resolved;
    } catch (e) {
      if (mountedRef.current && !abort.signal.aborted) {
        setError(e);
      }
      return undefined;
    } finally {
      if (statusAbort.current === abort) statusAbort.current = undefined;
      inFlight.current = false;
      if (mountedRef.current) {
        setChecking(false);
      }
    }
  }, [hash, valid, record]);
  useEffect(() => {
    if (!valid || !autoRefresh || terminal) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (cancelled || terminalRef.current) return;
      if (!inFlight.current) {
        const latest = await fetchStatus();
        if (cancelled || terminalRef.current || isTerminalObservation(latest)) {
          return;
        }
      }
      if (!cancelled && !terminalRef.current) {
        timer = setTimeout(() => {
          void poll();
        }, autoRefreshIntervalMs);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [valid, autoRefresh, terminal, fetchStatus, autoRefreshIntervalMs]);
  async function refresh() {
    await fetchStatus();
  }
  if (!valid)
    return (
      <main id="main" className="wrap standard-page">
        <h1>{t("app.invalid_hash")}</h1>
        <a className="button" href="/activity">
          {t("nav.activity")}
        </a>
      </main>
    );
  const success = observation?.state === "succeeded",
    failed = observation?.state === "failed",
    receipt =
      observation?.receipt?.profileHash === bundle.profileHash
        ? observation.receipt
        : undefined,
    confirmed = success || failed,
    publicLedger =
      confirmed
        ? receipt?.ledger ?? observation?.ledger
        : undefined,
    publicTimestamp =
      confirmed && receipt?.timestamp
        ? new Date(Number(receipt.timestamp) * 1000)
        : undefined,
    verification = classifyReceiptVerification(observation, Boolean(receipt)),
    verificationCopyKey: CopyKey =
      verification === "decoded"
        ? "receipt.verification_decoded"
        : verification === "confirmed_no_metadata"
          ? "receipt.verification_confirmed_no_metadata"
          : "receipt.verification_unconfirmed",
    token = bundle.tokens.find((t) => t.address === bundle.profile.settlement)!;
  function download() {
    if (!observation) return;
    const data = receiptExport(hash, bundle, observation);
    const u = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      ),
      a = document.createElement("a");
    a.href = u;
    a.download = "mierkhat-" + hash + ".json";
    a.click();
    URL.revokeObjectURL(u);
  }
  return (
    <main id="main" className="wrap receipt-page">
      <a className="text-link" href="/activity">
        {t("nav.activity")}
        <ArrowUpRight {...icon} />
      </a>
      <div
        className={
          "receipt-status " + (success ? "success" : failed ? "failed" : "")
        }
      >
        <span className="receipt-symbol">
          {success ? (
            <Check size={40} strokeWidth={1.3} aria-hidden="true" />
          ) : (
            <Clock size={40} strokeWidth={1.3} aria-hidden="true" />
          )}
        </span>
        <p className="kicker">{t("home.network")}</p>
        <h1>
          {t(
            success && receipt && !receipt.migration
              ? "withdrawal.confirmed"
              : !success && !failed && record.kind === "exit"
                ? "withdrawal.pending"
                : success
                  ? "receipt.setup_success"
                  : failed
                    ? "failure.heading"
                    : "receipt.waiting",
          )}
        </h1>
        <p>
          {t(
            success && receipt && !receipt.migration
              ? "withdrawal.confirmed_body"
              : success
                ? receipt
                  ? "success.heading"
                  : "receipt.no_guard"
                : failed
                  ? "failure.body"
                  : observation?.rawStatus === "SUCCESS_AWAITING_RECEIPT"
                    ? "receipt.awaiting_metadata"
                    : observation?.state === "unknown"
                      ? "pending.unknown"
                      : observation?.state === "pending" &&
                          record.kind === "exit"
                        ? "withdrawal.pending_body"
                        : "pending.body",
          )}
        </p>
      </div>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {observation
          ? t(("activity." + observation.state + "_state") as CopyKey)
          : t("receipt.checking_service")}
      </p>
      {receipt && (
        <section className="receipt-outcome">
          <div>
            <span>{t("success.spent")}</span>
            <strong>
              {formatAmount(receipt.sharesSpent, bundle.shareDecimals)}
              <small>{t("app.shares_unit")}</small>
            </strong>
          </div>
          <span className="outcome-check">
            <ShieldCheck size={32} aria-hidden="true" />
          </span>
          <div>
            <span>
              {t(receipt.migration ? "migration.received" : "success.received")}
            </span>
            <strong>
              {receipt.migration && bundle.migration
                ? formatAmount(
                    receipt.migration.destinationShares,
                    bundle.migration.destinationShareDecimals,
                  )
                : formatAmount(receipt.received, token.decimals)}
              <small>
                {receipt.migration ? t("app.shares_unit") : token.symbol}
              </small>
            </strong>
          </div>
        </section>
      )}
      <ErrorNotice error={error} />
      <section className="receipt-paper">
        <Identity label={t("receipt.hash")} value={hash} />
        <dl className="review-facts">
          <div>
            <dt>{t("common.status")}</dt>
            <dd>
              {observation
                ? t(("activity." + observation.state + "_state") as CopyKey)
                : t("receipt.checking_service")}
            </dd>
          </div>
          <div>
            <dt>{t("receipt.verification_label")}</dt>
            <dd data-verification={verification}>{t(verificationCopyKey)}</dd>
          </div>
          {publicLedger !== undefined && (
            <div>
              <dt>{t("receipt.public_ledger")}</dt>
              <dd data-public-ledger={publicLedger}>{publicLedger}</dd>
            </div>
          )}
          {publicTimestamp &&
            Number.isFinite(publicTimestamp.getTime()) && (
              <div>
                <dt>{t("receipt.public_timestamp")}</dt>
                <dd data-public-timestamp={receipt?.timestamp}>
                  {publicTimestamp.toLocaleString()}
                </dd>
              </div>
            )}
          {observation?.actualFee && (
            <div>
              <dt>{t("fee.actual")}</dt>
              <dd>{formatAmount(observation.actualFee, 7)} XLM</dd>
            </div>
          )}
          {observation?.observedAt && (
            <div>
              <dt>{t("app.last_observation")}</dt>
              <dd>{new Date(observation.observedAt).toLocaleString()}</dd>
            </div>
          )}
        </dl>
        {receipt && (
          <>
            <Identity label={t("action.recipient")} value={receipt.owner} />
            <Identity
              label={t("contracts.profile")}
              value={receipt.profileHash}
            />
          </>
        )}
        <p className="fine-print">
          {t(saved ? "receipt.saved" : "pending.storage_unavailable")}
        </p>
        {!terminal && (
          <p className="fine-print" data-recovery-mode="hash-only">
            {t("receipt.hash_only_note")}
          </p>
        )}
        <p className="fine-print" role="status" aria-live="polite">
          {t(
            terminal
              ? "receipt.auto_refresh_stopped"
              : autoRefresh
                ? "receipt.auto_refresh_active"
                : "receipt.auto_refresh_paused",
          )}
        </p>
        <div className="action-buttons">
          <button
            type="button"
            className="button secondary"
            onClick={() => void refresh()}
            disabled={checking}
          >
            {checking ? (
              <Busy />
            ) : (
              <>
                <RefreshCw {...icon} />
                {t("pending.check")}
              </>
            )}
          </button>
          {!terminal && (
            <button
              type="button"
              className="text-button"
              aria-pressed={!autoRefresh}
              onClick={() => setAutoRefresh((active) => !active)}
            >
              {autoRefresh ? <Pause {...icon} /> : <Play {...icon} />}
              {t(
                autoRefresh
                  ? "receipt.pause_refresh"
                  : "receipt.resume_refresh",
              )}
            </button>
          )}
          <button
            className="text-button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(location.href);
                setCopied(true);
              } catch {}
            }}
          >
            <Share2 {...icon} />
            {t(copied ? "common.copied" : "receipt.share")}
          </button>
          <a
            className="text-button"
            href={"https://stellar.expert/explorer/testnet/tx/" + hash}
            target="_blank"
            rel="noreferrer"
          >
            {t("receipt.original")}
            <ExternalLink {...icon} />
          </a>
          {observation && (
            <button className="text-button" onClick={download}>
              <Download {...icon} />
              {t("receipt.download")}
            </button>
          )}
        </div>
      </section>
      <ReceiptNext
        hash={hash}
        success={success}
        failed={failed}
        recordKind={record.kind}
        withdrawalReceipt={!!receipt && !receipt.migration}
      />
    </main>
  );
}
