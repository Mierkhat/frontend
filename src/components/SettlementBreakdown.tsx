import { formatAmount, type DeploymentBundle, type ExitQuote } from "@mierkhat/sdk";

type Props = {
  quote: ExitQuote;
  bundle: DeploymentBundle;
  feeCeilingStroops: string;
};

export function SettlementBreakdown({
  quote,
  bundle,
  feeCeilingStroops,
}: Props) {
  const settlement = bundle.tokens.find(
    (token) => token.address === bundle.profile.settlement,
  )!;

  let directTotal = 0n;
  let convertedTotal = 0n;

  const lines = bundle.profile.assets.map((entry, index) => {
    const token = bundle.tokens.find((item) => item.address === entry.asset)!;
    const withdrawnRaw = quote.withdrawnRaw[index] ?? "0";
    const isDirect = entry.asset === settlement.address;
    const contributionRaw = isDirect
      ? withdrawnRaw
      : (quote.swappedRaw[index] ?? "0");

    if (isDirect) {
      directTotal += BigInt(contributionRaw);
    } else {
      convertedTotal += BigInt(contributionRaw);
    }

    return {
      address: entry.asset,
      symbol: token.symbol,
      withdrawnFormatted: formatAmount(withdrawnRaw, token.decimals),
      contributionFormatted: formatAmount(contributionRaw, settlement.decimals),
      isDirect,
    };
  });

  return (
    <section
      className="settlement-breakdown"
      aria-label="Estimated settlement breakdown"
    >
      <h4>Estimated settlement breakdown</h4>
      <dl>
        <div>
          <dt>Direct {settlement.symbol} withdrawal</dt>
          <dd data-testid="breakdown-direct">
            <strong>{formatAmount(directTotal.toString(), settlement.decimals)}</strong>{" "}
            <span>{settlement.symbol}</span>
          </dd>
        </div>
        <div>
          <dt>Converted asset withdrawals</dt>
          <dd data-testid="breakdown-converted">
            <strong>{formatAmount(convertedTotal.toString(), settlement.decimals)}</strong>{" "}
            <span>{settlement.symbol}</span>
          </dd>
        </div>
        <div>
          <dt>Estimated {settlement.symbol} received</dt>
          <dd data-testid="breakdown-total">
            <strong>{formatAmount(quote.receiveRaw, settlement.decimals)}</strong>{" "}
            <span>{settlement.symbol}</span>
          </dd>
        </div>
        <div>
          <dt>Maximum network fee (separate)</dt>
          <dd data-testid="breakdown-fee">
            <strong>{formatAmount(feeCeilingStroops, 7)}</strong>{" "}
            <span>XLM</span>
          </dd>
        </div>
      </dl>
      <ul>
        {lines.map((line) => (
          <li key={line.address}>
            {line.withdrawnFormatted} {line.symbol}{" "}
            {line.isDirect
              ? `contributes directly as ${line.contributionFormatted} ${settlement.symbol}`
              : `converts to an estimated ${line.contributionFormatted} ${settlement.symbol}`}
          </li>
        ))}
      </ul>
      <p className="fine-print">
        The network fee ceiling in XLM is paid separately and is never subtracted from your {settlement.symbol} estimate or reviewed minimum.
      </p>
    </section>
  );
}
