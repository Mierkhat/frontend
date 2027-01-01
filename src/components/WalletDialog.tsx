import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, LoaderCircle, RefreshCw, Wallet, X } from "lucide-react";
import { getFreighterAvailability } from "../wallet.js";
import { t } from "../copy.js";
import { ErrorNotice, errorMessage, icon } from "./Shared.js";
export function WalletDialog({
  connecting,
  error,
  onSelect,
  onClose,
}: {
  connecting: boolean;
  error: unknown;
  onSelect: () => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    closeButton = useRef<HTMLButtonElement>(null),
    opener = useRef<HTMLElement | null>(
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
    ),
    generation = useRef(0),
    closed = useRef(false);
  const [availability, setAvailability] = useState<
    "checking" | "available" | "missing" | "unavailable"
  >("checking");
  const [announcement, setAnnouncement] = useState("");
  function dismiss() {
    // The selector is going away: never let a detection answer that lands after
    // the dismissal update a dialog the person has already closed.
    closed.current = true;
    generation.current++;
    onClose();
  }
  async function detect() {
    const current = ++generation.current;
    setAvailability("checking");
    const result = await getFreighterAvailability();
    if (!closed.current && current === generation.current)
      setAvailability(result);
  }
  useEffect(() => {
    const element = dialog.current!;
    closed.current = false;
    element.showModal();
    void detect();
    return () => {
      closed.current = true;
      generation.current++;
      element.close();
      if (opener.current?.isConnected) opener.current.focus();
    };
  }, []);
  useEffect(() => {
    if (closed.current) return;
    setAnnouncement(
      error
        ? errorMessage(error)
        : connecting
          ? t("wallet.connecting")
          : availability === "available"
            ? t("wallet.available")
            : availability === "missing"
              ? t("wallet.missing")
              : availability === "unavailable"
                ? t("wallet.detection_failed")
                : "",
    );
  }, [error, connecting, availability]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const active = document.activeElement;
    const disabled =
      active instanceof HTMLElement &&
      "disabled" in active &&
      Boolean((active as HTMLButtonElement).disabled);
    if (!active || !element.contains(active) || disabled)
      closeButton.current?.focus({ preventScroll: true });
  }, [availability, connecting]);
  return (
    <dialog
      ref={dialog}
      className="wallet-dialog"
      aria-labelledby="wallet-dialog-title"
      aria-describedby="wallet-dialog-description"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            dismiss();
        }
      }}
    >
      <div className="wallet-dialog-heading">
        <span className="wallet-dialog-icon">
          <Wallet size={26} strokeWidth={1.4} aria-hidden="true" />
        </span>
        <button
          ref={closeButton}
          className="dialog-close"
          autoFocus
          aria-label={t("wallet.close")}
          onClick={dismiss}
        >
          <X {...icon} />
        </button>
      </div>
      <h2 id="wallet-dialog-title">{t("wallet.choose")}</h2>
      <p id="wallet-dialog-description">{t("wallet.choose_intro")}</p>
      <p
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </p>
      <ErrorNotice error={error} announce={false} />
      {availability === "missing" ? (
        <a
          className="wallet-option"
          href="https://www.freighter.app/"
          target="_blank"
          rel="noreferrer"
        >
          <span className="wallet-option-icon">
            <Wallet {...icon} />
          </span>
          <span>
            <strong>{t("wallet.freighter")}</strong>
            <small>{t("wallet.missing")}</small>
          </span>
          <ArrowUpRight {...icon} />
        </a>
      ) : (
        <button
          className="wallet-option"
          disabled={availability !== "available" || connecting}
          onClick={() => void onSelect()}
        >
          <span className="wallet-option-icon">
            <Wallet {...icon} />
          </span>
          <span>
            <strong>{t("wallet.freighter")}</strong>
            <small>
              {t(
                availability === "checking"
                  ? "wallet.detecting"
                  : availability === "unavailable"
                    ? "wallet.detection_failed"
                    : connecting
                      ? "wallet.connecting"
                      : "wallet.available",
              )}
            </small>
          </span>
          {connecting || availability === "checking" ? (
            <LoaderCircle {...icon} className="wallet-spinner" />
          ) : (
            <ArrowUpRight {...icon} />
          )}
        </button>
      )}
      <div className="wallet-dialog-status">
        {connecting ? (
          <>
            <span className="wallet-progress">
              <LoaderCircle {...icon} />
              {t("wallet.connecting")}
            </span>
            <p>{t("wallet.connecting_note")}</p>
          </>
        ) : availability === "unavailable" ? (
          <button className="text-button" onClick={() => void detect()}>
            <RefreshCw {...icon} />
            {t("wallet.check_again")}
          </button>
        ) : null}
      </div>
      <p className="wallet-dialog-note">{t("wallet.supported")}</p>
    </dialog>
  );
}
