import { useEffect, useRef, useState } from "react";
import { t } from "../copy.js";
import { Busy, Identity } from "./Shared.js";
export function SubmissionRecovery({
  hash,
  saved,
  retry,
}: {
  hash: string;
  saved: boolean;
  retry?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    inFlight = useRef(false);
  useEffect(() => {
    inFlight.current = false;
    setBusy(false);
    setFailed(false);
  }, [hash]);
  async function handleRetry() {
    if (!retry || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await retry();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="notice storage-recovery" aria-live="polite">
      <p>
        {retry
          ? t(saved ? "receipt.submission_unknown" : "receipt.submission_unknown_unsaved")
          : t("receipt.hash_only_note")}
      </p>
      {retry && <p>{t("receipt.keep_open")}</p>}
      <dl className="review-facts recovery-status">
        <div>
          <dt>{t("receipt.confirmation_status")}</dt>
          <dd data-confirmation-status="unconfirmed">
            {t("receipt.confirmation_unconfirmed")}
          </dd>
        </div>
        <div>
          <dt>{t("receipt.retry_status")}</dt>
          <dd
            data-retry-status={
              !retry ? "unavailable" : busy ? "in_progress" : failed ? "failed" : "idle"
            }
            role={failed ? "alert" : "status"}
            aria-live={failed ? "assertive" : "polite"}
          >
            {!retry ? (
              t("receipt.retry_unavailable")
            ) : busy ? (
              <Busy label={t("receipt.retry_in_progress")} />
            ) : failed ? (
              t("receipt.retry_failed")
            ) : (
              t("receipt.retry_idle")
            )}
          </dd>
        </div>
      </dl>
      <Identity label={t("receipt.hash")} value={hash} />
      <a href={"/receipt/" + hash} target="_blank" rel="noreferrer">
        {t("receipt.check_public_hash")}
      </a>
      {retry && (
        <button
          type="button"
          className="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void handleRetry()}
        >
          {busy ? (
            <Busy label={t("receipt.retry_in_progress")} />
          ) : (
            t("receipt.retry_submit")
          )}
        </button>
      )}
    </section>
  );
}
