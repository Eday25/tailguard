// Delta brief between two snapshots of the same token. Template-generated
// from measured deltas only — no invented causes.

import type { RiskReport, TokenSnapshot } from "./types.ts";

function pctDelta(before: number | null, after: number | null): number | null {
  if (before === null || after === null || before === 0) return null;
  return ((after - before) / Math.abs(before)) * 100;
}

function signed(pct: number): string {
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

export function deltaBrief(
  prev: TokenSnapshot,
  next: TokenSnapshot,
  prevReport: RiskReport,
  nextReport: RiskReport,
): string {
  const parts: string[] = [];
  const liq = pctDelta(prev.liquidityUsd, next.liquidityUsd);
  if (liq !== null && Math.abs(liq) >= 5) parts.push(`liquidity ${signed(liq)}`);
  const price = pctDelta(prev.priceUsd, next.priceUsd);
  if (price !== null && Math.abs(price) >= 5) parts.push(`price ${signed(price)}`);
  const vol = pctDelta(prev.volume24hUsd, next.volume24hUsd);
  if (vol !== null && Math.abs(vol) >= 25) parts.push(`24h volume ${signed(vol)}`);
  if (
    prev.top10HolderPct !== null && next.top10HolderPct !== null &&
    Math.abs(next.top10HolderPct - prev.top10HolderPct) >= 3
  ) {
    parts.push(
      `top-10 holder share ${prev.top10HolderPct.toFixed(1)}% -> ${next.top10HolderPct.toFixed(1)}%`,
    );
  }
  if (prev.mintAuthorityActive === false && next.mintAuthorityActive === true) {
    parts.push("mint authority became ACTIVE");
  }
  if (prev.freezeAuthorityActive === false && next.freezeAuthorityActive === true) {
    parts.push("freeze authority became ACTIVE");
  }

  const scorePart =
    prevReport.level !== nextReport.level
      ? `risk level ${prevReport.level} -> ${nextReport.level} (score ${prevReport.score} -> ${nextReport.score})`
      : `risk score ${prevReport.score} -> ${nextReport.score} (${nextReport.level})`;

  if (parts.length === 0) return `${next.symbol}: no material change; ${scorePart}.`;
  return `${next.symbol}: ${parts.join(", ")}; ${scorePart}.`;
}

export function levelChanged(prev: RiskReport, next: RiskReport): boolean {
  return prev.level !== next.level;
}
