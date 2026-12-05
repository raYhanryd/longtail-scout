/**
 * Just enough Solana JSON-RPC to answer "what is this wallet holding".
 *
 * No SDK: the two calls we need are getTokenAccountsByOwner (jsonParsed, so the
 * node does the decoding) and getBalance. Both work against the public endpoint
 * with no key, which keeps the whole project at $0 to run.
 */

const RPC_URL = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const TIMEOUT_MS = 25_000;

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export type TokenHolding = {
  mint: string;
  amount: number;
  decimals: number;
};

type RpcResponse<T> = { result?: T; error?: { code: number; message: string } };

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Solana RPC unreachable (${RPC_URL}): ${reason}`);
    }

    const body = (await response.json()) as RpcResponse<T>;
    if (body.error) {
      if (body.error.code === 429 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        continue;
      }
      throw new Error(`Solana RPC ${method}: ${body.error.message}`);
    }
    if (body.result === undefined) throw new Error(`Solana RPC ${method}: empty result`);
    return body.result;
  }
  throw new Error(`Solana RPC ${method}: rate limited twice, try again shortly`);
}

type ParsedTokenAccount = {
  account: {
    data: {
      parsed: {
        info: {
          mint: string;
          tokenAmount: { uiAmount: number | null; decimals: number };
        };
      };
    };
  };
};

async function tokenAccountsForProgram(owner: string, programId: string): Promise<TokenHolding[]> {
  const result = await rpc<{ value: ParsedTokenAccount[] }>("getTokenAccountsByOwner", [
    owner,
    { programId },
    { encoding: "jsonParsed" },
  ]);

  const holdings: TokenHolding[] = [];
  for (const entry of result.value) {
    const info = entry.account.data.parsed.info;
    const amount = info.tokenAmount.uiAmount ?? 0;
    if (amount <= 0) continue;
    holdings.push({ mint: info.mint, amount, decimals: info.tokenAmount.decimals });
  }
  return holdings;
}

/** Every non-zero SPL token balance, across both token programs, deduped by mint. */
export async function tokenHoldings(owner: string): Promise<TokenHolding[]> {
  const [legacy, token2022] = await Promise.all([
    tokenAccountsForProgram(owner, TOKEN_PROGRAM),
    tokenAccountsForProgram(owner, TOKEN_2022_PROGRAM),
  ]);

  const byMint = new Map<string, TokenHolding>();
  for (const holding of [...legacy, ...token2022]) {
    const existing = byMint.get(holding.mint);
    if (existing) existing.amount += holding.amount;
    else byMint.set(holding.mint, { ...holding });
  }
  return [...byMint.values()].sort((a, b) => b.amount - a.amount);
}

/** Lamports -> SOL. */
export async function solBalance(owner: string): Promise<number> {
  const result = await rpc<{ value: number }>("getBalance", [owner]);
  return result.value / 1_000_000_000;
}

export function isSolanaAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const rpcSource = { label: "Solana RPC: getTokenAccountsByOwner", url: RPC_URL };
