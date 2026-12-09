// Export a read-only static snapshot of the dashboard for public hosting
// (e.g. beacon.host static sites, GitHub Pages, any file host).
//
//   node deploy/export-static.ts [outDir]     # default deploy/dist-static
//
// Why static: the interactive server has unauthenticated POST endpoints
// (run cycle / add mint) that spend CoinGecko quota and trigger devnet
// signing — fine on localhost, never safe on the public internet. A static
// snapshot contains only already-computed scores/evidence/alerts: no API
// key, no keypair, no endpoint a visitor can abuse, zero quota per view.
// The page is labelled with the exact data-as-of and export timestamps.
// Refresh = run an agent cycle, re-export, re-publish (same URL).
//
// This script deliberately does NOT load .env: the CoinGecko key is never
// read here, so it cannot leak into the exported files.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { devnetKeypairPath, repoRoot } from "../apps/agent/src/env.ts";
import { loadOrCreateKeypair } from "../apps/agent/src/memo.ts";
import { SnapshotStore } from "../apps/agent/src/store.ts";
import { renderDashboard, type DashboardState } from "../apps/web/src/render.ts";

const outDir = process.argv[2] ?? join(repoRoot(), "deploy", "dist-static");
const dbPath = process.env.TAILGUARD_DB ?? join(repoRoot(), "data", "tailguard.sqlite");
const store = new SnapshotStore(dbPath);

let agentAddress: string | null = null;
if (existsSync(devnetKeypairPath())) {
  try {
    agentAddress = loadOrCreateKeypair(devnetKeypairPath()).address; // public address only
  } catch {
    agentAddress = null;
  }
}

const exportedAt = new Date().toISOString();
const latest = store.latestAll();
const dataAsOf = latest.length
  ? latest.map((s) => s.observedAt).sort().at(-1)!
  : null;

function fmtWib(iso: string): string {
  const wib = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(iso));
  return `${wib} WIB (${iso.replace("T", " ").slice(0, 16)} UTC)`;
}

const banner =
  `<b>Read-only public demo — static snapshot.</b> ` +
  (dataAsOf
    ? `Scores below were computed by the TailGuard agent from live CoinGecko data observed <b>${fmtWib(dataAsOf)}</b>; ` +
      `this page was exported ${fmtWib(exportedAt)}. `
    : `No agent snapshots yet at export time ${fmtWib(exportedAt)}. `) +
  `The agent itself runs server-side on a schedule (CoinGecko API key and devnet keypair never leave that server); ` +
  `this copy has no controls and makes no API calls, so it cannot spend quota. ` +
  `Run the repo locally for the interactive dashboard (add mints, run cycles).`;

function state(selectedAddress?: string): DashboardState {
  const selected =
    latest.find((s) => s.address === selectedAddress) ?? latest[0] ?? null;
  return {
    generatedAt: exportedAt,
    watchlist: store.listWatch(),
    latest,
    selected,
    history: selected ? store.history(selected.address, 20) : [],
    alerts: store.listAlerts(20),
    memoAnchors: store.listMemoAnchors(20),
    cycles: store.listCycles(10),
    snapshotCount: store.countSnapshots(),
    agentAddress,
  };
}

const opts = {
  readOnly: true,
  banner,
  tokenHref: (a: string) => `token-${a}.html`,
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

writeFileSync(join(outDir, "index.html"), renderDashboard(state(), opts));
for (const t of latest) {
  writeFileSync(join(outDir, `token-${t.address}.html`), renderDashboard(state(t.address), opts));
}

// Machine-readable copy of the same read-only state (judges / API-shaped demo).
const s = state();
writeFileSync(
  join(outDir, "state.json"),
  JSON.stringify(
    {
      generatedAt: exportedAt,
      dataAsOf,
      readOnlySnapshot: true,
      attribution: "Data by CoinGecko (https://www.coingecko.com)",
      watchlist: s.watchlist,
      latest: s.latest.map((t) => ({
        address: t.address, symbol: t.symbol, score: t.score, level: t.level,
        confidence: t.confidence, observedAt: t.observedAt,
        brief: t.report.brief, deltaBrief: t.deltaBrief, factors: t.report.factors,
        snapshot: t.snapshot,
      })),
      alerts: s.alerts,
      memoAnchors: s.memoAnchors,
      cycles: s.cycles,
      snapshotCount: s.snapshotCount,
      agentDevnetAddress: s.agentAddress,
    },
    null,
    2,
  ),
);

console.log(
  `static snapshot -> ${outDir} (${latest.length} tokens, data as of ${dataAsOf ?? "none"}, exported ${exportedAt})`,
);
