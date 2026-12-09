// TailGuard dashboard server (node:http, zero dependencies).
//
//   npm run web            # http://127.0.0.1:4173
//   PORT=8080 HOST=0.0.0.0 npm run web
//
// Serves the dashboard from the SQLite snapshot store, plus:
//   GET  /api/state   JSON state (latest scores, alerts, memo anchors)
//   POST /api/run     run one live agent cycle over the watchlist
//   POST /api/watch   {address} add a mint and score it immediately
//
// PUBLIC HOSTING: set TAILGUARD_READ_ONLY=1. The POST endpoints above are
// unauthenticated by design for local use — exposed publicly they would let
// anyone spend the CoinGecko quota and trigger devnet signing. Read-only
// mode hides the controls and answers POSTs with 403; the agent keeps
// running separately (npm run agent:watch) against the same SQLite file.
// The CoinGecko key stays server-side in .env; it is never sent to browsers.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { CoinGeckoClient } from "../../../packages/core/src/coingecko.ts";
import { fetchMintAuthorities } from "../../../packages/core/src/solana.ts";
import { anchorAndRecord } from "../../agent/src/anchor.ts";
import { runCycle } from "../../agent/src/cycle.ts";
import { devnetKeypairPath, loadEnv, repoRoot } from "../../agent/src/env.ts";
import { loadOrCreateKeypair } from "../../agent/src/memo.ts";
import { SnapshotStore } from "../../agent/src/store.ts";
import { renderDashboard, type DashboardState } from "./render.ts";

loadEnv();

const PORT = Number(process.env.PORT ?? 4173);
const HOST = process.env.HOST ?? "127.0.0.1";
const READ_ONLY = process.env.TAILGUARD_READ_ONLY === "1";
const dbPath = process.env.TAILGUARD_DB ?? join(repoRoot(), "data", "tailguard.sqlite");
const store = new SnapshotStore(dbPath);

let agentAddress: string | null = null;
try {
  agentAddress = loadOrCreateKeypair(devnetKeypairPath()).address;
} catch {
  agentAddress = null; // dashboard still works without a devnet keypair
}

function state(selectedAddress?: string): DashboardState {
  const latest = store.latestAll();
  const selected =
    latest.find((s) => s.address === selectedAddress) ?? latest[0] ?? null;
  return {
    generatedAt: new Date().toISOString(),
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

let cycleRunning = false;

async function runLiveCycle(addresses: string[]): Promise<string> {
  if (cycleRunning) throw new Error("a cycle is already running; try again in a few seconds");
  const client = new CoinGeckoClient();
  if (!client.hasKey) {
    throw new Error("COINGECKO_API_KEY is not set on the server (.env); dashboard is read-only without it");
  }
  cycleRunning = true;
  try {
    const kp = loadOrCreateKeypair(devnetKeypairPath());
    const result = await runCycle(addresses, {
      client,
      store,
      fetchAuthorities: (a) => fetchMintAuthorities(a),
      onLevelChange: async ({ snapshot, report, prevLevel, snapshotId }) =>
        anchorAndRecord(
          store, kp,
          { snapshot, report, prevLevel, kind: "level-change" },
          snapshotId,
          (m) => console.log(m),
        ),
      log: (m) => console.log(m),
    });
    const alerts = result.entries.filter((e) => e.alert);
    return (
      `Cycle ${result.cycleId ?? "-"} done: ${result.ok} scored, ${result.failed} failed` +
      (alerts.length
        ? `; ${alerts.length} risk-level change(s) — devnet Memo anchor attempted, see anchor log.`
        : "; no risk-level changes.") +
      " Reloading…"
    );
  } finally {
    cycleRunning = false;
  }
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}
const sendJson = (res: ServerResponse, status: number, obj: unknown) =>
  send(res, status, "application/json", JSON.stringify(obj));

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16_384) throw new Error("request body too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/") {
      send(res, 200, "text/html; charset=utf-8",
        renderDashboard(state(url.searchParams.get("token") ?? undefined), { readOnly: READ_ONLY }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      const s = state(url.searchParams.get("token") ?? undefined);
      sendJson(res, 200, {
        generatedAt: s.generatedAt,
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
      });
      return;
    }
    if (req.method === "POST" && READ_ONLY) {
      sendJson(res, 403, { error: "read-only public demo: agent cycles run server-side on a schedule, not from visitor requests" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/run") {
      const addresses = store.listWatch().map((w) => w.address);
      if (addresses.length === 0) throw new Error("watchlist is empty; add a mint first");
      sendJson(res, 200, { message: await runLiveCycle(addresses) });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/watch") {
      const body = await readJson(req);
      const address = String(body.address ?? "").trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
        sendJson(res, 400, { error: "address is not a valid Solana mint (base58, 32–44 chars)" });
        return;
      }
      store.addWatch(address);
      sendJson(res, 200, { message: await runLiveCycle([address]) });
      return;
    }
    sendJson(res, 404, { error: "not found" });
  } catch (e) {
    sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`TailGuard dashboard: http://${HOST}:${PORT}  (${READ_ONLY ? "READ-ONLY public mode" : "interactive local mode"}; data by CoinGecko; Ctrl-C to stop)`);
});
