// Map raw CoinGecko onchain payloads into a TokenSnapshot, recording the
// provenance of every field. Defensive by design: unknown/missing fields
// become null and the scoring engine renormalizes instead of guessing.
//
// Attribute names verified live with the Analyst key, 8 Dec 2026:
// info.holders.distribution_percentage.top_10, info.mint_authority /
// freeze_authority are "no" or an address string, pool price_change_percentage.h24.

import type { TokenSnapshot } from "./types.ts";

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj {
  return typeof v === "object" && v !== null ? (v as Obj) : {};
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function bool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

function authorityActive(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "string" && v !== "") return v.toLowerCase() !== "no";
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

export interface RawTokenData {
  /** Response of GET /onchain/networks/solana/tokens/{address} */
  token: unknown;
  /** Response of GET /onchain/networks/solana/tokens/{address}/pools */
  pools: unknown;
  /** Response of GET /onchain/networks/solana/tokens/{address}/info */
  info?: unknown;
  /** Authority cross-check from Solana RPC mainnet, when available. */
  rpcAuthorities?: { mintAuthorityActive: boolean | null; freezeAuthorityActive: boolean | null };
}

export function normalizeToken(address: string, raw: RawTokenData, observedAt = new Date().toISOString()): TokenSnapshot {
  const tokenAttrs = asObj(asObj(asObj(raw.token).data).attributes);
  const infoAttrs = asObj(asObj(asObj(raw.info).data).attributes);
  const poolList = Array.isArray(asObj(raw.pools).data) ? (asObj(raw.pools).data as unknown[]) : [];

  let liquidityUsd: number | null = null;
  let volume24hUsd: number | null = null;
  let oldestPoolCreatedAt: number | null = null;
  let poolPriceChange24h: number | null = null;
  let largestReserve = -1;
  for (const p of poolList) {
    const a = asObj(asObj(p).attributes);
    const reserve = num(a.reserve_in_usd);
    if (reserve !== null) liquidityUsd = (liquidityUsd ?? 0) + reserve;
    const vol = num(asObj(a.volume_usd).h24);
    if (vol !== null) volume24hUsd = (volume24hUsd ?? 0) + vol;
    if (reserve !== null && reserve > largestReserve) {
      largestReserve = reserve;
      poolPriceChange24h = num(asObj(a.price_change_percentage).h24);
    }
    const created = str(a.pool_created_at);
    if (created) {
      const t = Date.parse(created);
      if (Number.isFinite(t) && (oldestPoolCreatedAt === null || t < oldestPoolCreatedAt)) {
        oldestPoolCreatedAt = t;
      }
    }
  }

  const priceChange = num(asObj(tokenAttrs.price_change_percentage).h24) ?? poolPriceChange24h;
  const sources: Record<string, string> = {
    priceUsd: "CoinGecko onchain token",
    marketCapUsd: "CoinGecko onchain token",
    liquidityUsd: "CoinGecko onchain pools (reserve_in_usd summed)",
    volume24hUsd: "CoinGecko onchain pools (volume_usd.h24 summed)",
    priceChange24hPct: "CoinGecko onchain pools (largest pool price_change_percentage.h24)",
    top10HolderPct: "CoinGecko onchain token info (holders)",
    poolAgeDays: "CoinGecko onchain pools (pool_created_at)",
    mintAuthorityActive: raw.rpcAuthorities
      ? "Solana RPC mainnet getAccountInfo (mint authority)"
      : "CoinGecko onchain token info",
    freezeAuthorityActive: raw.rpcAuthorities
      ? "Solana RPC mainnet getAccountInfo (freeze authority)"
      : "CoinGecko onchain token info",
  };

  return {
    address,
    symbol: str(tokenAttrs.symbol) ?? str(infoAttrs.symbol) ?? address.slice(0, 6),
    name: str(tokenAttrs.name) ?? str(infoAttrs.name) ?? "",
    observedAt,
    priceUsd: num(tokenAttrs.price_usd),
    marketCapUsd: num(tokenAttrs.market_cap_usd) ?? num(tokenAttrs.fdv_usd),
    liquidityUsd,
    volume24hUsd,
    priceChange24hPct: priceChange === null ? null : Math.abs(priceChange),
    top10HolderPct:
      num(asObj(asObj(infoAttrs.holders).distribution_percentage).top_10) ??
      num(asObj(infoAttrs.holders).top_10_percentage) ??
      num(infoAttrs.top_10_holder_percentage),
    holderCount: num(asObj(infoAttrs.holders).count) ?? num(infoAttrs.holder_count),
    mintAuthorityActive:
      raw.rpcAuthorities?.mintAuthorityActive ?? authorityActive(infoAttrs.mint_authority) ?? bool(infoAttrs.mint_authority_active),
    freezeAuthorityActive:
      raw.rpcAuthorities?.freezeAuthorityActive ?? authorityActive(infoAttrs.freeze_authority) ?? bool(infoAttrs.freeze_authority_active),
    poolAgeDays:
      oldestPoolCreatedAt === null ? null : Math.max(0, (Date.parse(observedAt) - oldestPoolCreatedAt) / 86_400_000),
    gtScore: num(infoAttrs.gt_score) ?? num(tokenAttrs.gt_score),
    sources,
  };
}
