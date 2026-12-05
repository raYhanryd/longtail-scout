/**
 * The agent's judgement, kept separate from its data so it can be tested on
 * fixtures. `scan` fetches, `buildMemo` decides.
 *
 * Every finding names the holdings and the source URLs behind it, so a reader
 * can check the agent rather than trust it.
 */

import {
  simplePrice,
  solanaMintIndex,
  marketsFor,
  coinUrl,
  type Source,
  type MarketQuote,
} from "./coingecko.ts";
import { SOL_MINT, solBalance, tokenHoldings, type TokenHolding } from "./solana.ts";

export type Severity = "high" | "warn" | "info";

export type Finding = {
  severity: Severity;
  title: string;
  detail: string;
  mints: string[];
  sources: Source[];
};

export type HoldingView = {
  mint: string;
  symbol: string;
  name: string;
  amount: number;
  coinId: string | null;
  priceUsd: number | null;
  valueUsd: number | null;
  marketCap: number | null;
  volume24h: number | null;
  change24h: number | null;
  change7d: number | null;
  shareOfPortfolio: number | null;
  sources: Source[];
};

export type Memo = {
  wallet: string;
  generatedAt: string;
  totalValueUsd: number;
  pricedHoldings: number;
  unpricedHoldings: number;
  solBalance: number;
  solValueUsd: number | null;
  holdings: HoldingView[];
  findings: Finding[];
  dataGaps: string[];
};

const STABLES = new Set(["usd-coin", "tether", "dai", "usds", "first-digital-usd"]);

function formatUsd(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}k`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toPrecision(3)}`;
}

