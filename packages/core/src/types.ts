// TailGuard core types. Every number in a RiskReport traces back to a
// TokenSnapshot field, which traces back to a named data source + timestamp.

export interface TokenSnapshot {
  /** Solana mint address (base58). */
  address: string;
  symbol: string;
  name: string;
  /** ISO timestamp when the underlying data was fetched. */
  observedAt: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  /** Total USD liquidity across the token's top pools. */
  liquidityUsd: number | null;
  /** 24h trading volume in USD (top pools summed). */
  volume24hUsd: number | null;
  /** Absolute 24h price change in percent (e.g. 38.2 means moved 38.2%). */
  priceChange24hPct: number | null;
  /** Share of supply held by the top 10 holders, percent 0-100. Null if the
   *  holders endpoint is unavailable on the current API plan. */
  top10HolderPct: number | null;
  holderCount: number | null;
  /** True if mint authority is still active (supply can be inflated). */
  mintAuthorityActive: boolean | null;
  /** True if freeze authority is still active (accounts can be frozen). */
  freezeAuthorityActive: boolean | null;
  /** Age of the oldest meaningful pool, in days. */
  poolAgeDays: number | null;
  /** GeckoTerminal trust score 0-100 when provided by CoinGecko. */
  gtScore: number | null;
  /** Per-field provenance: field name -> source label (endpoint / RPC). */
  sources: Record<string, string>;
}

export type RiskLevel = "LOW" | "MODERATE" | "HIGH" | "CRITICAL";

export interface FactorResult {
  id: string;
  label: string;
  /** Risk points contributed (0..maxPoints). Higher = riskier. */
  points: number;
  maxPoints: number;
  /** Human-readable observed value, e.g. "liquidity/mcap = 0.8%". */
  value: string;
  /** How the points were derived, with thresholds. */
  explanation: string;
  /** Data source label copied from the snapshot. */
  source: string;
  /** True when the input was missing and the factor was excluded. */
  missing: boolean;
}

export interface RiskReport {
  address: string;
  symbol: string;
  observedAt: string;
  /** Deterministic risk score 0-100. Higher = riskier. */
  score: number;
  level: RiskLevel;
  factors: FactorResult[];
  /** Fraction of total factor weight that had data, 0-1. */
  confidence: number;
  /** One-line template brief, generated from the numbers above only. */
  brief: string;
}
