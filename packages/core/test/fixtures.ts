// TEST FIXTURES ONLY — synthetic numbers for unit tests. These are not real
// tokens, not live data, and must never be shown in the demo as real results.

import type { TokenSnapshot } from "../src/types.ts";

const SRC = "TEST FIXTURE (synthetic)";

export const healthyToken: TokenSnapshot = {
  address: "TESThealthy1111111111111111111111111111111",
  symbol: "TESTSAFE",
  name: "Test Safe Token",
  observedAt: "2026-12-08T00:00:00.000Z",
  priceUsd: 0.5,
  marketCapUsd: 10_000_000,
  liquidityUsd: 2_000_000,
  volume24hUsd: 400_000,
  priceChange24hPct: 3,
  top10HolderPct: 18,
  holderCount: 25_000,
  mintAuthorityActive: false,
  freezeAuthorityActive: false,
  poolAgeDays: 180,
  gtScore: 92,
  sources: { liquidityUsd: SRC, top10HolderPct: SRC, mintAuthorityActive: SRC, freezeAuthorityActive: SRC, poolAgeDays: SRC, priceChange24hPct: SRC, volume24hUsd: SRC },
};

export const rugToken: TokenSnapshot = {
  address: "TESTrug11111111111111111111111111111111111",
  symbol: "TESTRUG",
  name: "Test Rug Token",
  observedAt: "2026-12-08T00:00:00.000Z",
  priceUsd: 0.0001,
  marketCapUsd: 800_000,
  liquidityUsd: 4_000,
  volume24hUsd: 60_000,
  priceChange24hPct: 95,
  top10HolderPct: 87,
  holderCount: 312,
  mintAuthorityActive: true,
  freezeAuthorityActive: true,
  poolAgeDays: 0.5,
  gtScore: 12,
  sources: { liquidityUsd: SRC, top10HolderPct: SRC, mintAuthorityActive: SRC, freezeAuthorityActive: SRC, poolAgeDays: SRC, priceChange24hPct: SRC, volume24hUsd: SRC },
};
