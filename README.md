# LongTail Scout

A due-diligence agent for Solana wallets. Paste an address; it reads every SPL balance over Solana
RPC, prices each mint through CoinGecko, and writes a risk memo where **every figure links to the
CoinGecko coin it came from**.

Built for the Coingecko API × Superteam "Long Tail" hackathon, AI Agents track, between 1 and 15
December 2026. Nothing in this repo predates 1 December 2026.

![The agent briefing: per-token findings, each linked to CoinGecko](docs/screenshots/01-briefing.png)

## The problem it solves

A Solana wallet is usually a pile of long-tail tokens that no portfolio tracker covers well: airdrops
you never claimed to want, pump.fun mints, tokenized stocks, three versions of the same memecoin.
Existing trackers show a dollar number and stop. They do not tell you that 62% of the "value" sits in
a token whose 24h volume is 0.3% of its market cap, or that a third of the mints have no market data
at all and the total is therefore fiction.

LongTail Scout answers the question a holder actually has — *what in here would hurt me, and where is
the number from* — and it never invents a price.

## Quick start

Requires Node.js 22 or newer. No dependencies, no build step, no install.

```bash
git clone <this repo> && cd longtail-scout
node --test test/*.test.ts            # 5 unit tests over the rules
node src/cli.ts <solana-wallet>       # markdown memo to stdout
node src/server.ts                    # dashboard on http://127.0.0.1:5173
```

Optional configuration — copy `.env.example` to `.env` and fill in what you have (the entrypoints read
`.env` from the current directory, so run them from the repo root):

| variable | purpose |
| --- | --- |
| `COINGECKO_API_KEY` | raises the rate limit and unlocks richer endpoints; without it the public API still works |
| `COINGECKO_PLAN` | `demo` (default) or `pro`, to match the key; `pro` also switches the host to `pro-api.coingecko.com` |
| `SOLANA_RPC_URL` | your own RPC; the public one works but throttles |
| `PORT` | dashboard port, bound to `127.0.0.1` |

Modes:

```bash
node src/cli.ts <wallet> --json                 # the memo as JSON
node src/cli.ts <wallet> --out out/memo.md      # write the memo to a file
node src/cli.ts <wallet> --watch 300            # rescan every 5 min, append only new findings
```

`--watch` is the agent running unattended: it keeps the last verdict in memory and appends a line to
`out/alerts.log` only for findings that were not there before, so the log stays readable instead of
repeating itself every cycle.

## What it checks

Each rule is a plain function over data the scanner already fetched, which is why they are unit
tested rather than eyeballed:

- **No price at all** — the mint is not in CoinGecko's Solana index. Reported as a data gap, never as
  a zero.
- **Liquidity** — 24h volume against market cap. Under 0.1% is high, under 1% is a warning, exactly
  zero volume is high.
- **Drawdown** — 7-day change at −12% (warning) and −25% (high).
- **Concentration** — any non-stable token above 50% of the priced portfolio.
- **Stablecoin peg drift** — a known stable quoted outside $0.99–$1.01.
- **Micro cap** — below $1M market cap, where one wallet can move the price.

Findings are capped at 12, highest severity first, so the briefing stays readable; the holdings table
below it is always complete.

## How CoinGecko API is used

CoinGecko is the pricing layer, not decoration. Three endpoints, all in `src/coingecko.ts`:

1. **`GET /coins/list?include_platform=true`** — the join key of the whole product. It carries each
   coin's Solana mint address under `platforms.solana`, so an arbitrary SPL mint can be resolved to a
   CoinGecko coin id even when no DEX price feed covers it. Cached on disk for 24 hours because the
   payload is ~4 MB.
2. **`GET /coins/markets`** — one batched call for every resolved coin, giving price, market cap, 24h
   volume and 24h/7d change. This is what drives every number in the memo and every finding.
3. **`GET /simple/price`** — SOL, for the wallet's own SOL balance, which is reported separately so it
   never double-counts wrapped SOL.

Every holding and every finding carries the `coingecko.com/en/coins/<id>` URL it was built from, and
the UI renders that link next to the number. The API key, when present, is read server-side only and
is never sent to the browser; `x-cg-demo-api-key` and `x-cg-pro-api-key` are chosen by
`COINGECKO_PLAN`.

Data is attributed in the dashboard footer and in every memo ("Data by CoinGecko"), following the
[attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana is used

`src/solana.ts` speaks JSON-RPC directly — no SDK, so there is nothing to install:

- **`getTokenAccountsByOwner`** with `jsonParsed` against **both** the legacy Token program and
  Token-2022, merged and deduped by mint, zero balances dropped.
- **`getBalance`** for SOL, with wrapped SOL (`So11111111111111111111111111111111111111112`) folded
  into that balance rather than priced as a separate token — the bug that makes other trackers report
  "WSOL down 20%" as if it were a bad holding.

Addresses are validated before any RPC call, and rate limits (HTTP 429 or RPC error 429) are retried
once with backoff, then surfaced as a readable message rather than a stack trace.

## Demo

A 104-second walkthrough of a live scan: [docs/demo/longtail-scout-demo.mp4](docs/demo/longtail-scout-demo.mp4).

## Screenshots

The same wallet, scrolled to the holdings: priced tokens, tokenized stocks, and the mints CoinGecko
cannot price, kept visibly separate instead of being shown as $0.

![Holdings table with per-token price, value, changes and CoinGecko links](docs/screenshots/02-holdings.png)

## Limits, stated plainly

- The public CoinGecko API rate-limits quickly; the scout retries once, then tells you to add a key. With a
  `pro` key it uses `pro-api.coingecko.com` instead, which is the only host that key works against.
- Mints CoinGecko does not index cannot be priced here by design — that is reported, not guessed.
- The memo is a screening tool, not investment advice, and it reads balances at one instant.
- Token-2022 account extensions (transfer fees, interest-bearing balances) are read as raw balances.

## License

MIT.
