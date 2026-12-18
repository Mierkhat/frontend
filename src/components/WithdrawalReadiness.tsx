import { useEffect, useId, useRef, useState } from "react";
import {
  formatAmount,
  type DeploymentBundle,
  type WithdrawalReadiness as Result,
} from "@mierkhat/sdk";
import { api } from "../api.js";
import { t } from "../copy.js";
import { Busy, ErrorNotice } from "./Shared.js";
import { WatchButton } from "./Watches.js";
export function WithdrawalReadiness({
  owner,
  bundle,
  onUse,
  autoCheck = false,
}: {
  owner: string;
  bundle: DeploymentBundle;
  onUse?: (shares: string) => void;
  autoCheck?: boolean;
}) {
  const [result, setResult] = useState<Result>(),
    [busy, setBusy] = useState(false),
    [announcement, setAnnouncement] = useState(""),
    [error, setError] = useState<unknown>();
  const generation = useRef(0), checking = useRef(false);
  const announcementId = useId(), resultId = useId();
  useEffect(() => {
    generation.current++;
    checking.current = false;
    setResult(undefined);
    setAnnouncement("");
    setError(undefined);
    setBusy(false);
    if (autoCheck) void check();
    return () => {
      generation.current++;
    };
  }, [owner, bundle.epoch]);
  async function check() {
    if (checking.current) return;
    checking.current = true;
    const g = ++generation.current;
    setBusy(true);
    setAnnouncement("");
    setError(undefined);
    try {
      const r = await api.readiness(owner, bundle.epoch);
      if (g === generation.current) {
        setResult(r);
        // One bounded summary for the finished check only. Amounts, the
        // account and watch details stay in the result for the user to
        // inspect when they choose; nothing here asks for a signature.
        const summary = t(("readiness." + r.status) as "readiness.full");
        const detail =
          r.status === "unknown"
            ? t("readiness.unavailable")
            : r.status === "blocked"
              ? t("readiness.no_candidate")
              : r.status === "setup"
                ? t(
                    r.reason === "AccountUnfunded"
                      ? "readiness.unfunded"
                      : "readiness.trust",
                  )
                : "";
        setAnnouncement(detail ? summary + " " + detail : summary);
      }
    } catch (e) {
      if (g === generation.current) {
        // ErrorNotice already alerts once; do not announce it twice.
        setError(e);
        setResult(undefined);
      }
    } finally {
      if (g === generation.current) {
        checking.current = false;
        setBusy(false);
      }
    }
  }
  const token = bundle.tokens.find(
    (t) => t.address === bundle.profile.settlement,
  )!;
  return (
    <section className="withdrawal-readiness tool-panel" aria-busy={busy}>
      <h2>{t("readiness.heading")}</h2>
      <p>{t("readiness.coverage")}</p>
      <button
        className="button secondary small"
        aria-disabled={busy || undefined}
        aria-describedby={announcementId}
        aria-controls={result ? resultId : undefined}
        onClick={() => void check()}
      >
        {t(result ? "readiness.refresh" : "readiness.check")}
      </button>
      {busy && <Busy label={t("readiness.check")} announce={false} />}
      <div
        id={announcementId}
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </div>
      <ErrorNotice error={error} />
      {result && (
        <div className="readiness-result" id={resultId}>
          <h3>{t(("readiness." + result.status) as "readiness.full")}</h3>
          {result.observedLedger > 0 && (
            <small>
              {t("readiness.checked", { ledger: result.observedLedger })}
            </small>
          )}
          {result.holdingsRaw !== undefined && (
            <p>
              {t("readiness.holding")}:{" "}
              {formatAmount(result.holdingsRaw, bundle.shareDecimals)}
            </p>
          )}
          {result.testedSharesRaw && (
            <>
              <dl className="tool-facts">
                <div>
                  <dt>{t("readiness.tested")}</dt>
                  <dd>
                    {formatAmount(result.testedSharesRaw, bundle.shareDecimals)}
                  </dd>
                </div>
                <div>
                  <dt>{t("readiness.estimate")}</dt>
                  <dd>
                    {formatAmount(result.estimatedReceiveRaw!, token.decimals)}{" "}
                    {token.symbol}
                  </dd>
                </div>
                <div>
                  <dt>{t("readiness.fee")}</dt>
                  <dd>{formatAmount(result.feeMaximumStroops!, 7)} XLM</dd>
                </div>
              </dl>
              {onUse ? (
                <button
                  className="text-button"
                  onClick={() => onUse(result.testedSharesRaw!)}
                >
                  {t("readiness.open")}
                </button>
              ) : (
                <a
                  className="text-link"
                  href={"/app?epoch=" + encodeURIComponent(bundle.epoch)}
                >
                  {t("readiness.open")}
                </a>
              )}
              <WatchButton
                owner={owner}
                bundle={bundle}
                shares={result.testedSharesRaw}
                minimum={result.minimumReceiveRaw!}
                kind="exit"
              />
            </>
          )}
          {result.status === "setup" && (
            <p>
              {t(
                result.reason === "AccountUnfunded"
                  ? "readiness.unfunded"
                  : "readiness.trust",
              )}
            </p>
          )}
          {result.status === "blocked" && <p>{t("readiness.no_candidate")}</p>}
          {result.status === "unknown" && <p>{t("readiness.unavailable")}</p>}
          <p className="fine-print">{t("readiness.note")}</p>
        </div>
      )}
    </section>
  );
}
