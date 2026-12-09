// Dashboard HTML rendering (pure function of stored state, unit-testable).
// Server-side rendered from SQLite snapshots; the browser never sees the
// CoinGecko API key. Every number shown names its source and timestamp.

import type { MemoAnchor, StoredAlert, StoredSnapshot, WatchEntry } from "../../agent/src/store.ts";

export interface RenderOptions {
  /** Public/read-only rendering: no run/add controls, no client script that
   *  calls mutating endpoints. Use for any publicly hosted copy so visitors
   *  cannot trigger CoinGecko quota use or devnet signing. */
  readOnly?: boolean;
  /** Extra banner HTML (already escaped by caller) shown under attribution,
   *  e.g. the static-snapshot timestamp label. */
  banner?: string;
  /** Link target for a token card (default: server route /?token=<mint>). */
  tokenHref?: (address: string) => string;
}

export interface DashboardState {
  generatedAt: string;
  watchlist: WatchEntry[];
  latest: StoredSnapshot[]; // riskiest first
  selected: StoredSnapshot | null;
  history: StoredSnapshot[]; // selected token, newest first
  alerts: StoredAlert[];
  memoAnchors: MemoAnchor[];
  cycles: Array<Record<string, unknown>>;
  snapshotCount: number;
  agentAddress: string | null;
}

