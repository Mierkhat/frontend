import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatAmount,
  type DeploymentBundle,
  type AccountState,
  type PositionsState,
} from "@mierkhat/sdk";
import { api, bundles } from "../api.js";
import { t } from "../copy.js";
import { readDepositReturn } from "../depositReturn.js";
import { Busy, ErrorNotice, Identity } from "../components/Shared.js";
import { Workspace, type WalletIdentity } from "./Workspace.js";
export function PositionsWorkspace({
  bundle: initial,
  identity,
  connect,
  disconnect,
}: {
  bundle: DeploymentBundle;
  identity?: WalletIdentity;
  connect: () => Promise<void>;
  disconnect: () => void;
}) {
  const routes = bundles.filter(
    (b) => b.networkPassphrase === initial.networkPassphrase,
  );
  const freshAccountToken = readDepositReturn();
  const [epoch, setEpoch] = useState(
      routes.find(
        (b) => b.epoch === new URLSearchParams(location.search).get("epoch"),
      )?.epoch ?? initial.epoch,
    ),
    [mode, setMode] = useState<"exit" | "deposit">(
      freshAccountToken ? "deposit" : "exit",
    ),
    [positions, setPositions] = useState<PositionsState>(),
    [error, setError] = useState<unknown>(),
    [loading, setLoading] = useState(false),
    [locked, setLocked] = useState(false),
    [sortBy, setSortBy] = useState<"name" | "recent">("name");
  const [walletSnapshot, setWalletSnapshot] = useState<{
    account: AccountState;
    vault: string;
    networkPassphrase: string;
    readAt: number;
  }>();
  const onAccountChange = useCallback(
    (account: AccountState, route: DeploymentBundle) => {
      setWalletSnapshot({
        account,
        vault: route.profile.vault.address,
        networkPassphrase: route.networkPassphrase,
        readAt: Date.now(),
      });
    },
    [],
  );
  const focusAfterChange = useRef<string | undefined>(undefined);
  const autoSelected = useRef(false);
  const lockedRef = useRef(false);
  const onLockChange = useCallback((value: boolean) => {
    lockedRef.current = value;
    setLocked(value);
  }, []);
  const bundle = routes.find((b) => b.epoch === epoch) ?? initial;
  const vaults = [
    ...new Map(routes.map((b) => [b.profile.vault.address, b])).values(),
  ];
  const outputRoutes = routes.filter(
    (b) => b.profile.vault.address === bundle.profile.vault.address,
  );
  const readGeneration = useRef(0),
    readAbort = useRef<AbortController | undefined>(undefined),
    readActive = useRef(false);
  const [routeAnnouncement, setRouteAnnouncement] = useState("");
  const prevChoicesRef = useRef<string | undefined>(undefined);
  const visibleVaults = vaults.filter(
    (b) =>
      !identity ||
      mode === "deposit" ||
      positions?.positions.some((p) => p.vault === b.profile.vault.address),
  );
  const availableChoicesKey = `${visibleVaults.map((b) => b.profile.vault.address).join(",")}|${outputRoutes.map((b) => b.epoch).join(",")}`;
  useEffect(() => {
    if (!positions) {
      prevChoicesRef.current = undefined;
      setRouteAnnouncement("");
      return;
    }
    if (
      prevChoicesRef.current !== undefined &&
      prevChoicesRef.current !== availableChoicesKey
    ) {
      setRouteAnnouncement(
        `Available route choices updated for ${bundle.vaultName}: ${outputRoutes.length} ${outputRoutes.length === 1 ? "route" : "routes"}.`,
      );
    }
    prevChoicesRef.current = availableChoicesKey;
  }, [positions, availableChoicesKey, bundle.vaultName, outputRoutes.length]);
  const refresh = useCallback(async () => {
    if (!identity || readActive.current) return;
    const g = readGeneration.current;
    const abort = new AbortController();
    readAbort.current = abort;
    readActive.current = true;
    setLoading(true);
    try {
      const result = await api.positions(identity.address, abort.signal);
      if (g !== readGeneration.current || abort.signal.aborted) return;
      setPositions(result);
      setError(undefined);
    } catch (error) {
      if (g !== readGeneration.current || abort.signal.aborted) return;
      setError(error);
    } finally {
      if (readAbort.current === abort) readAbort.current = undefined;
      if (g === readGeneration.current) { readActive.current = false; setLoading(false); }
    }
  }, [identity?.address, identity?.networkPassphrase]);
  useEffect(() => {
    setPositions(undefined);
    setWalletSnapshot(undefined);
    setLoading(false);
    setError(undefined);
    void refresh();
    const timer = setInterval(() => {
      if (!lockedRef.current) void refresh();
    }, 30000);
    return () => {
      clearInterval(timer);
      readGeneration.current++;
      readAbort.current?.abort();
      readAbort.current = undefined;
      readActive.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    if (focusAfterChange.current)
      document
        .getElementById(focusAfterChange.current)
        ?.focus({ preventScroll: true });
    focusAfterChange.current = undefined;
  }, [epoch]);
  const held = positions?.positions.find(
    (p) => p.vault === bundle.profile.vault.address,
  );
  useEffect(() => {
    if (mode !== "exit") {
      autoSelected.current = false;
      return;
    }
    if (
      autoSelected.current ||
      locked ||
      !positions ||
      held ||
      !positions.positions.length
    )
      return;
    autoSelected.current = true;
    const vault = positions.positions[0]!.vault;
    const next =
      routes.find(
        (b) =>
          b.profile.vault.address === vault &&
          b.profile.settlement === bundle.profile.settlement,
      ) ?? routes.find((b) => b.profile.vault.address === vault);
    if (next) setEpoch(next.epoch);
  }, [positions, epoch, mode, locked]);
  function select(next: DeploymentBundle, focus: string) {
    if (locked) return;
    focusAfterChange.current = focus;
    setEpoch(next.epoch);
  }
  const selection = (
    <section className="vault-selection" aria-label={t("positions.heading")}>
      <div className="selection-heading">
        <div>
          <h2>
            {t(
              !identity || mode === "deposit"
                ? "positions.deposit_heading"
                : "positions.heading",
            )}
          </h2>
          <p>{t("positions.note")}</p>
        </div>
        {identity && (
          <button
            className="text-button"
            disabled={locked || loading}
            onClick={() => void refresh()}
          >
            {t("positions.refresh")}
          </button>
        )}
      </div>
      <ErrorNotice error={error} />
      {positions && (
        <small className="position-freshness" aria-live="polite">
          {loading
            ? `Refreshing… (last verified ledger ${(positions as { ledger?: number }).ledger ?? "unknown"})`
            : `Last verified ledger: ${(positions as { ledger?: number }).ledger ?? "unknown"}`}
        </small>
      )}
      {loading && !positions && <Busy label={t("positions.loading")} />}
      <div className="vault-selectors">
        <label>
          <span>
            {t(mode === "exit" ? "positions.vault" : "positions.deposit_vault")}
          </span>
          <select
            id="vault-choice"
            aria-label={t("positions.vault")}
            value={
              identity && mode === "exit" && !held
                ? ""
                : bundle.profile.vault.address
            }
            disabled={locked || (!!identity && mode === "exit" && !positions)}
            onChange={(event) => {
              const selected =
                routes.find(
                  (b) =>
                    b.profile.vault.address === event.target.value &&
                    b.profile.settlement === bundle.profile.settlement,
                ) ??
                routes.find(
                  (b) => b.profile.vault.address === event.target.value,
                );
              if (selected) select(selected, "vault-choice");
            }}
          >
            {identity && mode === "exit" && (
              <option value="" disabled>
                {t("positions.choose")}
              </option>
            )}
            {vaults
              .filter(
                (b) =>
                  !identity ||
                  mode === "deposit" ||
                  positions?.positions.some(
                    (p) => p.vault === b.profile.vault.address,
                  ),
              )
              .sort((a, b) => {
                if (sortBy === "recent") {
                  const posA = positions?.positions.find(
                    (p) => p.vault === a.profile.vault.address,
                  );
                  const posB = positions?.positions.find(
                    (p) => p.vault === b.profile.vault.address,
                  );
                  const ledgerA = (posA as { ledger?: number } | undefined)?.ledger ?? 0;
                  const ledgerB = (posB as { ledger?: number } | undefined)?.ledger ?? 0;
                  if (ledgerB !== ledgerA) return ledgerB - ledgerA;
                }
                return a.vaultName.localeCompare(b.vaultName);
              })
              .map((b) => {
                const position = identity
                  ? positions?.positions.find(
                      (p) => p.vault === b.profile.vault.address,
                    )
                  : undefined;
                return (
                  <option
                    key={b.profile.vault.address}
                    value={b.profile.vault.address}
                  >
                    {b.vaultName}
                    {mode === "exit" && position
                      ? " · " +
                        t("positions.balance", {
                          amount: formatAmount(
                            position.sharesRaw,
                            position.shareDecimals,
                          ),
                        })
                      : ""}
                  </option>
                );
              })}
          </select>
        </label>
        <label>
          <span>Sort vaults</span>
          <select
            id="vault-sort"
            aria-label="Sort vaults"
            value={sortBy}
            disabled={locked}
            onChange={(event) =>
              setSortBy(event.target.value as "name" | "recent")
            }
          >
            <option value="name">Vault name</option>
            <option value="recent">Most recently refreshed</option>
          </select>
        </label>
        <label>
          <span>{t("positions.output")}</span>
          <select
            id="output-choice"
            aria-label={t("positions.output")}
            value={bundle.epoch}
            disabled={locked || (!!identity && mode === "exit" && !held)}
            onChange={(event) => {
              const next = outputRoutes.find(
                (b) => b.epoch === event.target.value,
              );
              if (next) select(next, "output-choice");
            }}
          >
            {outputRoutes.map((b) => (
              <option value={b.epoch} key={b.epoch}>
                {
                  b.tokens.find(
                    (token) => token.address === b.profile.settlement,
                  )!.symbol
                }
              </option>
            ))}
          </select>
          <small>{t("positions.output_note")}</small>
        </label>
      </div>
      {identity && positions && !positions.positions.length && mode === "exit" && (
        <div className="position-empty">
          <p>
            {error
              ? "Position read unavailable for the requested vault."
              : positions && !positions.positions.length
                ? t("positions.empty")
                : "No shares held in the requested vault for the current account."}
          </p>
          <button
            className="button secondary"
            disabled={locked}
            onClick={() => setMode("deposit")}
          >
            {t("positions.start_deposit")}
          </button>
        </div>
      )}
      <Identity
        label={t("contracts.vault")}
        value={bundle.profile.vault.address}
        link
      />
      <div className="sr-only" aria-live="polite" role="status">
        {routeAnnouncement}
      </div>
    </section>
  );
  // Only selection/navigation uses this recent snapshot. Quotes, preparation and
  // signing still verify the selected deployment and current network state.
  const initialAccount =
    !freshAccountToken &&
    walletSnapshot &&
    walletSnapshot.account.owner === identity?.address &&
    walletSnapshot.networkPassphrase === bundle.networkPassphrase &&
    walletSnapshot.vault === bundle.profile.vault.address &&
    Date.now() - walletSnapshot.readAt < 30000 &&
    bundle.tokens.every((token) =>
      walletSnapshot.account.tokens.some(
        (known) =>
          known.address === token.address && known.decimals === token.decimals,
      ),
    )
      ? walletSnapshot.account
      : undefined;
  return (
    <Workspace
      key={bundle.epoch}
      bundle={bundle}
      identity={identity}
      connect={connect}
      disconnect={disconnect}
      mode={mode}
      onModeChange={setMode}
      selection={selection}
      positionSelected={mode === "deposit" || !!held}
      onLockChange={onLockChange}
      initialAccount={initialAccount}
      onAccountChange={onAccountChange}
      freshAccountToken={freshAccountToken}
    />
  );
}
