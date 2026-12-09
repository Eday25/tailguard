// TailGuard agent CLI.
//
//   node apps/agent/src/index.ts <mint> [mint...]   one live cycle, persisted
//   node apps/agent/src/index.ts                    cycle over watchlist
//                                                   (TAILGUARD_WATCHLIST or DB)
//   node apps/agent/src/index.ts --watch [--interval-min 15]
//                                                   scheduler loop (autonomous)
//   node apps/agent/src/index.ts --discover [n]     long-tail candidates from
//                                                   CoinGecko trending/new pools
//   node apps/agent/src/index.ts --add <mint> | --remove <mint>
//   node apps/agent/src/index.ts --list | --alerts | --history <mint>
//   node apps/agent/src/index.ts --memo             devnet Memo anchor log
//   node apps/agent/src/index.ts --memo-test [mint] anchor latest snapshot
//                                                   (manual test, labelled)
//   node apps/agent/src/index.ts --fixture          synthetic fixtures ONLY
//
// Flags: --db <path> (default data/tailguard.sqlite), --no-store, --no-rpc,
// --no-memo (skip devnet Memo anchoring on risk-level changes).
// The CoinGecko key comes from .env / COINGECKO_API_KEY and is never printed.

import { join } from "node:path";
import { CoinGeckoClient } from "../../../packages/core/src/coingecko.ts";
import { longTailCandidates } from "../../../packages/core/src/discover.ts";
import { fetchMintAuthorities } from "../../../packages/core/src/solana.ts";
import { scoreToken } from "../../../packages/core/src/scoring.ts";
import type { RiskReport } from "../../../packages/core/src/types.ts";
import { runCycle, type CycleResult } from "./cycle.ts";
import { devnetKeypairPath, loadEnv, repoRoot } from "./env.ts";
import { anchorAndRecord } from "./anchor.ts";
import { loadOrCreateKeypair } from "./memo.ts";
import { startScheduler } from "./scheduler.ts";
import { SnapshotStore } from "./store.ts";

loadEnv();

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(name);
const flagValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
// Positional args = values not consumed as a flag value.
const VALUE_FLAGS = new Set(["--db", "--interval-min", "--add", "--remove", "--history", "--discover", "--memo-test"]);
const positional = args.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(args[i - 1] ?? ""));

function openStore(): SnapshotStore {
  const dbPath = flagValue("--db") ?? process.env.TAILGUARD_DB ?? join(repoRoot(), "data", "tailguard.sqlite");
  return new SnapshotStore(dbPath);
}

function printReport(r: RiskReport): void {
  console.log(`\n${r.brief}  (confidence ${(r.confidence * 100).toFixed(0)}%, at ${r.observedAt})`);
  for (const f of r.factors) {
    const pts = f.missing ? "  n/a" : `${f.points.toFixed(1).padStart(5)}/${f.maxPoints}`;
    console.log(`  [${pts}] ${f.label}: ${f.value}  <${f.source}>`);
  }
}

