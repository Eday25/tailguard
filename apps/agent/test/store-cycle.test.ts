// Store + cycle + scheduler + Solana RPC parsing tests.
// All data here is synthetic and labelled as such; live behaviour is
// verified separately against the real CoinGecko API.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { longTailCandidates } from "../../../packages/core/src/discover.ts";
import { scoreToken } from "../../../packages/core/src/scoring.ts";
import { fetchMintAuthorities, parseMintAuthorities } from "../../../packages/core/src/solana.ts";
import { healthyToken, rugToken } from "../../../packages/core/test/fixtures.ts";
import { runCycle, type TokenDataClient } from "../src/cycle.ts";
import { startScheduler } from "../src/scheduler.ts";
import { SnapshotStore } from "../src/store.ts";

test("store persists snapshots, watchlist, alerts; latest/history work", () => {
  const dir = mkdtempSync(join(tmpdir(), "tailguard-test-"));
  try {
    const store = new SnapshotStore(join(dir, "sub", "test.sqlite"));
    const id1 = store.saveSnapshot(healthyToken, scoreToken(healthyToken), null);
    const later = { ...healthyToken, observedAt: "2026-12-08T01:00:00.000Z", liquidityUsd: 500_000 };
    const id2 = store.saveSnapshot(later, scoreToken(later), "TESTSAFE: liquidity -75.0%");
    assert.ok(id2 > id1);
    assert.equal(store.countSnapshots(), 2);
    assert.equal(store.latest(healthyToken.address)?.id, id2);
    assert.equal(store.history(healthyToken.address).length, 2);
    assert.equal(store.latestAll()[0].address, healthyToken.address);
    // saveSnapshot auto-adds to watchlist with symbol
    assert.deepEqual(store.listWatch().map((w) => w.symbol), ["TESTSAFE"]);
    store.addWatch(rugToken.address);
    assert.equal(store.listWatch().length, 2);
    assert.equal(store.removeWatch(rugToken.address), true);
    assert.equal(store.removeWatch(rugToken.address), false);

    const alertId = store.saveAlert({
      address: healthyToken.address, symbol: "TESTSAFE",
      observedAt: later.observedAt, prevLevel: "LOW", newLevel: "MODERATE",
      score: 40, deltaBrief: "liquidity -75%", snapshotId: id2,
    });
    assert.ok(alertId > 0);
    assert.equal(store.listAlerts()[0].newLevel, "MODERATE");
    store.close();

    // Reopen: data survives process restart (the whole point of SQLite).
    const reopened = new SnapshotStore(join(dir, "sub", "test.sqlite"));
    assert.equal(reopened.countSnapshots(), 2);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Fake CoinGecko client returning payloads in the real API shape, with a
// mutable liquidity level so cycle 2 can simulate a drain.
function fakeClient(state: { reserve: string; volume?: string; priceChange?: string }): TokenDataClient {
  return {
    token: async () => ({
      data: { attributes: { symbol: "FAKE", name: "Fake", price_usd: "0.01", market_cap_usd: "1000000" } },
    }),
    tokenPools: async () => ({
      data: [{
        attributes: {
          reserve_in_usd: state.reserve,
          volume_usd: { h24: state.volume ?? "20000" },
          price_change_percentage: { h24: state.priceChange ?? "4" },
          pool_created_at: "2026-09-01T00:00:00Z",
        },
      }],
    }),
    tokenInfo: async () => ({
      data: {
        attributes: {
          gt_score: 60, mint_authority: "no", freeze_authority: "no",
          holders: { count: 5000, distribution_percentage: { top_10: "25" } },
        },
      },
    }),
  };
}

test("cycle stores snapshot, then delta brief + alert when level changes", async () => {
  const store = new SnapshotStore(":memory:");
  const state: { reserve: string; volume?: string; priceChange?: string } = { reserve: "300000" }; // healthy: 30% of mcap
  let clock = new Date("2026-12-08T00:00:00Z");
  const deps = {
    client: fakeClient(state),
    store,
    fetchAuthorities: async () => ({ mintAuthorityActive: false, freezeAuthorityActive: false }),
    now: () => clock,
  };
  const addr = "FakeMint1111111111111111111111111111111111";
  const r1 = await runCycle([addr], deps);
  assert.equal(r1.ok, 1);
  assert.equal(r1.entries[0].report?.level, "LOW");
  assert.equal(r1.entries[0].deltaBrief, null);
  assert.equal(r1.entries[0].rpcChecked, true);
  assert.match(r1.entries[0].report?.factors[2].source ?? "", /Solana RPC/);

  state.reserve = "3000"; // drained: 0.3% of mcap, price crashing, churn spiking
  state.volume = "60000";
  state.priceChange = "-72";
  clock = new Date("2026-12-08T06:00:00Z");
  const r2 = await runCycle([addr], deps);
  assert.equal(r2.ok, 1);
  assert.match(r2.entries[0].deltaBrief ?? "", /liquidity -99\.0%/);
  assert.ok(r2.entries[0].alert, "level change must raise an alert");
  assert.equal(store.listAlerts().length, 1);
  assert.equal(store.countSnapshots(), 2);
  assert.equal(store.listCycles().length, 2);
  store.close();
});

test("one failing token does not abort the cycle", async () => {
  const store = new SnapshotStore(":memory:");
  const client = fakeClient({ reserve: "300000" });
  const flaky: TokenDataClient = {
    ...client,
    token: async (a) => {
      if (a.startsWith("Bad")) throw new Error("CoinGecko 404");
      return client.token(a);
    },
  };
  const r = await runCycle(["BadMint111", "FakeMint1111111111111111111111111111111111"], {
    client: flaky, store, fetchAuthorities: null,
  });
  assert.equal(r.ok, 1);
  assert.equal(r.failed, 1);
  assert.match(r.entries[0].error ?? "", /404/);
  store.close();
});

test("scheduler runs immediately, skips overlapping ticks, stops", async () => {
  let calls = 0;
  const scheduler = startScheduler({
    intervalMs: 20,
    run: async () => { calls++; await new Promise((r) => setTimeout(r, 55)); },
  });
  await new Promise((r) => setTimeout(r, 130));
  scheduler.stop();
  const stats = scheduler.stats();
  assert.ok(calls >= 2, `expected >=2 runs, got ${calls}`);
  assert.ok(stats.skipped >= 1, "slow cycle must skip ticks, not stack");
  const after = calls;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, after, "no runs after stop()");
});

test("solana authority parsing: renounced vs active vs non-mint", async () => {
  const body = (info: unknown, type = "mint") => ({
    result: { value: { data: { parsed: { type, info } } } },
  });
  assert.deepEqual(
    parseMintAuthorities(body({ mintAuthority: null, freezeAuthority: null })),
    { mintAuthorityActive: false, freezeAuthorityActive: false },
  );
  assert.deepEqual(
    parseMintAuthorities(body({ mintAuthority: "SomeKey", freezeAuthority: null })),
    { mintAuthorityActive: true, freezeAuthorityActive: false },
  );
  assert.deepEqual(
    parseMintAuthorities(body({}, "account")),
    { mintAuthorityActive: null, freezeAuthorityActive: null },
  );
  assert.throws(() => parseMintAuthorities({ result: { value: null } }), /not found/);

  let sentBody = "";
  const auth = await fetchMintAuthorities("Mint111", {
    rpcUrl: "https://rpc.example",
    fetchFn: async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return new Response(JSON.stringify(body({ mintAuthority: null, freezeAuthority: "Key" })), { status: 200 });
    },
  });
  assert.deepEqual(auth, { mintAuthorityActive: false, freezeAuthorityActive: true });
  assert.match(sentBody, /getAccountInfo/);
  assert.match(sentBody, /jsonParsed/);
});

test("discovery keeps only long-tail band, drops quote assets", () => {
  const payload = {
    data: [
      { attributes: { name: "AAA / SOL", reserve_in_usd: "50000", volume_usd: { h24: "9000" } },
        relationships: { base_token: { data: { id: "solana_AAA111" } } } },
      { attributes: { name: "BIG / SOL", reserve_in_usd: "50000000", volume_usd: { h24: "9000000" } },
        relationships: { base_token: { data: { id: "solana_BIG111" } } } },
      { attributes: { name: "SOL / USDC", reserve_in_usd: "50000", volume_usd: { h24: "9000" } },
        relationships: { base_token: { data: { id: "solana_So11111111111111111111111111111111111111112" } } } },
      { attributes: { name: "TINY / SOL", reserve_in_usd: "100", volume_usd: { h24: "10" } },
        relationships: { base_token: { data: { id: "solana_TINY111" } } } },
    ],
  };
  const c = longTailCandidates([payload]);
  assert.deepEqual(c.map((x) => x.address), ["AAA111"]);
});
