// Dashboard render tests. Synthetic fixture state only (labelled FIXTURE),
// never presented as live data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scoreToken } from "../../../packages/core/src/scoring.ts";
import { rugToken } from "../../../packages/core/test/fixtures.ts";
import { renderDashboard, type DashboardState } from "../src/render.ts";

function fixtureState(): DashboardState {
  const report = scoreToken(rugToken);
  const stored = {
    id: 1, address: rugToken.address, symbol: rugToken.symbol,
    observedAt: rugToken.observedAt, score: report.score, level: report.level,
    confidence: report.confidence, snapshot: rugToken, report,
    deltaBrief: "FIXTURE delta brief for render test",
  };
  return {
    generatedAt: "2026-12-08T15:00:00.000Z",
    watchlist: [{ address: rugToken.address, symbol: rugToken.symbol, addedAt: rugToken.observedAt }],
    latest: [stored], selected: stored, history: [stored],
    alerts: [], memoAnchors: [], cycles: [], snapshotCount: 1, agentAddress: null,
  };
}

test("dashboard shows score, evidence, delta brief and CoinGecko attribution", () => {
  const html = renderDashboard(fixtureState());
  assert.match(html, /TailGuard/);
  assert.match(html, /Data by <a href="https:\/\/www\.coingecko\.com"/);
  assert.match(html, /evidence panel/);
  assert.match(html, /FIXTURE delta brief/);
  assert.match(html, /source:/);
  assert.match(html, /not financial advice/);
  assert.match(html, /Run agent cycle now \(live CoinGecko data\)/);
});

test("dashboard escapes token-controlled strings", () => {
  const s = fixtureState();
  s.latest[0].snapshot = { ...rugToken, name: "<script>alert(1)</script>", symbol: "X<Y" };
  s.latest[0].symbol = "X<Y";
  const html = renderDashboard(s);
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.match(html, /&lt;script&gt;/);
});

test("empty state renders honestly without invented numbers", () => {
  const html = renderDashboard({
    generatedAt: "2026-12-08T15:00:00.000Z", watchlist: [], latest: [],
    selected: null, history: [], alerts: [], memoAnchors: [], cycles: [],
    snapshotCount: 0, agentAddress: null,
  });
  assert.match(html, /No snapshots yet/);
  assert.match(html, /no snapshots yet/);
});

test("read-only rendering has no controls, no mutating script, keeps attribution", () => {
  const html = renderDashboard(fixtureState(), {
    readOnly: true,
    banner: "Static snapshot — data as of FIXTURE time.",
    tokenHref: (a) => `token-${a}.html`,
  });
  assert.ok(!html.includes('id="run"'));
  assert.ok(!html.includes("/api/run"));
  assert.ok(!html.includes("/api/watch"));
  assert.ok(!html.includes("<script>"));
  assert.match(html, /Static snapshot/);
  assert.match(html, /Data by <a href="https:\/\/www\.coingecko\.com"/);
  assert.match(html, new RegExp(`href="token-${rugToken.address}\\.html"`));
});
