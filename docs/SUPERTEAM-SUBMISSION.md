# TailGuard — Draf Teks Submit Superteam (Long Tail, AI Agents track)

> Draf siap copy-paste. Deadline: 16 Des 2026 06:59 WIB.
> Yang masih harus diisi sebelum submit: `[VIDEO_URL]` (setelah video demo direkam ~14 Des, skrip di
> `docs/DEMO-VIDEO-SCRIPT.md`). Bagian di bawah garis adalah teks submitnya.

---

## Title

TailGuard — Autonomous Risk Sentinel for Long-Tail Solana Tokens

## Short description (one-liner)

TailGuard is an autonomous agent that watches small Solana tokens, scores
their risk 0–100 with a deterministic, fully traceable engine grounded in
CoinGecko onchain data, explains exactly what changed between checks, and
anchors every risk-level change on Solana devnet with a signed Memo
transaction.

## Long description

Holders of small Solana tokens usually find out a token turned dangerous
after the pool is drained: liquidity quietly shrinks, a few wallets end up
holding most of the supply, or mint/freeze authority is still live. Price
dashboards don't answer the question that matters: "Is this still safe to
hold, and what changed?"

TailGuard answers it with an autonomous monitoring agent:

- **Watchlist cycles** — the agent polls a watchlist of Solana tokens on a
  schedule (default every 15 minutes) and can also discover long-tail
  candidates from CoinGecko trending/new pools (reserve band $5k–$1M).
- **Deterministic risk score (0–100)** — liquidity depth vs market cap (25),
  top-10 holder concentration (20), mint authority (15), freeze authority
  (10), pool age (10), 24h volatility (10), volume/liquidity churn (10).
  Every point is traceable: each factor shows its observed value, its
  thresholds, and the exact data source it came from. No LLM guessing
  numbers, no hallucinated figures. Missing inputs are excluded and the
  score renormalized, with a reported confidence instead of a guess.
- **Delta briefs and alerts** — snapshots are stored in SQLite and compared
  cycle over cycle, producing plain-language briefs of what changed (e.g.
  liquidity down, top-10 holder share up). When a token crosses into a new
  risk level (LOW / MODERATE / HIGH / CRITICAL), the agent records an alert.
- **Onchain proof of action** — each risk-level change is anchored with a
  signed Memo transaction on Solana devnet carrying the SHA-256 hash of the
  scored snapshot, so anyone can verify exactly which data the agent acted
  on, and when. First anchor confirmed 8 Dec 2026 (Poppy LOW → MODERATE):
  https://explorer.solana.com/tx/4bwi6YctCb6bqX9WF8g9m4wRorQM8wbaGw3Qtdkh8vGtxVEiiafiRPA5U4yipGrYR6WcTHnzQHQZBSF95iKiWWwZ?cluster=devnet
- **Dashboard** — watchlist riskiest-first, a per-token evidence panel
  (value, thresholds, points, provenance per factor), delta briefs, the
  alert feed, devnet Memo anchors with explorer links, and agent cycles.

TailGuard never trades and never touches user wallets. Risk scores are
heuristics over public data — not financial advice and not a guarantee a
token is safe or a scam.

## Links

- Live demo (read-only snapshot of real agent output, data-as-of time shown
  on the page): https://tailguard.beacon.host
- Demo video (≤ 3 min): [VIDEO_URL]
- Source code: https://github.com/Eday25/tailguard

## How CoinGecko API is used

CoinGecko is the core data source, via the onchain (GeckoTerminal)
endpoints on the Pro API:

- `GET /onchain/networks/solana/tokens/{address}` — price, market cap, 24h
  price change.
- `GET /onchain/networks/solana/tokens/{address}/pools` — pool reserves
  (liquidity), 24h volume, pool creation dates.
- `GET /onchain/networks/solana/tokens/{address}/info` — GT score, holder
  data, authority flags.
- `GET /onchain/networks/solana/trending_pools` and `.../new_pools` —
  long-tail candidate discovery.

The client caches responses, backs off on 429/5xx, and self-limits request
rate. The API key lives only in a server-side `.env`; it is never sent to
the frontend or committed. Every scored field records which endpoint it
came from, and the UI shows that provenance next to each number.

## How Solana is used

- **Mainnet data**: all watched tokens, pools and holders are Solana
  mainnet assets, sourced through CoinGecko onchain endpoints.
- **Authority cross-check**: mint/freeze authority is verified directly
  against Solana RPC mainnet (`getAccountInfo`, jsonParsed, on the mint),
  not just taken from the API; the evidence panel names the RPC as source.
- **Agent action onchain**: risk-level changes are anchored with a signed
  Memo transaction on Solana devnet from a dedicated agent keypair (never a
  user wallet, faucet-funded devnet SOL only), linkable in any explorer.
  Transaction serialization and Ed25519 signing are implemented in-repo
  with zero dependencies; the memo text carries the SHA-256 hash of the
  scored snapshot. Failed anchors are recorded in the anchor log with their
  exact error rather than hidden.

## Tech stack

TypeScript on Node.js ≥ 22, zero runtime dependencies (built-in
`node:sqlite` for the snapshot store, `node:http` for the dashboard).
Deterministic scoring engine, CoinGecko client, agent scheduler and Memo
anchoring are all in-repo and unit-tested (`npm test`).

## Attribution

Market and onchain token data by [CoinGecko](https://www.coingecko.com)
(CoinGecko onchain / GeckoTerminal endpoints). CoinGecko attribution is
shown in the dashboard UI and the README. Built for the CoinGecko ×
Superteam "Long Tail" hackathon, AI Agents track. Licensed under MIT
(see `LICENSE` in the repository).
