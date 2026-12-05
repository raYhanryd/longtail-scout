import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMemo } from "../src/agent.ts";
import type { MarketQuote } from "../src/coingecko.ts";
import type { TokenHolding } from "../src/solana.ts";

const NOW = new Date("2026-12-05T00:00:00Z");

function quote(partial: Partial<MarketQuote> & { id: string }): MarketQuote {
  return {
    symbol: partial.id,
    name: partial.id,
    current_price: 1,
    market_cap: 10_000_000,
    total_volume: 1_000_000,
    price_change_percentage_24h: 0,
    price_change_percentage_7d_in_currency: 0,
    last_updated: null,
    source: { label: partial.id, url: `https://www.coingecko.com/en/coins/${partial.id}` },
    ...partial,
  };
}

function memoFor(holdings: TokenHolding[], quotes: MarketQuote[]) {
  return buildMemo({
    wallet: "TestWallet111111111111111111111111111111",
    holdings,
    solBalance: 1,
    solPrice: 100,
    quotes: new Map(quotes.map((row) => [row.id, row])),
    index: new Map(
      quotes.map((row) => [
        `mint-${row.id}`,
        { id: row.id, symbol: row.symbol, name: row.name },
      ]),
    ),
    now: NOW,
  });
}

test("thin volume against market cap is a high finding", () => {
  const memo = memoFor(
    [{ mint: "mint-thin", amount: 1_000, decimals: 6 }],
    [quote({ id: "thin", market_cap: 10_000_000, total_volume: 2_000 })],
  );
  const finding = memo.findings.find((entry) => entry.title.includes("liquidity"));
  assert.ok(finding, "expected a liquidity finding");
  assert.equal(finding.severity, "high");
});

test("a 50%+ single-token share is flagged", () => {
  const memo = memoFor(
    [
      { mint: "mint-big", amount: 100, decimals: 6 },
      { mint: "mint-small", amount: 1, decimals: 6 },
    ],
    [quote({ id: "big", current_price: 100 }), quote({ id: "small", current_price: 1 })],
  );
  const finding = memo.findings.find((entry) => entry.title.includes("of the priced portfolio"));
  assert.ok(finding, "expected a concentration finding");
  assert.equal(finding.severity, "warn");
});

test("stablecoin off peg is a high finding", () => {
  const memo = memoFor(
    [{ mint: "mint-usd-coin", amount: 1_000, decimals: 6 }],
    [quote({ id: "usd-coin", symbol: "usdc", current_price: 0.92 })],
  );
  const finding = memo.findings.find((entry) => entry.title.includes("off its peg"));
  assert.ok(finding, "expected a peg finding");
  assert.equal(finding.severity, "high");
});

test("tokens CoinGecko does not index are a data gap, not a price", () => {
  const memo = memoFor([{ mint: "mint-unknown", amount: 5, decimals: 0 }], []);
  assert.equal(memo.totalValueUsd, 0);
  assert.equal(memo.unpricedHoldings, 1);
  assert.equal(memo.dataGaps.length, 1);
  assert.equal(memo.holdings[0].priceUsd, null);
});

test("a 7-day drop of 25% or more is high, and sources ride along", () => {
  const memo = memoFor(
    [{ mint: "mint-dump", amount: 10, decimals: 0 }],
    [quote({ id: "dump", current_price: 2, price_change_percentage_7d_in_currency: -31 })],
  );
  const finding = memo.findings.find((entry) => entry.title.includes("7 days"));
  assert.ok(finding, "expected a drawdown finding");
  assert.equal(finding.severity, "high");
  assert.match(finding.sources[0].url, /coingecko\.com\/en\/coins\/dump$/);
});
