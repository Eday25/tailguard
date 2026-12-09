// Deterministic risk scoring. No LLM, no randomness: the same snapshot
// always produces the same score, and every point is explained by a factor
// that names its observed value, thresholds, and data source.
//
// Weights (max points, total 100):
//   liquidity depth vs market cap .... 25
//   top-10 holder concentration ...... 20
//   mint authority active ............ 15
//   freeze authority active .......... 10
//   pool age ......................... 10
//   24h volatility ................... 10
//   volume / liquidity churn ......... 10
// Missing inputs exclude their factor and the score is renormalized over
// the remaining weight; `confidence` reports how much weight had data.

import type { FactorResult, RiskLevel, RiskReport, TokenSnapshot } from "./types.ts";

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Linear interpolation: value<=x0 -> y0 points, value>=x1 -> y1 points. */
function ramp(value: number, x0: number, x1: number, y0: number, y1: number): number {
  if (x1 === x0) return y1;
  const t = clamp((value - x0) / (x1 - x0), 0, 1);
  return y0 + t * (y1 - y0);
}

function fmtUsd(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

function factor(
  snap: TokenSnapshot,
  id: string,
  label: string,
  maxPoints: number,
  field: string,
  compute: () => { points: number; value: string; explanation: string } | null,
): FactorResult {
  const source = snap.sources[field] ?? "unknown source";
  const r = compute();
  if (r === null) {
    return {
      id, label, maxPoints, points: 0, missing: true, source,
      value: "no data",
      explanation: "Input unavailable; factor excluded and score renormalized.",
    };
  }
  return {
    id, label, maxPoints, missing: false, source,
    points: Math.round(clamp(r.points, 0, maxPoints) * 10) / 10,
    value: r.value,
    explanation: r.explanation,
  };
}

export function levelForScore(score: number): RiskLevel {
  if (score >= 75) return "CRITICAL";
  if (score >= 55) return "HIGH";
  if (score >= 35) return "MODERATE";
  return "LOW";
}

export function scoreToken(snap: TokenSnapshot): RiskReport {
  const factors: FactorResult[] = [
    factor(snap, "liquidity-depth", "Liquidity depth vs market cap", 25, "liquidityUsd", () => {
      if (snap.liquidityUsd === null || snap.marketCapUsd === null || snap.marketCapUsd <= 0) return null;
      const ratioPct = (snap.liquidityUsd / snap.marketCapUsd) * 100;
      // >=15% of mcap in pools = deep (0 pts); <=1% = exit trap (25 pts).
      // Absolute thinness also matters: <$10k liquidity is risky at any ratio.
      const ratioPts = ramp(ratioPct, 1, 15, 25, 0);
      const absPts = ramp(snap.liquidityUsd, 2_000, 100_000, 18, 0);
      const points = Math.max(ratioPts, absPts);
      return {
        points,
        value: `liquidity ${fmtUsd(snap.liquidityUsd)} = ${ratioPct.toFixed(2)}% of mcap ${fmtUsd(snap.marketCapUsd)}`,
        explanation: "25 pts at <=1% liquidity/mcap, 0 at >=15%; floor from absolute liquidity (<$2k risky, >=$100k safe).",
      };
    }),
    factor(snap, "holder-concentration", "Top-10 holder concentration", 20, "top10HolderPct", () => {
      if (snap.top10HolderPct === null) return null;
      return {
        points: ramp(snap.top10HolderPct, 20, 80, 0, 20),
        value: `top 10 holders own ${snap.top10HolderPct.toFixed(1)}% of supply`,
        explanation: "0 pts at <=20% top-10 share, 20 pts at >=80% (a few wallets can dump the pool).",
      };
    }),
    factor(snap, "mint-authority", "Mint authority", 15, "mintAuthorityActive", () => {
      if (snap.mintAuthorityActive === null) return null;
      return {
        points: snap.mintAuthorityActive ? 15 : 0,
        value: snap.mintAuthorityActive ? "mint authority ACTIVE" : "mint authority renounced",
        explanation: "Active mint authority means supply can be inflated at any time: full 15 pts.",
      };
    }),
    factor(snap, "freeze-authority", "Freeze authority", 10, "freezeAuthorityActive", () => {
      if (snap.freezeAuthorityActive === null) return null;
      return {
        points: snap.freezeAuthorityActive ? 10 : 0,
        value: snap.freezeAuthorityActive ? "freeze authority ACTIVE" : "freeze authority renounced",
        explanation: "Active freeze authority means holder accounts can be frozen: full 10 pts.",
      };
    }),
    factor(snap, "pool-age", "Pool age", 10, "poolAgeDays", () => {
      if (snap.poolAgeDays === null) return null;
      return {
        points: ramp(snap.poolAgeDays, 1, 90, 10, 0),
        value: `oldest pool is ${snap.poolAgeDays.toFixed(1)} days old`,
        explanation: "10 pts for a <=1 day pool, 0 at >=90 days; new pools are the rug window.",
      };
    }),
    factor(snap, "volatility", "24h volatility", 10, "priceChange24hPct", () => {
      if (snap.priceChange24hPct === null) return null;
      const move = Math.abs(snap.priceChange24hPct);
      return {
        points: ramp(move, 5, 80, 0, 10),
        value: `price moved ${move.toFixed(1)}% in 24h`,
        explanation: "0 pts for <=5% daily move, 10 pts at >=80%.",
      };
    }),
    factor(snap, "churn", "Volume / liquidity churn", 10, "volume24hUsd", () => {
      if (snap.volume24hUsd === null || snap.liquidityUsd === null || snap.liquidityUsd <= 0) return null;
      const ratio = snap.volume24hUsd / snap.liquidityUsd;
      return {
        points: ramp(ratio, 0.5, 8, 0, 10),
        value: `24h volume ${fmtUsd(snap.volume24hUsd)} = ${ratio.toFixed(2)}x liquidity`,
        explanation: "0 pts at <=0.5x daily churn, 10 pts at >=8x (wash/pump signature).",
      };
    }),
  ];

  const present = factors.filter((f) => !f.missing);
  const presentWeight = present.reduce((s, f) => s + f.maxPoints, 0);
  const totalWeight = factors.reduce((s, f) => s + f.maxPoints, 0);
  const rawPoints = present.reduce((s, f) => s + f.points, 0);
  const score = presentWeight === 0 ? 0 : Math.round((rawPoints / presentWeight) * 1000) / 10;
  const level = levelForScore(score);
  const top = [...present].sort((a, b) => b.points / b.maxPoints - a.points / a.maxPoints)[0];
  const brief = top
    ? `${snap.symbol} risk ${score}/100 (${level}). Biggest driver: ${top.label.toLowerCase()} — ${top.value}.`
    : `${snap.symbol} risk unavailable: no scoring inputs had data.`;

  return {
    address: snap.address,
    symbol: snap.symbol,
    observedAt: snap.observedAt,
    score,
    level,
    factors,
    confidence: totalWeight === 0 ? 0 : Math.round((presentWeight / totalWeight) * 100) / 100,
    brief,
  };
}
