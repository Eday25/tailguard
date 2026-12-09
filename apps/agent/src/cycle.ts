// One agent monitoring cycle: fetch -> cross-check -> score -> persist ->
// delta brief -> alert on risk-level change.
//
// Dependencies are injected so the whole cycle is unit-testable with a fake
// CoinGecko client and an in-memory store. One token failing (bad address,
// API hiccup) never aborts the rest of the watchlist.

import { deltaBrief, levelChanged } from "../../../packages/core/src/brief.ts";
import { normalizeToken } from "../../../packages/core/src/normalize.ts";
import { scoreToken } from "../../../packages/core/src/scoring.ts";
import type { MintAuthorities } from "../../../packages/core/src/solana.ts";
import type { RiskReport, TokenSnapshot } from "../../../packages/core/src/types.ts";
import type { SnapshotStore } from "./store.ts";

export interface TokenDataClient {
  token(address: string): Promise<unknown>;
  tokenPools(address: string): Promise<unknown>;
  tokenInfo(address: string): Promise<unknown>;
}

export interface CycleDeps {
  client: TokenDataClient;
  store: SnapshotStore | null;
  /** Solana RPC authority cross-check; omit/null to rely on CoinGecko info. */
  fetchAuthorities?: ((address: string) => Promise<MintAuthorities>) | null;
  /** Called on a risk-level change to anchor a Solana devnet Memo tx.
   *  Must not throw for anchor failures (record + report status instead);
   *  the cycle also guards against throws so anchoring can never break
   *  monitoring. */
  onLevelChange?: (info: {
    snapshot: TokenSnapshot;
    report: RiskReport;
    prevLevel: string;
    snapshotId: number | null;
  }) => Promise<{ signature: string | null; status: string }>;
  now?: () => Date;
  log?: (msg: string) => void;
}

export interface CycleEntry {
  address: string;
  ok: boolean;
  snapshot?: TokenSnapshot;
  report?: RiskReport;
  snapshotId?: number;
  deltaBrief?: string | null;
  alert?: { prevLevel: string; newLevel: string } | null;
  memo?: { signature: string | null; status: string } | null;
  rpcChecked?: boolean;
  error?: string;
}

export interface CycleResult {
  cycleId: number | null;
  startedAt: string;
  finishedAt: string;
  entries: CycleEntry[];
  ok: number;
  failed: number;
}

export async function runCycle(addresses: string[], deps: CycleDeps): Promise<CycleResult> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const startedAt = now().toISOString();
  if (deps.store) deps.store.recoverUnfinishedCycles();
  const cycleId = deps.store ? deps.store.startCycle(startedAt) : null;
  const entries: CycleEntry[] = [];

  for (const address of addresses) {
    try {
      const [token, pools, info, rpc] = await Promise.all([
        deps.client.token(address),
        deps.client.tokenPools(address),
        deps.client.tokenInfo(address).catch(() => undefined),
        deps.fetchAuthorities
          ? deps.fetchAuthorities(address).catch((e: unknown) => {
              log(`  RPC authority check failed for ${address}: ${String(e)} (falling back to CoinGecko info)`);
              return undefined;
            })
          : Promise.resolve(undefined),
      ]);
      const snapshot = normalizeToken(
        address,
        { token, pools, info, rpcAuthorities: rpc },
        now().toISOString(),
      );
      const report = scoreToken(snapshot);

      let snapshotId: number | undefined;
      let brief: string | null = null;
      let alert: CycleEntry["alert"] = null;
      if (deps.store) {
        const prev = deps.store.latest(address);
        if (prev) {
          brief = deltaBrief(prev.snapshot, snapshot, prev.report, report);
          if (levelChanged(prev.report, report)) {
            alert = { prevLevel: prev.report.level, newLevel: report.level };
          }
        }
        snapshotId = deps.store.saveSnapshot(snapshot, report, brief);
        if (alert && brief) {
          deps.store.saveAlert({
            address,
            symbol: snapshot.symbol,
            observedAt: snapshot.observedAt,
            prevLevel: alert.prevLevel,
            newLevel: alert.newLevel,
            score: report.score,
            deltaBrief: brief,
            snapshotId,
          });
        }
      }
      let memo: CycleEntry["memo"] = null;
      if (alert && deps.onLevelChange) {
        try {
          memo = await deps.onLevelChange({
            snapshot, report, prevLevel: alert.prevLevel,
            snapshotId: snapshotId ?? null,
          });
          log(`  memo anchor (${alert.prevLevel} -> ${alert.newLevel}): ${memo.status}${memo.signature ? " " + memo.signature : ""}`);
        } catch (e) {
          memo = { signature: null, status: "failed" };
          log(`  memo anchor failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      entries.push({
        address, ok: true, snapshot, report, snapshotId,
        deltaBrief: brief, alert, memo, rpcChecked: rpc !== undefined,
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log(`  FAILED ${address}: ${error}`);
      entries.push({ address, ok: false, error });
    }
  }

  const finishedAt = now().toISOString();
  const ok = entries.filter((e) => e.ok).length;
  const failed = entries.length - ok;
  if (deps.store && cycleId !== null) {
    deps.store.finishCycle(cycleId, finishedAt, ok, failed, null);
  }
  return { cycleId, startedAt, finishedAt, entries, ok, failed };
}
