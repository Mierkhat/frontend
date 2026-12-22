import { useEffect, useState, useRef, useId, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Menu,
  Monitor,
  Moon,
  Sun,
  X,
  LoaderCircle,
  CircleAlert,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import { MierkhatError } from "@mierkhat/sdk";
import { t, type CopyKey } from "../copy.js";
export const icon = {
  size: 19,
  strokeWidth: 1.6,
  "aria-hidden": true as const,
};
export const shorten = (s: string) => s.slice(0, 7) + "…" + s.slice(-7);
export function errorMessage(error: unknown): string {
  const key =
    error instanceof MierkhatError ? error.copyKey : "service.unavailable";
  try {
    return t(key as CopyKey, { decimals: 7 });
  } catch {
    return t("service.unavailable");
  }
}
export function ErrorNotice({
  error,
  focusRequest = 0,
  announce = true,
}: {
  error: unknown;
  focusRequest?: number;
  announce?: boolean;
}) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusRequest || !notice.current) return;
    notice.current.focus({ preventScroll: true });
    notice.current.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [focusRequest]);
  if (!error) return null;
  const retryAfterSeconds =
    error instanceof MierkhatError &&
    error.retryable &&
    "retryAfterSeconds" in error &&
    typeof error.retryAfterSeconds === "number" &&
    Number.isSafeInteger(error.retryAfterSeconds) &&
    error.retryAfterSeconds > 0
      ? error.retryAfterSeconds
      : undefined;
  const message = errorMessage(error);
  return (
    <div
      className="notice error"
      role={announce ? "alert" : undefined}
      ref={notice}
      tabIndex={-1}
    >
      <CircleAlert {...icon} />
      <div>
        <p>{message}</p>
        {retryAfterSeconds !== undefined && (
          <p>{t("error.retry_after", { seconds: retryAfterSeconds })}</p>
        )}
        {error instanceof MierkhatError && (
          <small>{t("error.code", { code: error.code })}</small>
        )}
      </div>
    </div>
  );
}
export function Busy({ label }: { label?: string } = {}) {
  return (
    <span className="busy" role="status">
      <LoaderCircle {...icon} />
      {label ?? t("common.checking")}
    </span>
  );
}
export function WrongNetworkNotice({
  required,
  onRecheck,
}: {
  required: string;
  onRecheck: () => void;
}) {
  return (
    <div className="notice error wrong-network-notice" role="alert">
      <CircleAlert {...icon} />
      <div>
        <p>{t("network.wrong")}</p>
        <small>
          {t("network.label")}: {required}
        </small>
      </div>
      <button className="text-button" onClick={onRecheck}>
        <RefreshCw {...icon} />
        {t("network.recheck")}
      </button>
    </div>
  );
}
export function TestnetScope() {
  return (
    <p className="testnet-scope">
      {t("scope.testnet")} {t("scope.vaults")}{" "}
      <a href="/help#testnet">{t("scope.details")}</a>
    </p>
  );
}
export function Identity({
  label,
  value,
  link = false,
}: {
  label: string;
  value: string;
  link?: boolean;
}) {
  const [copyState, setCopyState] = useState<{
    status: "idle" | "copied" | "failed";
    count: number;
  }>({ status: "idle", count: 0 });
  useEffect(() => {
    setCopyState({ status: "idle", count: 0 });
  }, [label, value]);
  const copied = copyState.status === "copied";
  const contextLabel = label.trim();
  const displayValue = value.length > 16 ? shorten(value) : value;
  const announcement =
    copyState.status === "copied"
      ? t(
          copyState.count % 2 === 0
            ? "details.copied_again_announcement"
            : "details.copied_announcement",
          {
            label: contextLabel || t("common.identity"),
            value: displayValue,
          },
        )
      : copyState.status === "failed"
        ? contextLabel
          ? t("details.copy_failed_labeled", { label: contextLabel })
          : t("details.copy_failed")
        : "";
  return (
    <div className="identity">
      <span>{label}</span>
      <code>{value}</code>
      <div className="identity-tools">
        <button
          type="button"
          className="text-button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopyState((prev) => ({
                status: "copied",
                count: prev.status === "copied" ? prev.count + 1 : 1,
              }));
            } catch {
              setCopyState((prev) => ({
                status: "failed",
                count: prev.status === "failed" ? prev.count + 1 : 1,
              }));
            }
          }}
          aria-label={
            contextLabel
              ? t("details.copy_labeled", { label: contextLabel })
              : t("app.copy_identity")
          }
        >
          {copied ? <Check {...icon} /> : <Copy {...icon} />}
          <span>{t(copied ? "details.copied" : "details.copy")}</span>
        </button>
        <span
          className="sr-only"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {announcement}
        </span>
        {link && (
          <a
            className="text-button"
            href={"https://stellar.expert/explorer/testnet/contract/" + value}
            target="_blank"
            rel="noreferrer"
          >
            {t("common.view")}
            <ExternalLink {...icon} />
          </a>
        )}
      </div>
    </div>
  );
}
export function ThemeMenu() {
  const [choice, setChoice] = useState(() => {
    try {
      const v = localStorage.getItem("mierkhat.theme");
      return v === "dark" || v === "light" ? v : "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    let media: MediaQueryList | undefined;
    try {
      if (typeof matchMedia === "function") {
        media = matchMedia("(prefers-color-scheme: dark)") ?? undefined;
      }
    } catch {
      media = undefined;
    }
    const update = () => {
      const theme =
        choice === "system" ? (media?.matches ? "dark" : "light") : choice;
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.colorScheme = theme;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", theme === "dark" ? "#000000" : "#DEDEDE");
    };
    update();
    media?.addEventListener?.("change", update);
    try {
      localStorage.setItem("mierkhat.theme", choice);
    } catch {}
    return () => media?.removeEventListener?.("change", update);
  }, [choice]);
  const [open, setOpen] = useState(false),
    wrapper = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    menuId = useId();
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      ?.focus();
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const I = choice === "dark" ? Moon : choice === "light" ? Sun : Monitor;
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div className="theme-control" ref={wrapper}>
      <button
        type="button"
        ref={trigger}
        className="theme-trigger"
        aria-label={t("theme.label")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <I {...icon} />
        <span>
          {t(
            choice === "dark"
              ? "theme.dark"
              : choice === "light"
                ? "theme.light"
                : "theme.system",
          )}
        </span>
        <ChevronDown {...icon} />
      </button>
      {open && (
        <div
          className="theme-options"
          ref={panel}
          id={menuId}
          role="menu"
          aria-label={t("theme.label")}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close();
              return;
            }
            if (e.key === "Tab") {
              setOpen(false);
              return;
            }
            const options = Array.from(
                panel.current?.querySelectorAll<HTMLButtonElement>(
                  '[role="menuitemradio"]',
                ) ?? [],
              ),
              index = options.findIndex((el) => el === e.target);
            const next =
              e.key === "ArrowDown"
                ? (index + 1) % options.length
                : e.key === "ArrowUp"
                  ? (index + options.length - 1) % options.length
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? options.length - 1
                      : undefined;
            if (next !== undefined) {
              e.preventDefault();
              options[next]?.focus();
            }
          }}
        >
          {(["light", "dark", "system"] as const).map((value) => {
            const Icon =
              value === "light" ? Sun : value === "dark" ? Moon : Monitor;
            return (
              <button
                type="button"
                key={value}
                role="menuitemradio"
                aria-checked={choice === value}
                tabIndex={choice === value ? 0 : -1}
                onClick={() => {
                  setChoice(value);
                  close();
                }}
              >
                <Icon {...icon} />
                <span>
                  {t(
                    value === "light"
                      ? "theme.light"
                      : value === "dark"
                        ? "theme.dark"
                        : "theme.system",
                  )}
                </span>
                {choice === value && <Check {...icon} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
export function Header({ currentPath = "/" }: { currentPath?: string }) {
  const [open, setOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null),
    toggle = useRef<HTMLButtonElement>(null),
    navigationId = useId();
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    };
    const outside = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);
  return (
    <>
      <a className="skip" href="#main">
        {t("nav.skip")}
      </a>
      <header className="site-header" ref={headerRef}>
        <a href="/" aria-label={t("nav.home")} className="brand">
          <img
            className="logo-light"
            src="/brand/mierkhat-logo-light.svg"
            alt={t("brand.alt")}
          />
          <img
            className="logo-dark"
            src="/brand/mierkhat-logo-dark.svg"
            alt={t("brand.alt")}
          />
        </a>
        <button
          type="button"
          ref={toggle}
          className="nav-toggle"
          aria-label={t(open ? "nav.close" : "nav.menu")}
          aria-expanded={open}
          aria-controls={navigationId}
          onClick={() => setOpen(!open)}
        >
          {open ? <X {...icon} /> : <Menu {...icon} />}
        </button>
        <nav
          id={navigationId}
          className={open ? "nav open" : "nav"}
          aria-label={t("app.window_menu")}
        >
          <a
            href="/withdrawals"
            aria-current={currentPath === "/withdrawals" ? "page" : undefined}
          >
            {t("nav.withdrawals")}
          </a>
          <a
            href="/migrate"
            aria-current={currentPath === "/migrate" ? "page" : undefined}
          >
            {t("nav.migrate")}
          </a>
          <a
            href="/alerts"
            aria-current={currentPath === "/alerts" ? "page" : undefined}
          >
            {t("nav.alerts")}
          </a>
          <a href="/#conditions" onClick={() => setOpen(false)}>
            {t("nav.conditions")}
          </a>
          <a
            href="/activity"
            aria-current={currentPath === "/activity" ? "page" : undefined}
          >
            {t("nav.activity")}
          </a>
          <ThemeMenu />
          {currentPath === "/app" ? (
            <span className="nav-current" aria-current="page">
              <Check {...icon} />
              {t("nav.workspace")}
            </span>
          ) : (
            <a className="button small" href="/app">
              {t("home.open")}
              <ArrowUpRight {...icon} />
            </a>
          )}
        </nav>
      </header>
    </>
  );
}
export function Footer() {
  return (
    <footer className="site-footer">
      <a href="/" className="footer-brand">
        <img src="/brand/mierkhat-mark-light.svg" alt={t("brand.alt")} />
        <span>{t("footer.note")}</span>
      </a>
      <div>
        <a href="/help">{t("nav.help")}</a>
        <a href="/contracts">{t("nav.contracts")}</a>
        <span>{t("footer.network")}</span>
      </div>
    </footer>
  );
}
export function PageHeading({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
      {children}
    </div>
  );
}