export function buildMemo(input: {
  wallet: string;
  holdings: TokenHolding[];
  solBalance: number;
  solPrice: number | null;
  quotes: Map<string, MarketQuote>;
  index: Map<string, { id: string; symbol: string; name: string }>;
  now?: Date;
}): Memo {
  const { wallet, holdings, index, quotes } = input;
  const now = input.now ?? new Date();

  // Wrapped SOL is SOL: counting it as its own holding would double-count the
  // wallet's SOL balance and report "WSOL down 20%" as if it were a bad token.
  const views: HoldingView[] = holdings
    .filter((holding) => holding.mint !== SOL_MINT)
    .map((holding) => {
    const coin = index.get(holding.mint) ?? null;
    const quote = coin ? quotes.get(coin.id) : undefined;
    const priceUsd = quote?.current_price ?? null;
    return {
      mint: holding.mint,
      symbol: coin?.symbol?.toUpperCase() ?? "UNKNOWN",
      name: coin?.name ?? "Not indexed by CoinGecko",
      amount: holding.amount,
      coinId: coin?.id ?? null,
      priceUsd,
      valueUsd: priceUsd === null ? null : priceUsd * holding.amount,
      marketCap: quote?.market_cap ?? null,
      volume24h: quote?.total_volume ?? null,
      change24h: quote?.price_change_percentage_24h ?? null,
      change7d: quote?.price_change_percentage_7d_in_currency ?? null,
      shareOfPortfolio: null,
      sources: coin ? [coinUrl(coin.id)] : [],
    };
    });

  const priced = views.filter((view) => view.valueUsd !== null);
  const totalValueUsd = priced.reduce((sum, view) => sum + (view.valueUsd ?? 0), 0);
  for (const view of views) {
    view.shareOfPortfolio =
      totalValueUsd > 0 && view.valueUsd !== null ? view.valueUsd / totalValueUsd : null;
  }
  views.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));

  const findings: Finding[] = [];
  const dataGaps: string[] = [];

  const unindexed = views.filter((view) => view.coinId === null);
  if (unindexed.length > 0) {
    dataGaps.push(
      `${unindexed.length} of ${views.length} tokens are not in CoinGecko's Solana index, so they have no price and are left out of the total: ${unindexed
        .slice(0, 6)
        .map((view) => view.mint)
        .join(", ")}${unindexed.length > 6 ? ", …" : ""}`,
    );
    findings.push({
      severity: "info",
      title: `${unindexed.length} token(s) cannot be priced at all`,
      detail:
        "CoinGecko's coins list has no Solana platform entry for these mints. That is normal for brand-new or very thin tokens, and it means any value you assign them is a guess.",
      mints: unindexed.map((view) => view.mint),
      sources: [{ label: "CoinGecko: coins list", url: "https://api.coingecko.com/api/v3/coins/list" }],
    });
  }

  for (const view of views) {
    if (view.coinId === null) continue;
    const sources = [coinUrl(view.coinId)];
    const share = view.shareOfPortfolio ?? 0;

    if (view.volume24h !== null && view.marketCap !== null && view.marketCap > 0) {
      const turnover = view.volume24h / view.marketCap;
      if (view.volume24h === 0) {
        findings.push({
          severity: "high",
          title: `${view.symbol}: no 24h volume`,
          detail: `The last 24 hours show ${formatUsd(0)} of volume against a ${formatUsd(view.marketCap)} market cap. You may not be able to sell at the quoted price.`,
          mints: [view.mint],
          sources,
        });
      } else if (turnover < 0.001) {
        findings.push({
          severity: "high",
          title: `${view.symbol}: almost no liquidity`,
          detail: `24h volume of ${formatUsd(view.volume24h)} is ${(turnover * 100).toFixed(2)}% of its ${formatUsd(view.marketCap)} market cap. Realistic exit size is far below the position.`,
          mints: [view.mint],
          sources,
        });
      } else if (turnover < 0.01) {
        findings.push({
          severity: "warn",
          title: `${view.symbol}: thin market`,
          detail: `24h volume is ${(turnover * 100).toFixed(2)}% of market cap (${formatUsd(view.volume24h)} on ${formatUsd(view.marketCap)}). Expect slippage.`,
          mints: [view.mint],
          sources,
        });
      }
    }

    if (view.change7d !== null) {
      if (view.change7d <= -25) {
        findings.push({
          severity: "high",
          title: `${view.symbol}: down ${view.change7d.toFixed(1)}% in 7 days`,
          detail: `Seven-day change is ${view.change7d.toFixed(2)}%. At ${formatUsd(view.priceUsd ?? 0)} that is ${formatUsd(view.valueUsd ?? 0)} of the wallet.`,
          mints: [view.mint],
          sources,
        });
      } else if (view.change7d <= -12) {
        findings.push({
          severity: "warn",
          title: `${view.symbol}: down ${view.change7d.toFixed(1)}% in 7 days`,
          detail: `Seven-day change is ${view.change7d.toFixed(2)}%, ahead of its 24h move of ${(view.change24h ?? 0).toFixed(2)}%.`,
          mints: [view.mint],
          sources,
        });
      }
    }

    if (share >= 0.5 && !STABLES.has(view.coinId)) {
      findings.push({
        severity: "warn",
        title: `${view.symbol} is ${(share * 100).toFixed(0)}% of the priced portfolio`,
        detail: `A single non-stable token carries ${formatUsd(view.valueUsd ?? 0)} of ${formatUsd(totalValueUsd)}. One drawdown moves the whole wallet.`,
        mints: [view.mint],
        sources,
      });
    }

    if (STABLES.has(view.coinId) && view.priceUsd !== null && Math.abs(view.priceUsd - 1) > 0.01) {
      findings.push({
        severity: "high",
        title: `${view.symbol} is off its peg at ${view.priceUsd.toFixed(4)}`,
        detail: "A stablecoin this far from $1 means the market is pricing in risk; treat the balance as not equal to face value.",
        mints: [view.mint],
        sources,
      });
    }

    if (view.marketCap !== null && view.marketCap > 0 && view.marketCap < 1_000_000) {
      findings.push({
        severity: "info",
        title: `${view.symbol} is a micro cap (${formatUsd(view.marketCap)})`,
        detail: "Below $1M market cap, a single wallet can move the price. Treat any quoted value as indicative.",
        mints: [view.mint],
        sources,
      });
    }
  }

  const order: Record<Severity, number> = { high: 0, warn: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);

  const MAX_FINDINGS = 12;
  if (findings.length > MAX_FINDINGS) {
    const rest = findings.slice(MAX_FINDINGS);
    const bySeverity = new Map<Severity, number>();
    for (const finding of rest) bySeverity.set(finding.severity, (bySeverity.get(finding.severity) ?? 0) + 1);
    const counts = [...bySeverity.entries()].map(([severity, count]) => `${count} ${severity}`).join(", ");
    findings.splice(MAX_FINDINGS, findings.length - MAX_FINDINGS, {
      severity: "info",
      title: `${rest.length} more finding(s) below the top ${MAX_FINDINGS} (${counts})`,
      detail:
        "Capped so the briefing stays readable: the highest-severity findings come first. The holder table below is complete and carries every token's own data.",
      mints: rest.flatMap((finding) => finding.mints),
      sources: [],
    });
  }

  const solValueUsd = input.solPrice === null ? null : input.solPrice * input.solBalance;

  return {
    wallet,
    generatedAt: now.toISOString(),
    totalValueUsd,
    pricedHoldings: priced.length,
    unpricedHoldings: views.length - priced.length,
    solBalance: input.solBalance,
    solValueUsd,
    holdings: views,
    findings,
    dataGaps,
  };
}

