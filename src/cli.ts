/**
 * `node src/cli.ts <wallet>`            one memo, markdown to stdout
 * `node src/cli.ts <wallet> --json`     the memo as JSON
 * `node src/cli.ts <wallet> --watch 300` rescan every 300s, log new findings
 *
 * The watch mode is the agent acting on its own: it keeps the previous verdict
 * in memory and appends only findings that were not there last time, so the
 * alert log stays readable.
 */

import "./env.ts";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { scanWallet, memoToMarkdown, type Finding } from "./agent.ts";
import { isSolanaAddress } from "./solana.ts";

type Options = {
  wallet: string;
  json: boolean;
  watch: number | null;
  out: string | null;
};

function parseArgs(argv: string[]): Options {
  const wallet = argv.find((arg) => !arg.startsWith("--") && isSolanaAddress(arg));
  if (!wallet) {
    throw new Error(
      "usage: node src/cli.ts <solana-wallet> [--json] [--watch <seconds>] [--out <file>]",
    );
  }
  const json = argv.includes("--json");
  const watchIndex = argv.indexOf("--watch");
  const outIndex = argv.indexOf("--out");
  const watch = watchIndex === -1 ? null : Number(argv[watchIndex + 1] ?? "300");
  const out = outIndex === -1 ? null : (argv[outIndex + 1] ?? null);
  if (watch !== null && (!Number.isFinite(watch) || watch < 15)) {
    throw new Error("--watch needs a number of seconds of at least 15");
  }
  return { wallet, json, watch, out };
}

function keyOf(finding: Finding): string {
  return `${finding.severity}:${finding.title}:${finding.mints.join(",")}`;
}

async function runOnce(options: Options): Promise<string> {
  const memo = await scanWallet(options.wallet);
  const text = options.json ? JSON.stringify(memo, null, 2) : memoToMarkdown(memo);
  if (options.out) {
    await mkdir(dirname(resolve(options.out)), { recursive: true });
    await writeFile(options.out, text);
  }
  return text;
}

async function runWatch(options: Options): Promise<void> {
  const logPath = options.out ?? "out/alerts.log";
  await mkdir(dirname(resolve(logPath)), { recursive: true });
  let seen = new Set<string>();

  const tick = async (): Promise<void> => {
    try {
      const memo = await scanWallet(options.wallet);
      const fresh = memo.findings.filter((finding) => !seen.has(keyOf(finding)));
      const stamp = new Date().toISOString();
      for (const finding of fresh) {
        const line = `${stamp}\t${finding.severity}\t${finding.title}\t${finding.sources
          .map((source) => source.url)
          .join(" ")}`;
        await appendFile(logPath, `${line}\n`);
        console.log(line);
        seen.add(keyOf(finding));
      }
      if (fresh.length === 0) console.log(`${stamp}\tno new findings`);
      seen = new Set(memo.findings.map(keyOf));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = `${new Date().toISOString()}\terror\t${message}`;
      await appendFile(logPath, `${line}\n`);
      console.error(line);
    }
  };

  await tick();
  if (options.watch === null) return;
  setInterval(tick, options.watch * 1000);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.watch === null) {
    const text = await runOnce(options);
    if (!options.out) console.log(text);
  } else {
    await runWatch(options);
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`scout: ${message}`);
  process.exit(1);
}
