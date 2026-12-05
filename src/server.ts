/**
 * The dashboard's server: one GET /api/scan, static files, nothing else.
 * It exists so the CoinGecko key stays server-side and the browser never talks
 * to a third party with it.
 */

import "./env.ts";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { scanWallet } from "./agent.ts";
import { isSolanaAddress } from "./solana.ts";

const PORT = Number(process.env.PORT ?? 5173);
const PUBLIC_DIR = new URL("../public/", import.meta.url).pathname;
const MONTH = 60 * 60 * 1000;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);

  if (url.pathname === "/api/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/api/scan") {
    const wallet = (url.searchParams.get("wallet") ?? "").trim();
    if (!isSolanaAddress(wallet)) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "That is not a Solana wallet address." }));
      return;
    }
    try {
      const memo = await scanWallet(wallet);
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(memo));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: message }));
    }
    return;
  }

  const relative = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const filePath = join(PUBLIC_DIR, normalize(relative));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      "content-type": TYPES[extname(filePath)] ?? "application/octet-stream",
      "cache-control": "public, max-age=" + Math.floor(MONTH / 1000),
    });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not found");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`LongTail Scout on http://127.0.0.1:${PORT}`);
});
