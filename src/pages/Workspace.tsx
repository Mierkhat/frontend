import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  ChevronLeft,
  Layers,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import {
  ExitController,
  createExitDraft,
  formatAmount,
  hashSchema,
  parseAmount,
  rawAmount,
  latestLedger,
  reviewLedger,
  loadDeployment,
  verifyReview,
  signSetup,
  verifySetup,
  verifySetupSigned,
  rememberPending,
  readPendingRecords,
  MierkhatError,
  type AccountState,
  type DeploymentBundle,
  type ExitQuote,
  type Review,
  type SetupDraft,
  type SetupReview,
  type RecoveryRecord,
} from "@mierkhat/sdk";
import { api, reader } from "../api.js";
import { wallet } from "../wallet.js";
import { t } from "../copy.js";
import {
  Busy,
  ErrorNotice,
  Identity,
  icon,
  shorten,
  TestnetScope,
} from "../components/Shared.js";
import { AmountField } from "../components/AmountField.js";
import { validateAmount } from "../validation.js";
import { SubmissionRecovery } from "../components/SubmissionRecovery.js";
import { ReviewPanel, SetupPanel } from "../components/Review.js";
import { WithdrawalReadiness } from "../components/WithdrawalReadiness.js";
import { WatchButton } from "../components/Watches.js";
import { RedemptionOutput } from "../components/RedemptionOutput.js";
import { WithdrawalProgress } from "../components/WithdrawalProgress.js";
import { WithdrawalConfirmation } from "../components/WithdrawalConfirmation.js";
import { SettlementBreakdown } from "../components/SettlementBreakdown.js";
import { WithdrawalQuoteUnits } from "../components/WithdrawalQuoteUnits.js";
import { minimumAfterQuote, sharePreset, remainingPosition } from "../withdrawal.js";
import { hasUnsavedUnsignedWithdrawal } from "../draftGuard.js";
import { useDraftGuard } from "../useDraftGuard.js";
const EXIT_QUOTE_FRESHNESS_MS = 20_000;
function isExitQuoteFresh(timestamp: string, now: number) {
  const quotedAt = Number(timestamp) * 1000;
  return (
    Number.isFinite(quotedAt) &&
    now - quotedAt <= EXIT_QUOTE_FRESHNESS_MS
  );
}
export interface WalletIdentity {
  address: string;
  networkPassphrase: string;
}
export function Workspace({
  bundle,
  identity,
  connect,
  disconnect,
  mode,
  onModeChange,
  selection,
  onLockChange,
  positionSelected = true,
  initialAccount,
  onAccountChange,
  freshAccountToken,
}: {
  bundle: DeploymentBundle;
  identity?: WalletIdentity;
  connect: () => Promise<void>;
  disconnect: () => void;
  mode: "exit" | "deposit";
  onModeChange: (mode: "exit" | "deposit") => void;
  selection?: ReactNode;
  onLockChange?: (locked: boolean) => void;
  positionSelected?: boolean;
  initialAccount?: AccountState;
  onAccountChange?: (account: AccountState, bundle: DeploymentBundle) => void;
  freshAccountToken?: string;
}) {
  const editorId = useId();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const screen = useRef<HTMLDivElement>(null);
  const focusScreen = useRef(false);
  function navigate(next: 0 | 1 | 2 | 3) {
    focusScreen.current = true;
    setStep(next);
  }
  useEffect(() => {
    if (!focusScreen.current) return;
    const heading = screen.current?.querySelector<HTMLHeadingElement>("h2");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: "instant" });
    focusScreen.current = false;
  }, [step]);
  const [account, setAccount] = useState<AccountState | undefined>(
      initialAccount,
    ),
    [shares, setShares] = useState(""),
    [sizeMode, setSizeMode] = useState<"shares" | "target">("shares"),
    [target, setTarget] = useState(""),
    [amounts, setAmounts] = useState<string[]>(
      bundle.profile.assets.map(() => ""),
    ),
    [minimum, setMinimum] = useState(""),
    [minimumEdited, setMinimumEdited] = useState(false),
    [movement, setMovement] = useState("50"),
    [quote, setQuote] = useState<ExitQuote>(),
    [quoteClock, setQuoteClock] = useState(Date.now()),
    [review, setReview] = useState<Review>(),
    [setup, setSetup] = useState<SetupReview>(),
    [busy, setBusy] = useState(false),
    [signing, setSigning] = useState(false),
    [error, setError] = useState<unknown>(),
    [errorFocusRequest, setErrorFocusRequest] = useState(0),
    [withdrawalStage, setWithdrawalStage] = useState<
      "refreshing" | "preparing"
    >("preparing"),
    [confirmed, setConfirmed] = useState(false),
    [unsent, setUnsent] = useState<{
      hash: string;
      send: () => Promise<unknown>;
      record: RecoveryRecord;
      saved: boolean;
    }>(),
    [balanceLoading, setBalanceLoading] = useState(false),
    [balanceError, setBalanceError] = useState<unknown>();
  const balanceGeneration = useRef(0),
    balanceAbort = useRef<AbortController | undefined>(undefined),
    balanceRequest = useRef<
      | {
          owner: string;
          epoch: string;
          requestId: symbol;
          promise: Promise<AccountState | undefined>;
        }
      | undefined
    >(undefined);
  const busyRef = useRef(false),
    workId = useRef(0);
  const watched = useRef<{ sharesRaw: string; minimumRaw: string } | undefined>(
    undefined,
  );
  const generation = useRef(0),
    controller = useRef(new ExitController()),
    prompt = useRef(false);
  const allowReceiptNavigation = useDraftGuard(
    hasUnsavedUnsignedWithdrawal({
      mode,
      shares,
      target,
      minimum,
      minimumEdited,
      quote,
      review,
      setup,
      unsent,
      signing,
    }),
  );
  useEffect(() => {
    onLockChange?.(busy || signing || !!unsent);
  }, [busy, signing, unsent, onLockChange]);
  const owner = identity?.address,
    networkPassphrase = identity?.networkPassphrase,
    wrongNetwork =
      !!identity && networkPassphrase !== bundle.networkPassphrase,
    identityKey = `${owner ?? ""}\0${networkPassphrase ?? ""}`,
    previousIdentity = useRef(identityKey),
    settlement = bundle.tokens.find(
      (t) => t.address === bundle.profile.settlement,
    )!,
    minimumRaw = validateAmount(minimum, settlement.decimals).raw,
    minimumUnreachable =
      !!quote &&
      minimumRaw !== undefined &&
      BigInt(minimumRaw) > BigInt(quote.receiveRaw),
    quoteFresh = !!quote && isExitQuoteFresh(quote.timestamp, quoteClock),
    quoteAge = quote
      ? Number.isFinite(Number(quote.timestamp))
        ? `${Math.max(
            0,
            Math.floor(quoteClock / 1000 - Number(quote.timestamp)),
          )}s`
        : t("common.unknown")
      : "";
  const balanceContext = useRef({ owner, epoch: bundle.epoch });
  balanceContext.current = { owner, epoch: bundle.epoch };
  useEffect(() => {
    if (!quote) return;
    const updateClock = () => setQuoteClock(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, [quote]);
  const refresh = useCallback(async () => {
    if (!owner || wrongNetwork) return undefined;
    const pending = balanceRequest.current;
    if (pending?.owner === owner && pending.epoch === bundle.epoch)
      return pending.promise;
    const g = balanceGeneration.current;
    const abort = new AbortController();
    balanceAbort.current = abort;
    setBalanceLoading(true);
    const requestId = Symbol(),
      request = Promise.resolve().then(async () => {
        try {
          const result = await api.account(owner, bundle.epoch, abort.signal);
          if (g !== balanceGeneration.current || abort.signal.aborted) return undefined;
          if (result.owner !== owner)
            throw new MierkhatError("AccountOwner", "service.unavailable");
          setAccount(result);
          setBalanceError(undefined);
          onAccountChange?.(result, bundle);
          return result;
        } catch (e) {
          if (g === balanceGeneration.current) setBalanceError(e);
          return undefined;
        } finally {
          if (balanceAbort.current === abort) balanceAbort.current = undefined;
          if (balanceRequest.current?.requestId === requestId)
            balanceRequest.current = undefined;
          if (g === balanceGeneration.current) setBalanceLoading(false);
        }
      });
    balanceRequest.current = {
      owner,
      epoch: bundle.epoch,
      requestId,
      promise: request,
    };
    return request;
  }, [owner, wrongNetwork, bundle.epoch, onAccountChange]);
  useEffect(() => {
    setAccount(
      !wrongNetwork && initialAccount?.owner === owner
        ? initialAccount
        : undefined,
    );
    setBalanceError(undefined);
    setBalanceLoading(false);
    void refresh();
    const timer = setInterval(() => {
      if (!busyRef.current && !prompt.current) void refresh();
    }, 15000);
    return () => {
      clearInterval(timer);
      balanceGeneration.current++;
      balanceAbort.current?.abort();
      balanceAbort.current = undefined;
      balanceRequest.current = undefined;
      generation.current++;
      controller.current.invalidate();
    };
  }, [refresh, wrongNetwork]);
  useEffect(() => {
    if (previousIdentity.current === identityKey) return;
    previousIdentity.current = identityKey;
    workId.current++;
    busyRef.current = false;
    setBusy(false);
    invalidate();
  }, [identityKey]);
  useEffect(() => {
    if (!freshAccountToken) return;
    balanceGeneration.current++;
    balanceAbort.current?.abort();
    balanceAbort.current = undefined;
    balanceRequest.current = undefined;
    generation.current++;
    controller.current.invalidate();
    setAccount(undefined);
    setBalanceError(undefined);
    setReview(undefined);
    setSetup(undefined);
    setConfirmed(false);
    setError(undefined);
    setStep(0);
    try {
      sessionStorage.removeItem("mierkhat.watchReview");
    } catch {}
    void refresh();
  }, [freshAccountToken, refresh]);
  useEffect(() => {
    try {
      const records = readPendingRecords(localStorage);
      const pending = records.find(
        (r) => !r.terminal && !!r.kind && (!r.owner || r.owner === owner),
      );
      if (pending) {
        allowReceiptNavigation();
        location.replace("/receipt/" + pending.hash);
      }
    } catch {}
  }, [allowReceiptNavigation]);
  useEffect(() => {
    try {
      const d = JSON.parse(
        sessionStorage.getItem("mierkhat.watchReview") ?? "null",
      );
      if (
        d?.owner === owner &&
        d?.epoch === bundle.epoch &&
        d.kind === "exit"
      ) {
        setShares(formatAmount(d.shares_raw, bundle.shareDecimals));
        rawAmount(d.minimum_raw);
        watched.current = {
          sharesRaw: d.shares_raw,
          minimumRaw: d.minimum_raw,
        };
        setMinimum(formatAmount(d.minimum_raw, settlement.decimals));
        setMinimumEdited(true);
        setStep(1);
        if ([10, 50, 100].includes(d.movement_bps))
          setMovement(String(d.movement_bps));
        sessionStorage.removeItem("mierkhat.watchReview");
      }
    } catch {}
  }, [owner, bundle.epoch]);
  function invalidate() {
    generation.current++;
    controller.current.invalidate();
    setReview(undefined);
    setSetup(undefined);
    setConfirmed(false);
    setError(undefined);
  }

  function resetQuoteState() {
    setQuote(undefined);
    setMinimumEdited(false);
    watched.current = undefined;
  }
  async function useAvailableShares() {
    const context = balanceContext.current,
      latest = await refresh();
    if (
      !latest ||
      latest.owner !== context.owner ||
      balanceContext.current.owner !== context.owner ||
      balanceContext.current.epoch !== context.epoch
    )
      return;
    if (latest.sharesRaw === undefined) {
      setBalanceError(
        new MierkhatError("ShareBalance", "service.unavailable"),
      );
      return;
    }
    invalidate();
    setQuote(undefined);
    watched.current = undefined;
    setShares(formatAmount(latest.sharesRaw, bundle.shareDecimals));
  }
  function changeMode(v: "exit" | "deposit") {
    invalidate();
    onModeChange(v);
    resetQuoteState();
    setStep(0);
  }
  function clearDraft() {
    if (unsent || prompt.current || busyRef.current || balanceLoading || review || setup) return;
    invalidate();
    if (mode === "deposit") {
      setAmounts(bundle.profile.assets.map(() => ""));
      return;
    }
    resetQuoteState();
    setShares("");
    setTarget("");
    setMinimum("");
  }
  async function work(fn: () => Promise<void>) {
    if (prompt.current) return;
    const id = ++workId.current;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      if (id === workId.current) {
        setError(e);
        setErrorFocusRequest((request) => request + 1);
      }
    } finally {
      if (id === workId.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }
  const [fundCooldownSeconds, setFundCooldownSeconds] = useState<number>();
  async function fundTestnetXlm() {
    setFundCooldownSeconds(undefined);
    await work(async () => {
      try {
        await api.fund(assertAccount());
        await refresh();
      } catch (e) {
        // Keep the draft inputs and wallet session intact on funding errors
        // (including rate-limit cooldowns) so the user can retry in place.
        if (
          e instanceof MierkhatError &&
          e.copyKey === "service.rate_limited" &&
          "retryAfterSeconds" in e &&
          typeof e.retryAfterSeconds === "number" &&
          Number.isSafeInteger(e.retryAfterSeconds) &&
          e.retryAfterSeconds > 0
        ) {
          setFundCooldownSeconds(e.retryAfterSeconds);
        }
        throw e;
      }
    });
  }
  function assertAccount(): string {
    if (!identity || identity.networkPassphrase !== bundle.networkPassphrase)
      throw new MierkhatError("Identity", "network.wrong");
    return identity.address;
  }
  async function prepareTrust() {
    await work(async () => {
      const owner = assertAccount(),
        draft: SetupDraft = {
          kind: "trustlines",
          owner,
          amountsRaw: [],
          minimumsRaw: [],
          trustAssets: account!.tokens
            .filter((t) => !t.trusted)
            .map((t) => t.address),
        },
        g = ++generation.current;
      const r = await api.setupPrepare(draft, bundle.epoch);
      verifySetup(r, draft, bundle, await reviewLedger(reader, owner));
      if (g === generation.current) {
        setSetup(r);
        setConfirmed(false);
      }
    });
  }
  async function prepareRestore() {
    invalidate();
    await work(async () => {
      const owner = assertAccount(),
        g = ++generation.current,
        draft: SetupDraft = {
          kind: "restore",
          owner,
          amountsRaw: [],
          minimumsRaw: [],
          trustAssets: [],
        },
        r = await api.setupPrepare(draft, bundle.epoch);
      verifySetup(r, draft, bundle, await reviewLedger(reader, owner));
      if (g === generation.current) setSetup(r);
    });
  }
  async function getQuote() {
    invalidate();
    setQuote(undefined);
    await work(async () => {
      const owner = assertAccount(),
        raw = parseAmount(shares, bundle.shareDecimals);
      if (BigInt(raw) > BigInt(account?.sharesRaw ?? "0"))
        throw new MierkhatError("Balance", "exit.balance");
      const g = generation.current,
        q = await api.quote(owner, raw, bundle.epoch);
      if (g !== generation.current) return;
      setQuote(q);
      const watchedMinimum =
        watched.current?.sharesRaw === raw ? watched.current.minimumRaw : undefined;
      if (watchedMinimum !== undefined) {
        setMinimum(formatAmount(watchedMinimum, settlement.decimals));
        setMinimumEdited(true);
        return;
      }
      setMinimum(
        minimumAfterQuote({
          receiveRaw: q.receiveRaw,
          movementBps: movement,
          decimals: settlement.decimals,
          minimum,
          minimumEdited,
          watchedMinimum,
        }),
      );
    });
  }
  async function getTargetPlan() {
    invalidate();
    resetQuoteState();
    await work(async () => {
      const owner = assertAccount(),
        g = generation.current;
      const raw = parseAmount(target, settlement.decimals);
      const plan = await api.plan(owner, bundle.epoch, raw, Number(movement));
      if (g !== generation.current) return;
      setShares(formatAmount(plan.quote.sharesRaw, bundle.shareDecimals));
      setQuote(plan.quote);
      setMinimum(formatAmount(raw, settlement.decimals));
      setMinimumEdited(true);
    });
  }
  async function prepare() {
    invalidate();
    await work(async () => {
      const owner = assertAccount(),
        g = generation.current;
      if (mode === "deposit") {
        const amountsRaw = amounts.map((v, i) => {
          const token = bundle.tokens.find(
            (t) => t.address === bundle.profile.assets[i]!.asset,
          )!;
          const raw = parseAmount(v, token.decimals),
            balance = account!.tokens.find(
              (t) => t.address === token.address,
            )!.balanceRaw;
          if (BigInt(raw) > BigInt(balance))
            throw new MierkhatError("Balance", "exit.balance");
          return raw;
        });
        const d: SetupDraft = {
            kind: "deposit",
            owner,
            amountsRaw,
            minimumsRaw: amountsRaw.map((v) =>
              ((BigInt(v) * 9950n) / 10000n).toString(),
            ),
            trustAssets: [],
          },
          r = await api.setupPrepare(d, bundle.epoch);
        if (g !== generation.current) return;
        const ledger = await reviewLedger(reader, owner);
        if (g !== generation.current) return;
        verifySetup(r, d, bundle, ledger);
        if (g === generation.current) setSetup(r);
        return;
      }
      const rawShares = parseAmount(shares, bundle.shareDecimals),
        min = parseAmount(minimum, settlement.decimals);
      if (BigInt(rawShares) > BigInt(account?.sharesRaw ?? "0"))
        throw new MierkhatError("Balance", "exit.balance");
      if (!quote || quote.sharesRaw !== rawShares)
        throw new MierkhatError("QuoteRequired", "exit.empty");
      let currentQuote = quote;
      if (!isExitQuoteFresh(currentQuote.timestamp, Date.now())) {
        setWithdrawalStage("refreshing");
        currentQuote = await api.quote(owner, rawShares, bundle.epoch);
        if (g !== generation.current) return;
        if (currentQuote.sharesRaw !== rawShares)
          throw new MierkhatError("QuoteMismatch", "route.unsupported");
        // A fresh estimate must never lower the minimum the user chose.
        setQuote(currentQuote);
      }
      setWithdrawalStage("preparing");
      if (BigInt(min) > BigInt(currentQuote.receiveRaw)) return;
      const l = await latestLedger(reader),
        floor = (v: string) => {
          const n = (BigInt(v) * (10000n - BigInt(movement))) / 10000n;
          return (n > 0n ? n : 1n).toString();
        };
      const d = createExitDraft({
        environment: "testnet",
        epoch: bundle.epoch,
        intent: {
          schema: 1,
          network_id: bundle.profile.network_id,
          guard: bundle.guard,
          profile_hash: bundle.profileHash,
          owner,
          recipient: owner,
          shares: rawShares,
          min_withdraw: currentQuote.withdrawnRaw.map(floor),
          min_swap: currentQuote.swappedRaw.map((v, i) =>
            bundle.profile.assets[i]!.asset === bundle.profile.settlement
              ? "0"
              : floor(v),
          ),
          min_receive: min,
          valid_before_time: (BigInt(l.timestamp) + 180n).toString(),
          valid_before_ledger: l.sequence + 36,
        },
      });
      if (g !== generation.current) return;
      controller.current.setDraft(d);
      const r = await controller.current.prepare(async (draft) =>
        verifyReview(
          await api.prepare(draft),
          draft,
          bundle,
          await reviewLedger(reader, owner),
        ),
      );
      if (r && g === generation.current) {
        setReview(r);
        navigate(2);
      }
    });
  }
  async function sendSaved(
    hash: string,
    send: () => Promise<unknown>,
    record: RecoveryRecord,
  ) {
    let saved = false;
    try {
      saved = rememberPending(record, localStorage);
    } catch {}
    if (!saved) {
      setUnsent({ hash, send, record, saved: false });
      return;
    }
    try {
      await send();
      allowReceiptNavigation();
      location.assign("/receipt/" + hash);
    } catch {
      setUnsent({ hash, send, record, saved: true });
    }
  }
  async function sign() {
    if (prompt.current) return;
    prompt.current = true;
    setSigning(true);
    setError(undefined);
    const g = generation.current;
    try {
      const run = async () => {
        const owner = assertAccount();
        if (setup) {
          const bytes = await signSetup(setup, bundle, reader, wallet);
          if (g !== generation.current) return;
          const { hash } = verifySetupSigned(bytes, setup, bundle),
            record: RecoveryRecord = {
              environment: "testnet",
              epoch: bundle.epoch,
              hash,
              intentHash: "",
              kind: setup.draft.kind,
              owner,
              createdAt: new Date().toISOString(),
            };
          await sendSaved(hash, () => api.setupSubmit(bytes, setup), record);
        } else if (review) {
          const attempt = await controller.current.signExit(
            review,
            bundle,
            wallet,
            () => reviewLedger(reader, owner),
            () => loadDeployment(bundle, reader, owner),
          );
          if (!attempt || g !== generation.current) return;
          const record: RecoveryRecord = {
            environment: "testnet",
            epoch: bundle.epoch,
            hash: attempt.txHash,
            intentHash: review.intentHash,
            kind: "exit",
            owner,
            createdAt: new Date().toISOString(),
          };
          await sendSaved(attempt.txHash, () => api.submit(attempt), record);
        }
      };
      if (navigator.locks)
        await navigator.locks.request(
          "mierkhat-wallet-" + owner,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) throw new MierkhatError("PromptOpen", "wallet.prompt");
            await run();
          },
        );
      else await run();
    } catch (e) {
      if (g === generation.current) {
        setError(e);
        setErrorFocusRequest((request) => request + 1);
      }
    } finally {
      prompt.current = false;
      setSigning(false);
    }
  }
  const [faucetRequest, setFaucetRequest] = useState<
    | { stage: "requesting" }
    | { stage: "submitted"; hash: string }
    | { stage: "error"; error: unknown }
  >();
  const faucetGeneration = useRef(0);
  useEffect(() => {
    setFaucetRequest(undefined);
    return () => { faucetGeneration.current++; };
  }, [identityKey, bundle.epoch]);
  async function faucet() {
    if (faucetRequest?.stage === "requesting") return;
    const request = ++faucetGeneration.current;
    setFaucetRequest({ stage: "requesting" });
    try {
      const owner = assertAccount();
      const result = await api.faucet(owner, bundle.epoch);
      const hash = hashSchema.parse(result.hash);
      const record: RecoveryRecord = {
        environment: "testnet",
        epoch: bundle.epoch,
        hash,
        intentHash: "",
        kind: "faucet",
        owner,
        createdAt: new Date().toISOString(),
      };
      try {
        rememberPending(record, localStorage);
      } catch {}
      if (faucetGeneration.current === request) setFaucetRequest({ stage: "submitted", hash });
    } catch (error) {
      if (faucetGeneration.current === request) setFaucetRequest({ stage: "error", error });
    }
  }
  const faucetProgress = faucetRequest?.stage === "requesting" ? (
    <p className="notice" role="status">{t("faucet.progress_requesting")}</p>
  ) : faucetRequest?.stage === "submitted" ? (
    <p className="notice" role="status">
      {t("faucet.progress_submitted")}{" "}
      <a href={"/receipt/" + faucetRequest.hash}>{t("faucet.view_receipt")} {shorten(faucetRequest.hash)}</a>
    </p>
  ) : faucetRequest?.stage === "error" ? <ErrorNotice error={faucetRequest.error} /> : null;
  const currentAccount = !wrongNetwork && account?.owner === owner ? account : undefined,
    setupBlocker = !currentAccount || balanceError
      ? undefined
      : currentAccount.funded === false
        ? "funding"
        : currentAccount.funded && currentAccount.tokens.some(token => token.trusted === false)
          ? "trustline"
          : undefined,
    trusted =
      currentAccount?.funded &&
      currentAccount.tokens.every((t) => t.trusted),
    ready = !!identity && trusted && (mode !== "exit" || positionSelected),
    displayReview = !!review || !!setup;
  const setupNotice = setupBlocker && (
    <p className="notice">
      <a href="#wallet-tools">
        {t(setupBlocker === "funding" ? "withdrawal.setup_needed_funding" : "withdrawal.setup_needed_trustline")}
      </a>
    </p>
  );
  const setupGuidance = mode === "exit" && (
    <>
      {setupBlocker && (
        <p className="notice" role="status">
          {t(setupBlocker === "funding" ? "withdrawal.next_step_funding" : "withdrawal.next_step_trustline")}
        </p>
      )}
      <p className="fine-print">{t("withdrawal.next_step_restore")}</p>
    </>
  );
  return (
    <main id="main" className="workspace wrap">
      <div className="workspace-title">
        <div>
          <h1>
            {t(
              identity && mode === "exit"
                ? "withdrawal.heading"
                : "workspace.heading",
            )}
          </h1>
          <p>
            {t(
              identity && mode === "exit"
                ? "withdrawal.intro"
                : "workspace.intro",
            )}
          </p>
        </div>
        {identity ? (
          <button
            className="button secondary"
            disabled={busy || signing || !!unsent}
            onClick={disconnect}
          >
            <Wallet {...icon} />
            {shorten(identity.address)}
          </button>
        ) : (
          <button className="button" onClick={() => void connect()}>
            <Wallet {...icon} />
            {t("wallet.connect")}
          </button>
        )}
      </div>
      <TestnetScope />
      <div className={identity ? "workspace-grid" : "workspace-grid disconnected"}>
        {identity && <aside className="portfolio">
          <div className="portfolio-top">
            <h2>{t("workspace.portfolio")}</h2>
            <button
              className="text-button"
              disabled={!owner || balanceLoading || busy || signing || !!unsent}
              aria-label={t("workspace.refresh")}
              onClick={() => void refresh()}
            >
              <RefreshCw {...icon} />
            </button>
          </div>
          <span className="balance-label">{t("workspace.shares")}</span>
          <strong className="share-balance">
            {account?.sharesRaw !== undefined
              ? formatAmount(account.sharesRaw, bundle.shareDecimals) + " " + t("app.shares_unit")
              : t(owner ? "common.loading_balance" : "workspace.load")}
          </strong>
          {account && <small>{t("balance.observed", { ledger: account.ledger })}</small>}
          <ErrorNotice error={balanceError} />
          <div className="portfolio-tokens">
            <h3>{t("workspace.tokens")}</h3>
            {bundle.tokens.map((token) => {
              const value = account?.tokens.find(
                (v) => v.address === token.address,
              );
              return (
                <div key={token.address}>
                  <span className="token-monogram">
                    {token.symbol.slice(-1)}
                  </span>
                  <b>{token.symbol}</b>
                  <span>
                    {value
                      ? formatAmount(value.balanceRaw, token.decimals) + " " + token.symbol
                      : t("common.unknown")}
                  </span>
                </div>
              );
            })}
            {account?.nativeBalanceRaw && (
              <div>
                <span className="native-mark" aria-hidden="true" />
                <b>{t("wallet.native")}</b>
                <span>{formatAmount(account.nativeBalanceRaw, 7)} {t("wallet.native")}</span>
              </div>
            )}
          </div>
          {identity && (
            <>
              <p className="account-address">
                <span>{t("workspace.current_account")}</span>
                <code>{shorten(identity.address)}</code>
              </p>
              <button
                className="text-button"
                onClick={disconnect}
                disabled={busy || signing || !!unsent}
              >
                {t("workspace.disconnect")}
              </button>
            </>
          )}
          <div className="portfolio-note">
            <ShieldCheck {...icon} />
            <p>{t("workspace.action_note")}</p>
          </div>
          <a
            className="text-link"
            href={"/contracts?epoch=" + encodeURIComponent(bundle.epoch)}
          >
            {t("route.contracts")}
            <ArrowUpRight {...icon} />
          </a>
        </aside>}
        <div
          className={
            mode === "exit"
              ? "workspace-main withdrawal-workspace"
              : "workspace-main"
          }
        >
          {owner && mode === "exit" && (
            <WithdrawalProgress stage={unsent ? 3 : step} />
          )}
          {owner &&
            !displayReview &&
            !unsent &&
            (mode === "deposit" || step === 0) && (
              <div
                className="action-tabs"
                role="tablist"
                aria-label={t("workspace.heading")}
                onKeyDown={(event) => {
                  if (
                    busy ||
                    !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                      event.key,
                    )
                  )
                    return;
                  const tabs = [
                    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      '[role="tab"]',
                    ),
                  ];
                  const current = tabs.indexOf(
                    document.activeElement as HTMLButtonElement,
                  );
                  if (current < 0) return;
                  event.preventDefault();
                  const next =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : (current +
                            (event.key === "ArrowRight" ? 1 : -1) +
                            tabs.length) %
                          tabs.length;
                  tabs[next]?.focus();
                  tabs[next]?.click();
                }}
              >
                <button
                  role="tab"
                  id={editorId + "-exit"}
                  aria-controls={editorId}
                  tabIndex={mode === "exit" ? 0 : -1}
                  aria-selected={mode === "exit"}
                  onClick={() => changeMode("exit")}
                  disabled={busy}
                >
                  {t("workspace.exit")}
                </button>
                <button
                  role="tab"
                  id={editorId + "-deposit"}
                  aria-controls={editorId}
                  tabIndex={mode === "deposit" ? 0 : -1}
                  aria-selected={mode === "deposit"}
                  onClick={() => changeMode("deposit")}
                  disabled={busy}
                >
                  {t("workspace.deposit")}
                </button>
              </div>
            )}
          <div
            ref={screen}
            className={
              owner && mode === "exit" ? "withdrawal-screen" : undefined
            }
            data-step={mode === "exit" ? step : undefined}
          >
            {(mode === "deposit" || step === 0) && !displayReview && !unsent
              ? selection
              : null}
            <ErrorNotice error={error} focusRequest={errorFocusRequest} />
            {!account && <ErrorNotice error={balanceError} />}
            {unsent && (
              <SubmissionRecovery
                hash={unsent.hash}
                saved={unsent.saved}
                retry={async () => {
                  await unsent.send();
                  allowReceiptNavigation();
                  location.assign("/receipt/" + unsent.hash);
                }}
              />
            )}
            {unsent ? null : !identity ? (
              <section className="connect-panel">
                <span className="connect-mark">
                  <Wallet size={36} strokeWidth={1.2} aria-hidden="true" />
                </span>
                <h2>{t("workspace.ready")}</h2>
                <p>{t("workspace.connect_body")}</p>
                <ol className="onboarding-steps">
                  <li>{t("onboard.connect")}</li>
                  <li>{t("onboard.prepare")}</li>
                  <li>{t("onboard.withdraw")}</li>
                </ol>
                <button className="button" onClick={() => void connect()}>
                  {t("wallet.connect")}
                  <ArrowUpRight {...icon} />
                </button>
                <a
                  className="text-link"
                  href="https://www.freighter.app/"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("workspace.install")}
                  <ArrowUpRight {...icon} />
                </a>
                <div className="connect-route">
                  <span>
                    <Layers {...icon} />
                    {t("home.flow_vault")}
                  </span>
                  <ChevronRight {...icon} />
                  <span>
                    <ShieldCheck {...icon} />
                    {t("home.flow_guard")}
                  </span>
                </div>
              </section>
            ) : displayReview ? (
              <>
                {review && mode === "exit" && step === 3 ? (
                  <WithdrawalConfirmation
                    review={review}
                    bundle={bundle}
                    confirmed={confirmed}
                    signing={signing}
                    onConfirm={() => setConfirmed(!confirmed)}
                    onSign={() => void sign()}
                    onPrevious={() => {
                      setConfirmed(false);
                      navigate(2);
                    }}
                    onRefresh={() => {
                      navigate(1);
                      void prepare();
                    }}
                  />
                ) : review ? (
                  <ReviewPanel
                    review={review}
                    bundle={bundle}
                    onEdit={invalidate}
                    onSign={() => void sign()}
                    signing={signing}
                    confirmed={confirmed}
                    onConfirm={() => setConfirmed(!confirmed)}
                    onRefresh={() => {
                      navigate(1);
                      void prepare();
                    }}
                    onNext={() => {
                      setConfirmed(false);
                      navigate(3);
                    }}
                    onPrevious={() => {
                      invalidate();
                      navigate(1);
                    }}
                  />
                ) : (
                  <SetupPanel
                    review={setup!}
                    bundle={bundle}
                    onEdit={invalidate}
                    onSign={() => void sign()}
                    signing={signing}
                    confirmed={confirmed}
                    onConfirm={() => setConfirmed(!confirmed)}
                  />
                )}
              </>
            ) : mode === "exit" && step === 0 ? (
              <>
                <section
                  id={editorId}
                  role="tabpanel"
                  aria-labelledby={editorId + "-exit"}
                  tabIndex={0}
                >
                  <section className="withdrawal-selection-next">
                  <p>{t("withdrawal.selection_intro")}</p>
                  {!currentAccount && !balanceError && <Busy label={t("withdrawal.checking_wallet")} />}
                  {setupNotice}
                  <div className="action-buttons">
                    <button
                      className="button"
                      disabled={!ready || busy}
                      onClick={() => navigate(1)}
                    >
                      {t("withdrawal.next")}
                      <ChevronRight {...icon} />
                    </button>
                  </div>
                </section>
                <details
                  className="workspace-extras"
                  id="wallet-tools"
                  open={!!setupBlocker}
                >
                  <summary>{t("withdrawal.tools")}</summary>
                  <p>{t("withdrawal.tools_note")}</p>
                  {setupGuidance}
                  <div className="setup-actions">
                    <button
                      className="button secondary small"
                      disabled={busy || !account || account.funded}
                      onClick={() => void fundTestnetXlm()}
                    >
                      {t(account?.funded ? "setup.funded" : "setup.fund")}
                    </button>
                    {fundCooldownSeconds !== undefined && !account?.funded && (
                      <p className="fine-print" role="status">
                        {t("error.retry_after", { seconds: fundCooldownSeconds })}
                      </p>
                    )}
                    <button
                      className="button secondary small"
                      disabled={busy || !account?.funded || !!trusted}
                      onClick={() => void prepareTrust()}
                    >
                      {t(trusted ? "setup.trusted" : "setup.trust")}
                    </button>
                    <button
                      className="button secondary small"
                      disabled={busy || !trusted || faucetRequest?.stage === "requesting"}
                      onClick={() => void faucet()}
                    >
                      {t("setup.faucet")}
                    </button>
                  </div>
                  {faucetProgress}
                  <details className="maintenance">
                    <summary>{t("restore.maintenance")}</summary>
                    <p>{t("restore.body")}</p>
                    <button
                      className="button secondary small"
                      disabled={busy || !account?.funded}
                      onClick={() => void prepareRestore()}
                    >
                      {t("restore.action")}
                    </button>
                  </details>
                </details>
                </section>
              </>
            ) : (
              <>
                <section
                  className="action-editor"
                  id={editorId}
                  role={mode === "exit" ? "region" : "tabpanel"}
                  aria-labelledby={
                    mode === "exit"
                      ? editorId + "-heading"
                      : editorId + "-" + mode
                  }
                  tabIndex={0}
                >
                  <div className="section-head">
                    <h2 id={editorId + "-heading"} tabIndex={-1}>
                      {t(mode === "exit" ? "exit.heading" : "deposit.heading")}
                    </h2>
                    {!signing && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || balanceLoading}
                        onClick={clearDraft}
                      >
                        {t("workspace.clear_draft")}
                      </button>
                    )}
                  </div>
                  <p className="muted">
                    {mode === "exit"
                      ? t("exit.intro", {
                          vault: bundle.vaultName,
                          token: settlement.symbol,
                        })
                      : t("deposit.intro")}
                  </p>
                  {mode === "exit" ? setupNotice : account && !trusted && (
                    <p className="notice">
                      <a href="#wallet-tools">{t("withdrawal.setup_needed")}</a>
                    </p>
                  )}
                  {mode === "deposit" ? (
                    <>
                      {bundle.profile.assets.map((a, i) => {
                        const token = bundle.tokens.find(
                            (t) => t.address === a.asset,
                          )!,
                          balance = account?.tokens.find(
                            (t) => t.address === a.asset,
                          );
                        return (
                          <AmountField key={a.asset}
                            label={t("deposit.amount", { token: token.symbol })}
                            value={amounts[i] ?? ""} decimals={token.decimals} unit={token.symbol}
                            balanceRaw={balance?.balanceRaw} disabled={!ready || busy}
                            onChange={value => { invalidate(); setAmounts(v => v.map((a, n) => n === i ? value : a)); }}
                            hint={t("action.available") + " " + (balance ? formatAmount(balance.balanceRaw, token.decimals) : t("common.unknown"))}
                            action={<button type="button" className="text-button" disabled={!balance || busy}
                              onClick={() => { invalidate(); setAmounts(v => v.map((a, n) => n === i ? formatAmount(balance!.balanceRaw, token.decimals) : a)); }}>
                              {t("action.max")}</button>}
                          />
                        );
                      })}
                      <p className="fine-print">{t("deposit.note")}</p>
                      <button
                        className="button"
                        disabled={!ready || busy || amounts.some((v, i) => !!validateAmount(v, bundle.tokens.find(t => t.address === bundle.profile.assets[i]!.asset)!.decimals, { balanceRaw: account?.tokens.find(t => t.address === bundle.profile.assets[i]!.asset)?.balanceRaw }).issue)}
                        onClick={() => void prepare()}
                      >
                        {busy ? <Busy /> : t("deposit.review")}
                        <ArrowUpRight {...icon} />
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="movement-field">
                        <span>{t("plan.mode")}</span>
                        <select
                          value={sizeMode}
                          disabled={busy}
                          onChange={(e) => {
                            invalidate();
                            resetQuoteState();
                            setSizeMode(e.target.value as "shares" | "target");
                          }}
                        >
                          <option value="shares">{t("plan.shares")}</option>
                          <option value="target">{t("plan.receive")}</option>
                        </select>
                      </label>
                      {sizeMode === "shares" ? (
                        <>
                          <AmountField
                            label={t("action.shares")}
                            value={shares}
                            onChange={value => { invalidate(); setShares(value); resetQuoteState(); }}
                            decimals={bundle.shareDecimals}
                            unit={t("app.shares_unit")}
                            disabled={!ready || busy}
                            balanceRaw={currentAccount?.sharesRaw}
                            hint={
                              t("action.available") +
                              " " +
                              (currentAccount?.sharesRaw !== undefined
                                ? formatAmount(
                                    currentAccount.sharesRaw,
                                    bundle.shareDecimals,
                                  ) +
                                  " " +
                                  t("app.shares_unit")
                                : t("common.unknown"))
                            }
                            action={
                              <button
                                type="button"
                                className="text-button"
                                disabled={
                                  !ready ||
                                  busy ||
                                  balanceLoading ||
                                  currentAccount?.sharesRaw === "0"
                                }
                                onClick={() => void useAvailableShares()}
                              >
                                {t("action.max")}
                              </button>
                            }
                          />
                          <div
                            className="withdrawal-presets"
                            role="group"
                            aria-label={t("withdrawal.presets")}
                          >
                            {[25, 50, 75, 100].map((percent) => (
                              <button
                                key={percent}
                                className="text-button"
                                disabled={
                                  !ready ||
                                  busy ||
                                  balanceLoading ||
                                  !currentAccount?.sharesRaw ||
                                  currentAccount.sharesRaw === "0"
                                }
                                onClick={() => {
                                  if (percent === 100) {
                                    void useAvailableShares();
                                    return;
                                  }
                                  invalidate();
                                  resetQuoteState();
                                  setShares(
                                    sharePreset(
                                      currentAccount!.sharesRaw!,
                                      percent,
                                      bundle.shareDecimals,
                                    ),
                                  );
                                }}
                              >
                                {percent === 100
                                  ? t("withdrawal.all")
                                  : t("withdrawal.preset", { percent })}
                              </button>
                            ))}
                          </div>
                          {account?.sharesRaw &&
                            remainingPosition(
                              account.sharesRaw,
                              shares,
                              bundle.shareDecimals,
                            ) !== undefined && (
                              <p className="withdrawal-remaining">
                                {t("withdrawal.remaining", {
                                  amount: remainingPosition(
                                    account.sharesRaw,
                                    shares,
                                    bundle.shareDecimals,
                                  )!,
                                })}
                              </p>
                            )}
                        </>
                      ) : (
                        <>
                          <p>{t("plan.intro")}</p>
                          <AmountField label={t("plan.target")} value={target}
                            onChange={value => { invalidate(); resetQuoteState(); setTarget(value); }}
                            decimals={settlement.decimals} unit={settlement.symbol} disabled={!ready || busy}
                          />
                        </>
                      )}
                      <details className="withdrawal-protection">
                        <summary>{t("withdrawal.protection")}</summary>
                        <label className="movement-field">
                          <span>{t("exit.slippage")}</span>
                          <select
                            value={movement}
                            disabled={busy}
                            onChange={(e) => {
                              invalidate();
                              resetQuoteState();
                              setMovement(e.target.value);
                            }}
                          >
                            <option value="10">{t("movement.small")}</option>
                            <option value="50">{t("movement.medium")}</option>
                            <option value="100">{t("movement.large")}</option>
                          </select>
                        </label>
                        <p className="fine-print">{t("exit.slippage_note")}</p>
                      </details>
                      <button
                        className="button secondary"
                        disabled={
                          !ready ||
                          busy ||
                          !validateAmount(sizeMode === "shares" ? shares : target, sizeMode === "shares" ? bundle.shareDecimals : settlement.decimals, sizeMode === "shares" ? { balanceRaw: account?.sharesRaw } : {}).raw
                        }
                        onClick={() =>
                          void (sizeMode === "shares"
                            ? getQuote()
                            : getTargetPlan())
                        }
                      >
                        {busy ? (
                          <Busy />
                        ) : (
                          t(
                            sizeMode === "shares"
                              ? "exit.quote"
                              : "plan.action",
                          )
                        )}
                        <RefreshCw {...icon} />
                      </button>
                      {account?.sharesRaw === "0" && (
                        <p className="notice">{t("exit.no_shares")}</p>
                      )}
                      {quote && (
                        <div className="live-quote">
                          {sizeMode === "target" && (
                            <p>
                              {t("plan.result", {
                                amount: formatAmount(
                                  quote.sharesRaw,
                                  bundle.shareDecimals,
                                ),
                              })}{" "}
                              {t("plan.note")}
                            </p>
                          )}
                          <div className="quote-heading">
                            <ShieldCheck {...icon} />
                            <h3>{t("exit.route")}</h3>
                          </div>
                          <RedemptionOutput bundle={bundle} />
                          <WithdrawalQuoteUnits
                            quote={quote}
                            shareDecimals={bundle.shareDecimals}
                            feeCeilingStroops={bundle.feeCeilingStroops}
                            outputDecimals={settlement.decimals}
                            outputSymbol={settlement.symbol}
                          />
                          <SettlementBreakdown
                            quote={quote}
                            bundle={bundle}
                            feeCeilingStroops={bundle.feeCeilingStroops}
                          />
                          <details className="internal-quote-details">
                            <summary>
                              {t("redemption.internal_details")}
                            </summary>
                            <p className="internal-route-note">
                              {t("redemption.internal_note", {
                                token: settlement.symbol,
                              })}
                            </p>
                            <div className="quote-columns">
                              <span>{t("redemption.from_vault")}</span>
                              <span>
                                {t("redemption.contribution", {
                                  token: settlement.symbol,
                                })}
                              </span>
                            </div>
                            {bundle.profile.assets.map((a, i) => {
                              const token = bundle.tokens.find(
                                (t) => t.address === a.asset,
                              )!;
                              return (
                                <div className="quote-route" key={a.asset}>
                                  <span>
                                    <b>
                                      {formatAmount(
                                        quote.withdrawnRaw[i]!,
                                        token.decimals,
                                      )}
                                    </b>{" "}
                                    {token.symbol}
                                  </span>
                                  <ChevronRight {...icon} />
                                  <span>
                                    {a.asset === settlement.address ? (
                                      t("exit.direct_output", {
                                        token: settlement.symbol,
                                      })
                                    ) : (
                                      <>
                                        <b>
                                          {formatAmount(
                                            quote.swappedRaw[i]!,
                                            settlement.decimals,
                                          )}
                                        </b>{" "}
                                        {settlement.symbol}
                                      </>
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </details>
                          <p className="fine-print">
                            {t("withdrawal.quote_note")}
                          </p>
                          <AmountField label={t("action.minimum")} value={minimum}
                            onChange={value => { invalidate(); setMinimum(value); setMinimumEdited(true); watched.current = undefined; }}
                            decimals={settlement.decimals} unit={settlement.symbol}
                            maximumRaw={quote.receiveRaw} disabled={busy || sizeMode === "target"}
                            hint={t("exit.minimum_note")}
                          />
                          {minimumUnreachable && (
                            <p
                              className="quote-freshness minimum-unreachable"
                              role="status"
                              aria-live="polite"
                            >
                              {t("exit.minimum_unreachable")}
                            </p>
                          )}
                          <WatchButton
                            owner={owner!}
                            bundle={bundle}
                            shares={quote.sharesRaw}
                            minimum={(() => {
                              try {
                                return parseAmount(
                                  minimum,
                                  settlement.decimals,
                                );
                              } catch {
                                return "";
                              }
                            })()}
                            movementBps={Number(movement)}
                            kind="exit"
                          />
                          <p
                            className="quote-freshness"
                            data-fresh={quoteFresh}
                            role="status"
                            aria-live="polite"
                          >
                            {t(
                              quoteFresh ? "exit.quote_age" : "exit.quote_stale",
                              {
                                age: quoteAge,
                                ledger: quote.ledger,
                              },
                            )}
                          </p>
                        </div>
                      )}
                      <div className="action-buttons withdrawal-navigation">
                        <button
                          className="button secondary"
                          disabled={busy}
                          onClick={() => {
                            invalidate();
                            navigate(0);
                          }}
                        >
                          <ChevronLeft {...icon} />
                          {t("withdrawal.previous")}
                        </button>
                        <button
                          className="button"
                          disabled={!ready || busy || !quote || !validateAmount(minimum, settlement.decimals, { maximumRaw: quote.receiveRaw }).raw}
                          onClick={() => void prepare()}
                        >
                          {busy ? (
                            <Busy
                              label={t(
                                withdrawalStage === "refreshing"
                                  ? "exit.refreshing_quote"
                                  : "exit.preparing_review",
                              )}
                            />
                          ) : (
                            t("withdrawal.next")
                          )}
                          <ChevronRight {...icon} />
                        </button>
                      </div>
                    </>
                  )}
                </section>
                {owner && mode === "exit" && !displayReview && !unsent && (
                  <details className="workspace-extras readiness-tools">
                    <summary>{t("withdrawal.availability")}</summary>
                    <WithdrawalReadiness
                      owner={owner}
                      bundle={bundle}
                      onUse={(raw) => {
                        invalidate();
                        resetQuoteState();
                        setSizeMode("shares");
                        setShares(formatAmount(raw, bundle.shareDecimals));
                      }}
                    />
                  </details>
                )}
                <details
                  className="workspace-extras"
                  id="wallet-tools"
                  open={mode === "exit" ? !!setupBlocker : !!account && !trusted}
                >
                  <summary>{t("withdrawal.tools")}</summary>
                  <p>{t("withdrawal.tools_note")}</p>
                  {setupGuidance}
                  <section className="setup-strip">
                    <div>
                      <h2>{t("setup.heading")}</h2>
                      <p>{t("setup.body")}</p>
                    </div>
                    <div className="setup-actions">
                      <button
                        className="button secondary small"
                        disabled={busy || !account || account.funded}
                        onClick={() => void fundTestnetXlm()}
                      >
                        {account?.funded ? (
                          <Check {...icon} />
                        ) : (
                          <Wallet {...icon} />
                        )}{" "}
                        {t(account?.funded ? "setup.funded" : "setup.fund")}
                      </button>
                      {fundCooldownSeconds !== undefined && !account?.funded && (
                        <p className="fine-print" role="status">
                          {t("error.retry_after", { seconds: fundCooldownSeconds })}
                        </p>
                      )}
                      <button
                        className="button secondary small"
                        disabled={busy || !account?.funded || !!trusted}
                        onClick={() => void prepareTrust()}
                      >
                        {trusted && <Check {...icon} />}{" "}
                        {t(trusted ? "setup.trusted" : "setup.trust")}
                      </button>
                      <button
                        className="button secondary small"
                        disabled={busy || !trusted || faucetRequest?.stage === "requesting"}
                        onClick={() => void faucet()}
                      >
                        {t("setup.faucet")}
                        <ArrowUpRight {...icon} />
                      </button>
                    </div>
                    {faucetProgress}
                    <p className="fine-print">{t("setup.faucet_note")}</p>
                  </section>
                  <details className="maintenance">
                    <summary>{t("restore.maintenance")}</summary>
                    <p>{t("restore.body")}</p>
                    <button
                      className="button secondary small"
                      disabled={busy || !account?.funded}
                      onClick={() => void prepareRestore()}
                    >
                      {t("restore.action")}
                    </button>
                  </details>
                </details>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}