const esc = (s: unknown): string =>
  String(s ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

const LEVEL_COLOR: Record<string, string> = {
  LOW: "#34d399", MODERATE: "#fbbf24", HIGH: "#fb923c", CRITICAL: "#f87171",
};

function fmtUsd(n: number | null): string {
  if (n === null || n === undefined) return "—";
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
  if (Math.abs(n) >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const wib = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
  return `${wib} WIB (${iso.replace("T", " ").slice(0, 16)} UTC)`;
}

function scoreBadge(score: number, level: string): string {
  const c = LEVEL_COLOR[level] ?? "#94a3b8";
  return `<span class="badge" style="color:${c};border-color:${c}55;background:${c}14">${esc(level)} · ${score}/100</span>`;
}

function scoreBar(score: number, level: string): string {
  const c = LEVEL_COLOR[level] ?? "#94a3b8";
  return `<div class="bar" role="img" aria-label="risk score ${score} of 100"><div style="width:${Math.min(100, Math.max(0, score))}%;background:${c}"></div></div>`;
}

function tokenCard(s: StoredSnapshot, selected: boolean, tokenHref: (a: string) => string): string {
  const snap = s.snapshot;
  return `<a class="card token ${selected ? "sel" : ""}" href="${esc(tokenHref(s.address))}">
    <div class="row between"><strong class="sym">${esc(s.symbol)}</strong>${scoreBadge(s.score, s.level)}</div>
    ${scoreBar(s.score, s.level)}
    <div class="muted small">${esc(snap.name)}</div>
    <div class="grid2 small">
      <span>Price <b>${fmtUsd(snap.priceUsd)}</b></span>
      <span>Liquidity <b>${fmtUsd(snap.liquidityUsd)}</b></span>
      <span>Market cap <b>${fmtUsd(snap.marketCapUsd)}</b></span>
      <span>Vol 24h <b>${fmtUsd(snap.volume24hUsd)}</b></span>
    </div>
    <div class="muted tiny">observed ${esc(fmtTime(s.observedAt))} · confidence ${(s.confidence * 100).toFixed(0)}%</div>
    ${s.deltaBrief ? `<div class="delta">Δ ${esc(s.deltaBrief)}</div>` : ""}
  </a>`;
}

function evidencePanel(s: StoredSnapshot, history: StoredSnapshot[]): string {
  const rows = s.report.factors.map((f) => {
    const pct = f.missing ? 0 : (f.points / f.maxPoints) * 100;
    const c = f.missing ? "#475569" : pct >= 66 ? "#f87171" : pct >= 33 ? "#fbbf24" : "#34d399";
    return `<tr>
      <td><b>${esc(f.label)}</b><div class="muted tiny">${esc(f.explanation)}</div></td>
      <td>${esc(f.value)}<div class="muted tiny">source: ${esc(f.source)}</div></td>
      <td class="pts"><b style="color:${c}">${f.missing ? "n/a" : `${f.points}/${f.maxPoints}`}</b>
        <div class="bar mini"><div style="width:${pct}%;background:${c}"></div></div></td>
    </tr>`;
  }).join("");
  const hist = history.slice(0, 8).map((h) =>
    `<li><span class="muted">${esc(fmtTime(h.observedAt))}</span> — <b>${h.score}/100 ${esc(h.level)}</b>${h.deltaBrief ? `<div class="delta">Δ ${esc(h.deltaBrief)}</div>` : ""}</li>`,
  ).join("");
  return `<section class="card detail">
    <div class="row between wrap">
      <h2>${esc(s.symbol)} <span class="muted">evidence panel</span></h2>${scoreBadge(s.score, s.level)}
    </div>
    <p class="brief">${esc(s.report.brief)}</p>
    <p class="muted small">Mint <code>${esc(s.address)}</code> · observed ${esc(fmtTime(s.observedAt))} ·
      confidence ${(s.confidence * 100).toFixed(0)}% of factor weight had data.
      Every point below traces to the named source; missing inputs are excluded, never guessed.</p>
    <div class="tablewrap"><table>
      <thead><tr><th>Risk factor</th><th>Observed value &amp; provenance</th><th>Points</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <h3>Snapshot history &amp; delta briefs</h3>
    <ul class="hist">${hist || "<li class='muted'>No history yet.</li>"}</ul>
  </section>`;
}

export function renderDashboard(state: DashboardState, opts: RenderOptions = {}): string {
  const tokenHref = opts.tokenHref ?? ((a: string) => `/?token=${a}`);
  const latestByAddr = new Map(state.latest.map((s) => [s.address, s]));
  const unwatched = state.watchlist.filter((w) => !latestByAddr.has(w.address));
  const cards = state.latest.map((s) => tokenCard(s, state.selected?.address === s.address, tokenHref)).join("");
  const pending = unwatched.map((w) =>
    `<div class="card token"><strong class="sym">${esc(w.symbol ?? "—")}</strong>
     <div class="muted small">watching, no snapshot yet — run a cycle</div>
     <div class="muted tiny"><code>${esc(w.address)}</code></div></div>`).join("");
  const alerts = state.alerts.length
    ? state.alerts.map((a) =>
        `<li><b>${esc(a.symbol)}</b> ${esc(a.prevLevel)} → <b style="color:${LEVEL_COLOR[a.newLevel] ?? "#e2e8f0"}">${esc(a.newLevel)}</b>
         <span class="muted">(${a.score}/100, ${esc(fmtTime(a.observedAt))})</span>
         <div class="delta">Δ ${esc(a.deltaBrief)}</div></li>`).join("")
    : `<li class="muted">No risk-level changes yet. When a level changes, the agent records an alert here
       and anchors a Solana devnet Memo transaction automatically.</li>`;
  const memos = state.memoAnchors.length
    ? state.memoAnchors.map((m) => {
        const link = m.signature
          ? `<a href="https://explorer.solana.com/tx/${esc(m.signature)}?cluster=devnet" target="_blank" rel="noreferrer">devnet tx ${esc(m.signature.slice(0, 8))}…${esc(m.signature.slice(-6))}</a>`
          : `<span class="muted">no signature</span>`;
        return `<li><b>${esc(m.symbol)}</b> ${esc(m.kind)} ${m.prevLevel ? `${esc(m.prevLevel)} → ` : ""}${esc(m.newLevel)}
          (${m.score}/100) · status <b>${esc(m.status)}</b> · ${link}
          <div class="muted tiny">snapshot sha256 ${esc(m.snapshotHash.slice(0, 16))}… · ${esc(fmtTime(m.createdAt))}${m.error ? ` · error: ${esc(m.error)}` : ""}</div></li>`;
      }).join("")
    : `<li class="muted">No Memo anchors yet.</li>`;
  const cycles = state.cycles.slice(0, 5).map((c) =>
    `<li class="small">cycle ${esc(c.id)} · ${esc(fmtTime(String(c.started_at)))} · ok=${esc(c.tokens_ok)} failed=${esc(c.tokens_failed)}${c.note ? ` · ${esc(c.note)}` : ""}</li>`,
  ).join("");
  const dataAsOf = state.latest.length
    ? fmtTime(state.latest.map((s) => s.observedAt).sort().at(-1)!)
    : "no snapshots yet";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TailGuard — long-tail Solana risk sentinel</title>
<style>
  :root{color-scheme:dark;--bg:#0b1120;--card:#111a2e;--line:#1e2b47;--text:#e2e8f0;--muted:#94a3b8;--accent:#38bdf8}
  *{box-sizing:border-box} body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
  header,main,footer{max-width:1180px;margin:0 auto;padding:20px}
  header{padding-top:28px} h1{margin:0;font-size:30px} h1 .shield{color:var(--accent)}
  .tag{color:var(--muted);margin:6px 0 0;max-width:760px;line-height:1.5}
  .attrib{margin-top:12px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:#0e1730;font-size:14px}
  .attrib a{color:var(--accent)} .row{display:flex;gap:12px;align-items:center}.between{justify-content:space-between}.wrap{flex-wrap:wrap}
  .controls{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0}
  button{background:var(--accent);color:#06202f;border:0;border-radius:9px;padding:10px 16px;font-weight:700;cursor:pointer}
  button:disabled{opacity:.5;cursor:wait}
  input{background:#0e1730;color:var(--text);border:1px solid var(--line);border-radius:9px;padding:10px 12px;min-width:min(420px,80vw);font-family:ui-monospace,monospace;font-size:13px}
  .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
  a.token{color:inherit;text-decoration:none;display:block} a.token:hover{border-color:var(--accent)} a.token.sel{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
  .sym{font-size:19px}.badge{border:1px solid;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;white-space:nowrap}
  .bar{height:8px;background:#1e2b47;border-radius:99px;overflow:hidden;margin:10px 0}.bar>div{height:100%;border-radius:99px}
  .bar.mini{height:5px;margin:5px 0 0;min-width:70px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;margin:8px 0}
  .muted{color:var(--muted)}.small{font-size:13px}.tiny{font-size:11.5px}
  .delta{margin-top:8px;font-size:12.5px;color:#bae6fd;background:#082f49;border-radius:8px;padding:7px 9px;line-height:1.45}
  .detail{margin-top:18px}.brief{font-size:16px;line-height:1.55}
  table{width:100%;border-collapse:collapse;font-size:13.5px}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
  th{color:var(--muted);font-weight:600}.pts{min-width:96px}.tablewrap{overflow-x:auto}
  code{font-family:ui-monospace,monospace;font-size:12px;word-break:break-all}
  ul{list-style:none;padding:0;margin:8px 0}li{padding:8px 0;border-bottom:1px solid var(--line);line-height:1.5}
  li:last-child{border-bottom:0} a{color:var(--accent)}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}@media(max-width:820px){.cols{grid-template-columns:1fr}}
  footer{color:var(--muted);font-size:13px;line-height:1.6;padding-bottom:36px}
  #status{font-size:13.5px;color:#bae6fd;min-height:20px}
  .banner{margin-top:12px;padding:10px 14px;border:1px solid #854d0e;border-radius:10px;background:#2a1d05;color:#fde68a;font-size:14px;line-height:1.5}
</style></head><body>
<header>
  <h1><span class="shield">⛨</span> TailGuard</h1>
  <p class="tag">Autonomous risk sentinel for long-tail Solana tokens. A deterministic 0–100 risk score
  where every point is traceable to its data source — no LLM guessing numbers. Risk-level changes are
  anchored on Solana devnet with a Memo transaction.</p>
  <div class="attrib">Market &amp; onchain token data by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer"><b>CoinGecko</b></a>
  (CoinGecko onchain / GeckoTerminal endpoints) · mint/freeze authority cross-checked via Solana RPC mainnet ·
  latest live data observed <b>${esc(dataAsOf)}</b> · page generated ${esc(fmtTime(state.generatedAt))}</div>
  ${opts.banner ? `<div class="banner">${opts.banner}</div>` : ""}
  ${opts.readOnly ? "" : `<div class="controls">
    <button id="run">▶ Run agent cycle now (live CoinGecko data)</button>
    <form id="add" class="row"><input id="mint" placeholder="Add Solana mint address to watchlist…" autocomplete="off">
    <button type="submit">Add &amp; score</button></form>
  </div>
  <div id="status" role="status"></div>`}
</header>
<main>
  <h2>Watchlist — riskiest first <span class="muted small">(${state.latest.length} scored · ${state.snapshotCount} snapshots stored)</span></h2>
  <div class="cards">${cards}${pending || ""}${state.latest.length === 0 && !pending ? `<div class="card muted">${opts.readOnly ? "No snapshots in this snapshot yet." : "No snapshots yet. Add a mint above or run a cycle."}</div>` : ""}</div>
  ${state.selected ? evidencePanel(state.selected, state.history) : ""}
  <div class="cols" id="alerts">
    <section class="card"><h2>Risk-level alerts</h2><ul>${alerts}</ul></section>
    <section class="card"><h2>Solana devnet Memo anchors</h2>
      ${state.agentAddress ? `<p class="muted small">Agent devnet address <code>${esc(state.agentAddress)}</code> (dedicated keypair, devnet only, no real funds)</p>` : ""}
      <ul>${memos}</ul></section>
  </div>
  <section class="card" style="margin-top:18px"><h2>Agent cycles</h2><ul>${cycles || "<li class='muted'>No cycles yet.</li>"}</ul></section>
</main>
<footer>
  Data by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a>. Risk scores are heuristics over
  public data — not financial advice and not a guarantee a token is safe or a scam. TailGuard never trades and never
  touches user wallets; devnet Memo anchoring only proves the agent acted at a time. Built for the CoinGecko × Superteam
  “Long Tail” hackathon (AI Agents track).
</footer>
${opts.readOnly ? "" : `<script>
  const status = document.getElementById('status');
  async function post(path, body) {
    status.textContent = 'Agent cycle running — fetching live CoinGecko data…';
    document.querySelectorAll('button').forEach(b => b.disabled = true);
    try {
      const r = await fetch(path, {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body||{})});
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || ('HTTP '+r.status));
      status.textContent = j.message || 'Done. Reloading…';
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      status.textContent = 'Failed: ' + e.message;
      document.querySelectorAll('button').forEach(b => b.disabled = false);
    }
  }
  document.getElementById('run').addEventListener('click', () => post('/api/run'));
  document.getElementById('add').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const mint = document.getElementById('mint').value.trim();
    if (mint.length < 32) { status.textContent = 'That does not look like a Solana mint address.'; return; }
    post('/api/watch', {address: mint});
  });
</script>`}
</body></html>`;
}
