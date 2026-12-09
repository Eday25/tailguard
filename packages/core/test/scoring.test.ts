import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreToken, levelForScore } from "../src/scoring.ts";
import { deltaBrief, levelChanged } from "../src/brief.ts";
import { normalizeToken } from "../src/normalize.ts";
import { healthyToken, rugToken } from "./fixtures.ts";

test("healthy fixture scores LOW with full confidence", () => {
  const r = scoreToken(healthyToken);
  assert.equal(r.level, "LOW");
  assert.ok(r.score < 35, `score ${r.score}`);
  assert.equal(r.confidence, 1);
  assert.ok(r.factors.every((f) => !f.missing));
});

test("rug fixture scores CRITICAL", () => {
  const r = scoreToken(rugToken);
  assert.equal(r.level, "CRITICAL");
  assert.ok(r.score >= 75, `score ${r.score}`);
  const mint = r.factors.find((f) => f.id === "mint-authority");
  assert.equal(mint?.points, 15);
});

test("scoring is deterministic", () => {
  assert.deepEqual(scoreToken(rugToken), scoreToken(rugToken));
});

test("missing holders data renormalizes and lowers confidence", () => {
  const r = scoreToken({ ...healthyToken, top10HolderPct: null });
  const f = r.factors.find((x) => x.id === "holder-concentration");
  assert.equal(f?.missing, true);
  assert.equal(r.confidence, 0.8); // 80 of 100 weight present
  assert.ok(r.score >= 0 && r.score <= 100);
});

test("every present factor names value, explanation, source", () => {
  for (const f of scoreToken(rugToken).factors) {
    assert.ok(f.value.length > 0, f.id);
    assert.ok(f.explanation.length > 0, f.id);
    assert.ok(f.source.length > 0, f.id);
    assert.ok(f.points >= 0 && f.points <= f.maxPoints, f.id);
  }
});

test("level thresholds", () => {
  assert.equal(levelForScore(0), "LOW");
  assert.equal(levelForScore(34.9), "LOW");
  assert.equal(levelForScore(35), "MODERATE");
  assert.equal(levelForScore(55), "HIGH");
  assert.equal(levelForScore(75), "CRITICAL");
  assert.equal(levelForScore(100), "CRITICAL");
});

test("delta brief reports liquidity drain and level change", () => {
  const before = { ...healthyToken, liquidityUsd: 2_000_000 };
  const after = { ...healthyToken, liquidityUsd: 900_000, observedAt: "2026-12-08T06:00:00.000Z" };
  const brief = deltaBrief(before, after, scoreToken(before), scoreToken(after));
  assert.match(brief, /liquidity -55\.0%/);
});

test("levelChanged detects escalation", () => {
  assert.equal(levelChanged(scoreToken(healthyToken), scoreToken(rugToken)), true);
  assert.equal(levelChanged(scoreToken(healthyToken), scoreToken(healthyToken)), false);
});

test("normalize maps pools and records provenance", () => {
  const snap = normalizeToken(
    "SomeMintAddress111111111111111111111111111",
    {
      token: { data: { attributes: { symbol: "ABC", name: "Abc", price_usd: "0.25", market_cap_usd: "5000000", price_change_percentage: { h24: "-12.5" } } } },
      pools: {
        data: [
          { attributes: { reserve_in_usd: "300000", volume_usd: { h24: "50000" }, pool_created_at: "2026-11-08T00:00:00Z" } },
          { attributes: { reserve_in_usd: 100000, volume_usd: { h24: 10000 }, pool_created_at: "2026-12-01T00:00:00Z" } },
        ],
      },
      info: { data: { attributes: { gt_score: 70 } } },
      rpcAuthorities: { mintAuthorityActive: false, freezeAuthorityActive: true },
    },
    "2026-12-08T00:00:00.000Z",
  );
  assert.equal(snap.symbol, "ABC");
  assert.equal(snap.liquidityUsd, 400_000);
  assert.equal(snap.volume24hUsd, 60_000);
  assert.equal(snap.priceChange24hPct, 12.5);
  assert.equal(snap.poolAgeDays, 30);
  assert.equal(snap.mintAuthorityActive, false);
  assert.match(snap.sources.mintAuthorityActive, /Solana RPC/);
  const r = scoreToken(snap);
  assert.ok(r.score >= 0 && r.score <= 100);
});
