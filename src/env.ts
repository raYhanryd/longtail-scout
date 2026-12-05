/**
 * Loads `.env` before anything reads `process.env`.
 *
 * Import it first in an entrypoint (`import "./env.ts";`); ES modules evaluate
 * imports in the order they are written, so the file is populated before the
 * CoinGecko and Solana modules capture their settings.
 */

import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");