function printCycle(result: CycleResult): void {
  for (const e of result.entries) {
    if (!e.ok || !e.report) {
      console.log(`\nFAILED ${e.address}: ${e.error}`);
      continue;
    }
    printReport(e.report);
    if (e.snapshotId !== undefined) {
      console.log(`  snapshot #${e.snapshotId} stored${e.rpcChecked ? ", authority cross-checked via Solana RPC" : ""}`);
    }
    if (e.deltaBrief) console.log(`  delta: ${e.deltaBrief}`);
    if (e.alert) console.log(`  *** ALERT: risk level ${e.alert.prevLevel} -> ${e.alert.newLevel} ***`);
    if (e.memo) console.log(`  devnet Memo anchor: ${e.memo.status}${e.memo.signature ? ` https://explorer.solana.com/tx/${e.memo.signature}?cluster=devnet` : ""}`);
  }
  console.log(`\ncycle ${result.cycleId ?? "-"}: ${result.ok} ok, ${result.failed} failed, ${result.startedAt} -> ${result.finishedAt}`);
}

function requireClient(): CoinGeckoClient {
  const client = new CoinGeckoClient();
  if (!client.hasKey) {
    console.error("COINGECKO_API_KEY is not set. Copy .env.example to .env and add your key.");
    process.exit(1);
  }
  return client;
}

async function cycleOnce(addresses: string[]): Promise<void> {
  const client = requireClient();
  const store = flag("--no-store") ? null : openStore();
  try {
    const kp = flag("--no-memo") ? null : loadOrCreateKeypair(devnetKeypairPath());
    const result = await runCycle(addresses, {
      client,
      store,
      fetchAuthorities: flag("--no-rpc") ? null : (a) => fetchMintAuthorities(a),
      onLevelChange: kp
        ? async ({ snapshot, report, prevLevel, snapshotId }) =>
            anchorAndRecord(store, kp, { snapshot, report, prevLevel, kind: "level-change" }, snapshotId, (m) => console.log(m))
        : undefined,
      log: (m) => console.log(m),
    });
    printCycle(result);
    if (result.ok === 0) process.exitCode = 1;
  } finally {
    store?.close();
  }
}

async function main(): Promise<void> {
  if (flag("--fixture")) {
    console.log("FIXTURE MODE — synthetic test data only, not real tokens or live results.");
    const { healthyToken, rugToken } = await import("../../../packages/core/test/fixtures.ts");
    printReport(scoreToken(healthyToken));
    printReport(scoreToken(rugToken));
    return;
  }

  if (flag("--add") || flag("--remove")) {
    const store = openStore();
    const target = flagValue("--add") ?? flagValue("--remove");
    if (!target) { console.error("usage: --add <mint> | --remove <mint>"); process.exitCode = 1; store.close(); return; }
    if (flag("--add")) { store.addWatch(target); console.log(`watching ${target}`); }
    else console.log(store.removeWatch(target) ? `removed ${target}` : `not watched: ${target}`);
    store.close();
    return;
  }

  if (flag("--list") || flag("--alerts") || flag("--history")) {
    const store = openStore();
    if (flag("--list")) {
      const latest = new Map(store.latestAll().map((s) => [s.address, s]));
      for (const w of store.listWatch()) {
        const s = latest.get(w.address);
        console.log(s
          ? `${s.symbol.padEnd(12)} ${String(s.score).padStart(5)}/100 ${s.level.padEnd(8)} ${w.address}  (${s.observedAt})`
          : `${(w.symbol ?? "?").padEnd(12)} no snapshot yet  ${w.address}`);
      }
      console.log(`\n${store.countSnapshots()} snapshots stored; last cycles:`);
      for (const c of store.listCycles(5)) {
        console.log(`  cycle ${c.id}: ${c.started_at} ok=${c.tokens_ok} failed=${c.tokens_failed}`);
      }
    } else if (flag("--alerts")) {
      const alerts = store.listAlerts(20);
      if (alerts.length === 0) console.log("no alerts yet");
      for (const a of alerts) console.log(`[${a.observedAt}] ${a.symbol} ${a.prevLevel} -> ${a.newLevel}: ${a.deltaBrief}`);
    } else {
      const target = flagValue("--history");
      if (!target) { console.error("usage: --history <mint>"); process.exitCode = 1; store.close(); return; }
      for (const s of store.history(target, 20)) {
        console.log(`#${s.id} ${s.observedAt} ${s.symbol} ${s.score}/100 ${s.level}${s.deltaBrief ? ` — ${s.deltaBrief}` : ""}`);
      }
    }
    store.close();
    return;
  }

  if (flag("--memo") || flag("--memo-test")) {
    const store = openStore();
    try {
      if (flag("--memo-test")) {
        const target = flagValue("--memo-test");
        const latest = target ? store.latest(target) : store.latestAll()[0];
        if (!latest) { console.error("no snapshot stored yet; run a cycle first"); process.exitCode = 1; return; }
        const kp = loadOrCreateKeypair(devnetKeypairPath());
        console.log(`manual Memo anchor test for ${latest.symbol} (latest stored snapshot #${latest.id}, ${latest.observedAt}; NOT a level change)`);
        console.log(`devnet agent: ${kp.address}`);
        const outcome = await anchorAndRecord(
          store, kp,
          { snapshot: latest.snapshot, report: latest.report, prevLevel: null, kind: "manual-test" },
          latest.id, (m) => console.log(m),
        );
        console.log(`anchor status: ${outcome.status}`);
        if (outcome.signature) console.log(`signature: ${outcome.signature}\n${outcome.explorerUrl}`);
        if (outcome.error) console.log(`error: ${outcome.error}`);
        if (outcome.status === "failed") process.exitCode = 1;
      } else {
        const anchors = store.listMemoAnchors(20);
        if (anchors.length === 0) console.log("no memo anchors yet");
        for (const a of anchors) {
          console.log(`[${a.createdAt}] ${a.symbol} ${a.kind} ${a.prevLevel ?? "-"} -> ${a.newLevel} score=${a.score} status=${a.status}` +
            (a.signature ? ` https://explorer.solana.com/tx/${a.signature}?cluster=devnet` : "") +
            (a.error ? ` error=${a.error}` : ""));
        }
      }
    } finally { store.close(); }
    return;
  }

  if (flag("--discover")) {
    const client = requireClient();
    const n = Number(flagValue("--discover")) || 10;
    const [trending, fresh] = await Promise.all([
      client.trendingPools().catch((e: unknown) => { console.log(`trending_pools failed: ${String(e)}`); return null; }),
      client.newPools().catch((e: unknown) => { console.log(`new_pools failed: ${String(e)}`); return null; }),
    ]);
    const candidates = longTailCandidates([trending, fresh], { limit: n });
    console.log("long-tail candidates (pool reserve $5k-$1M, from CoinGecko trending/new Solana pools):");
    for (const c of candidates) {
      console.log(`  ${c.poolName.padEnd(28)} reserve $${Math.round(c.reserveUsd ?? 0).toLocaleString()}  vol24h $${Math.round(c.volume24hUsd ?? 0).toLocaleString()}  ${c.address}`);
    }
    if (candidates.length === 0) console.log("  (none in band right now)");
    return;
  }

  // Default: one cycle, or the scheduler loop with --watch.
  const envWatch = (process.env.TAILGUARD_WATCHLIST ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let addresses = positional.filter((a) => a.length >= 32);
  if (addresses.length === 0) addresses = envWatch;
  if (addresses.length === 0 && !flag("--no-store")) {
    const store = openStore();
    addresses = store.listWatch().map((w) => w.address);
    store.close();
  }
  if (addresses.length === 0) {
    console.error("No tokens given. Pass mint addresses, set TAILGUARD_WATCHLIST, or --add a mint. Try --discover.");
    process.exitCode = 1;
    return;
  }

  if (!flag("--watch")) {
    await cycleOnce(addresses);
    return;
  }
  const intervalMin = Number(flagValue("--interval-min") ?? process.env.TAILGUARD_INTERVAL_MIN ?? 15);
  console.log(`TailGuard scheduler: ${addresses.length} token(s), every ${intervalMin} min. Ctrl-C to stop.`);
  const scheduler = startScheduler({
    intervalMs: intervalMin * 60_000,
    log: (m) => console.log(m),
    run: async () => {
      console.log(`\n--- cycle at ${new Date().toISOString()} ---`);
      await cycleOnce(addresses);
    },
  });
  process.on("SIGINT", () => { scheduler.stop(); console.log("\nstopped."); process.exit(0); });
  await new Promise(() => {}); // scheduler keeps the process alive
}

await main();
