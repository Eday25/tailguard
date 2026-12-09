// Anchor a risk snapshot on Solana devnet via Memo and record the attempt
// in SQLite — success or failure. A failed anchor (e.g. faucet empty) is
// stored with its exact error instead of being silently dropped, so the UI
// and README can show honest status. Never throws.

import {
  anchorMemo,
  buildMemoText,
  type AgentKeypair,
  type MemoAnchorInput,
} from "./memo.ts";
import type { SnapshotStore } from "./store.ts";

export interface AnchorOutcome {
  signature: string | null;
  status: "confirmed" | "sent-unconfirmed" | "failed";
  error: string | null;
  explorerUrl: string | null;
}

export async function anchorAndRecord(
  store: SnapshotStore | null,
  kp: AgentKeypair,
  input: MemoAnchorInput,
  snapshotId: number | null,
  log: (m: string) => void = () => {},
): Promise<AnchorOutcome> {
  const { text, hash } = buildMemoText(input);
  let outcome: AnchorOutcome;
  try {
    const r = await anchorMemo(kp, input, { log });
    outcome = {
      signature: r.signature,
      status: r.confirmed ? "confirmed" : "sent-unconfirmed",
      error: r.confirmed ? null : "sent but not confirmed within timeout",
      explorerUrl: r.explorerUrl,
    };
  } catch (e) {
    outcome = {
      signature: null,
      status: "failed",
      error: e instanceof Error ? e.message : String(e),
      explorerUrl: null,
    };
  }
  store?.saveMemoAnchor({
    address: input.snapshot.address,
    symbol: input.snapshot.symbol,
    observedAt: input.snapshot.observedAt,
    kind: input.kind,
    prevLevel: input.prevLevel,
    newLevel: input.report.level,
    score: input.report.score,
    snapshotHash: hash,
    memoText: text,
    signature: outcome.signature,
    status: outcome.status,
    error: outcome.error,
    snapshotId,
  });
  return outcome;
}