/** Fetch what buildMemo needs, then judge it. */
export async function scanWallet(wallet: string): Promise<Memo> {
  const [allHoldings, balanceLamports, index] = await Promise.all([
    tokenHoldings(wallet),
    solBalance(wallet),
    solanaMintIndex(),
  ]);

  // Fold wrapped SOL into the wallet's SOL balance rather than treating it as
  // one more token.
  const wrapped = allHoldings.find((holding) => holding.mint === SOL_MINT);
  const holdings = allHoldings.filter((holding) => holding.mint !== SOL_MINT);
  const solTotal = balanceLamports + (wrapped?.amount ?? 0);

  const coinIds = holdings
    .map((holding) => index.get(holding.mint)?.id)
    .filter((id): id is string => typeof id === "string");

  const quotes = await marketsFor(coinIds);
  let solPrice: number | null = null;
  try {
    solPrice = (await simplePrice(["solana"])).get("solana") ?? null;
  } catch {
    solPrice = null;
  }

  return buildMemo({ wallet, holdings, solBalance: solTotal, solPrice, quotes, index });
}

export function memoToMarkdown(memo: Memo): string {
  const lines: string[] = [];
  lines.push(`# LongTail Scout — ${memo.wallet}`);
  lines.push("");
  lines.push(`Generated ${memo.generatedAt}`);
  lines.push("");
  lines.push(`- Priced value: ${formatUsd(memo.totalValueUsd)} across ${memo.pricedHoldings} tokens`);
  lines.push(`- Unpriced tokens: ${memo.unpricedHoldings}`);
  if (memo.solValueUsd !== null) {
    lines.push(`- SOL: ${memo.solBalance.toFixed(4)} (${formatUsd(memo.solValueUsd)}), not counted above`);
  }
  lines.push("");
  lines.push("## Agent briefing");
  lines.push("");
  if (memo.findings.length === 0) lines.push("No findings: every priced holding passed the rules.");
  for (const finding of memo.findings) {
    lines.push(`### [${finding.severity}] ${finding.title}`);
    lines.push(finding.detail);
    for (const source of finding.sources) lines.push(`source: ${source.url}`);
    lines.push("");
  }
  lines.push("## Holdings");
  lines.push("");
  lines.push("| token | amount | price | value | 24h | 7d | mcap | share | source |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const view of memo.holdings.slice(0, 25)) {
    const pct = (value: number | null) => (value === null ? "-" : `${value.toFixed(2)}%`);
    lines.push(
      `| ${view.symbol} | ${view.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })} | ${
        view.priceUsd === null ? "-" : `$${view.priceUsd.toPrecision(4)}`
      } | ${view.valueUsd === null ? "-" : formatUsd(view.valueUsd)} | ${pct(view.change24h)} | ${pct(
        view.change7d,
      )} | ${view.marketCap === null ? "-" : formatUsd(view.marketCap)} | ${pct(
        view.shareOfPortfolio === null ? null : view.shareOfPortfolio * 100,
      )} | ${view.sources[0]?.url ?? "-"} |`,
    );
  }
  if (memo.dataGaps.length > 0) {
    lines.push("");
    lines.push("## Data gaps");
    for (const gap of memo.dataGaps) lines.push(`- ${gap}`);
  }
  lines.push("");
  lines.push("Data by CoinGecko. Onchain balances read over Solana JSON-RPC.");
  return lines.join("\n");
}

export { formatUsd };
