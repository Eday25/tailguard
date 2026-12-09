// Long-tail candidate discovery from CoinGecko pool listings
// (trending_pools / new_pools). A candidate is a Solana base token whose
// pool liquidity sits in the long-tail band: real enough to matter, small
// enough that a drain hurts. Blue chips and stablecoins are filtered out.

export interface PoolCandidate {
  address: string;
  poolName: string;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  poolCreatedAt: string | null;
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

// Wrapped SOL + major stables: quote assets, never long-tail subjects.
const QUOTE_ASSETS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export function parsePoolCandidates(payload: unknown): PoolCandidate[] {
  const data = asObj(payload).data;
  if (!Array.isArray(data)) return [];
  const out: PoolCandidate[] = [];
  const seen = new Set<string>();
  for (const pool of data) {
    const attrs = asObj(asObj(pool).attributes);
    const rel = asObj(asObj(pool).relationships);
    const baseId = asObj(asObj(rel.base_token).data).id;
    if (typeof baseId !== "string") continue;
    // ids look like "solana_<mint>"
    const address = baseId.includes("_") ? baseId.slice(baseId.indexOf("_") + 1) : baseId;
    if (!address || seen.has(address) || QUOTE_ASSETS.has(address)) continue;
    seen.add(address);
    out.push({
      address,
      poolName: typeof attrs.name === "string" ? attrs.name : "",
      reserveUsd: num(attrs.reserve_in_usd),
      volume24hUsd: num(asObj(attrs.volume_usd).h24),
      poolCreatedAt: typeof attrs.pool_created_at === "string" ? attrs.pool_created_at : null,
    });
  }
  return out;
}

export function longTailCandidates(
  payloads: unknown[],
  opts: { minReserveUsd?: number; maxReserveUsd?: number; limit?: number } = {},
): PoolCandidate[] {
  const min = opts.minReserveUsd ?? 5_000;
  const max = opts.maxReserveUsd ?? 1_000_000;
  const byAddress = new Map<string, PoolCandidate>();
  for (const p of payloads) {
    for (const c of parsePoolCandidates(p)) {
      if (c.reserveUsd === null || c.reserveUsd < min || c.reserveUsd > max) continue;
      const prev = byAddress.get(c.address);
      if (!prev || (c.reserveUsd ?? 0) > (prev.reserveUsd ?? 0)) byAddress.set(c.address, c);
    }
  }
  return [...byAddress.values()]
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    .slice(0, opts.limit ?? 10);
}
