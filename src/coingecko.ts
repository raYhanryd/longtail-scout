/**
 * CoinGecko REST client.
 *
 * Two things matter for this product:
 *  - every number we show must carry the URL it came from, so callers get
 *    `{ value, source }` pairs rather than bare numbers;
 *  - it has to work with no key (public API, tight rate limit) and get better
 *    with one, so the key is optional and never logged.
 *
 * The coins list is cached on disk for a day: it is ~4 MB and it is what turns
 * a Solana mint address into a CoinGecko coin id, which is the whole trick
 * behind pricing tokens that no price feed covers.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const PLAN = (process.env.COINGECKO_PLAN ?? "demo").toLowerCase();
// A pro key only works against the pro host, so the plan picks the host too.
const BASE =
  process.env.COINGECKO_BASE ??
  (PLAN === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3");
const KEY = process.env.COINGECKO_API_KEY ?? "";
const CACHE_DIR = process.env.SCOUT_CACHE_DIR ?? ".cache";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 25_000;

export type Source = { label: string; url: string };

type CoinsListEntry = {
  id: string;
  symbol: string;
  name: string;
  platforms?: Record<string, string>;
};

export type CoinMeta = { id: string; symbol: string; name: string; mint: string };

export type MarketRow = {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_7d_in_currency: number | null;
  last_updated: string | null;
};

export type MarketQuote = MarketRow & { source: Source };

export function coinUrl(id: string): Source {
  return { label: `CoinGecko: ${id}`, url: `https://www.coingecko.com/en/coins/${id}` };
}

function keyHeaders(): Record<string, string> {
  if (!KEY) return {};
  return PLAN === "pro" ? { "x-cg-pro-api-key": KEY } : { "x-cg-demo-api-key": KEY };
}

async function getJson<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
  const target = url.toString();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(target, {
        headers: { accept: "application/json", "user-agent": "longtail-scout/0.1", ...keyHeaders() },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`CoinGecko request failed (${target}): ${reason}`);
    }

    if (response.status === 429 && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      continue;
    }
    if (response.status === 429) {
      throw new Error(
        `CoinGecko rate limit hit (${target}). Set COINGECKO_API_KEY, or retry in a minute.`,
      );
    }
    if (!response.ok) {
      throw new Error(`CoinGecko ${response.status} ${response.statusText} (${target})`);
    }
    return (await response.json()) as T;
  }
  throw new Error(`CoinGecko request failed twice (${target})`);
}

async function readCache<T>(name: string): Promise<{ savedAt: number; value: T } | null> {
  try {
    const raw = await readFile(join(CACHE_DIR, name), "utf8");
    const parsed = JSON.parse(raw) as { savedAt: number; value: T };
    return typeof parsed?.savedAt === "number" ? parsed : null;
  } catch {
    return null;
  }
}

async function writeCache(name: string, value: unknown): Promise<void> {
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(join(CACHE_DIR, name), JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // A cache we cannot write is not an error: the next run refetches.
  }
}

/**
 * mint -> CoinGecko coin, built from the coins list's `platforms.solana`.
 * This is what makes an arbitrary SPL token priceable without an onchain
 * price oracle: if CoinGecko knows the mint, we know the coin id.
 */
export async function solanaMintIndex(): Promise<Map<string, CoinMeta>> {
  const cached = await readCache<CoinsListEntry[]>("coins-list.json");
  let coins: CoinsListEntry[];
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) {
    coins = cached.value;
  } else {
    coins = await getJson<CoinsListEntry[]>("/coins/list", { include_platform: "true" });
    await writeCache("coins-list.json", coins);
  }

  const index = new Map<string, CoinMeta>();
  for (const coin of coins) {
    const mint = coin.platforms?.solana;
    if (!mint) continue;
    index.set(mint, { id: coin.id, symbol: coin.symbol, name: coin.name, mint });
  }
  return index;
}

export async function marketsFor(ids: string[]): Promise<Map<string, MarketQuote>> {
  const unique = [...new Set(ids)].sort();
  const quotes = new Map<string, MarketQuote>();
  for (let start = 0; start < unique.length; start += 150) {
    const chunk = unique.slice(start, start + 150);
    const rows = await getJson<MarketRow[]>("/coins/markets", {
      vs_currency: "usd",
      ids: chunk.join(","),
      price_change_percentage: "24h,7d",
      per_page: 250,
      page: 1,
    });
    for (const row of rows) quotes.set(row.id, { ...row, source: coinUrl(row.id) });
  }
  return quotes;
}

export async function simplePrice(ids: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const raw = await getJson<Record<string, { usd?: number }>>("/simple/price", {
    ids: unique.join(","),
    vs_currencies: "usd",
  });
  const prices = new Map<string, number>();
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value.usd === "number") prices.set(id, value.usd);
  }
  return prices;
}
