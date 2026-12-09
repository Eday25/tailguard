# TailGuard

**An autonomous risk sentinel for long-tail Solana tokens.** TailGuard watches
the small Solana tokens you hold, scores their risk with a deterministic,
auditable engine grounded in CoinGecko data, explains exactly what changed,
and records risk-level changes on Solana itself.

Built for the CoinGecko x Superteam "Long Tail" hackathon, AI Agents track.
Data by [CoinGecko](https://www.coingecko.com).

**Live demo:** https://tailguard.beacon.host
**Source code:** https://github.com/Eday25/tailguard

> Status: work in progress (build window 1–15 Dec 2026). Scoring engine,
> CoinGecko client, SQLite snapshot store, autonomous scheduler cycle,
> delta briefs/alerts, long-tail discovery, Solana RPC authority
> cross-check, the dashboard UI and Solana devnet Memo anchoring are in
> and verified live (8 Dec 2026). Live read-only demo:
> https://tailguard.beacon.host — demo video will be added before submission.

## Screenshots

Real dashboard, live CoinGecko data observed 8 Dec 2026 (timestamps are
shown in the UI itself; not fixture data):

![TailGuard dashboard — watchlist, risk scores and evidence panel, live data 8 Dec 2026](docs/screenshots/dashboard-2026-12-08.png)

![TailGuard alerts, devnet Memo anchors and agent cycles, 8 Dec 2026](docs/screenshots/alerts-memo-2026-12-08.png)

## Why

Holders of small Solana tokens usually find out a token turned dangerous
after the pool is drained: liquidity quietly shrinks, a few wallets hold most
of the supply, mint/freeze authority is still live. Price dashboards don't
answer "is this still safe to hold, and what changed?"

TailGuard answers with a **0–100 risk score where every point is traceable**:
each factor shows its observed value, its thresholds, and the exact data
source it came from. No LLM guessing numbers, no hallucinated figures.

## How it works

1. The agent polls a watchlist of Solana tokens on a cycle (default 15 min).
2. For each token it pulls CoinGecko onchain data (token, pools, holders)
   and cross-checks mint/freeze authority directly via Solana RPC mainnet.
3. The deterministic scoring engine (`packages/core`) computes the score:
   liquidity depth vs market cap (25), top-10 holder concentration (20),
   mint authority (15), freeze authority (10), pool age (10), 24h volatility
   (10), volume/liquidity churn (10). Missing inputs are excluded and the
   score renormalized, with a reported confidence.
4. Deltas between snapshots become a plain-language brief ("liquidity
   -38%, top-10 holder share 44% -> 61%; risk level MODERATE -> HIGH").
5. When a token's risk level changes, the agent signs a Solana devnet Memo
   transaction containing the snapshot hash, score and token — a verifiable
   onchain trail of its alerts. The dashboard shows the anchor log with
   explorer links; failed anchors are recorded with their exact error.

## How CoinGecko API is used

CoinGecko is the core data source, via the onchain (GeckoTerminal) endpoints
on the Pro API with an Analyst-plan key:

- `GET /onchain/networks/solana/tokens/{address}` — price, market cap,
  24h price change.
- `GET /onchain/networks/solana/tokens/{address}/pools` — pool reserves
  (liquidity), 24h volume, pool creation dates.
- `GET /onchain/networks/solana/tokens/{address}/info` — GT score, holder
  data, authority flags.
- `GET /onchain/networks/solana/trending_pools` and `.../new_pools` —
  long-tail candidate discovery (pool reserve band $5k–$1M).

The client (`packages/core/src/coingecko.ts`) caches responses, backs off on
429/5xx, and self-limits request rate. The key lives only in a server-side
`.env` (see `.env.example`); it is never sent to the frontend or committed.
Every scored field records which endpoint it came from, and the UI shows that
provenance next to each number. CoinGecko attribution is shown in the UI.

## How Solana is used

- **Mainnet data**: all watched tokens, pools and holders are Solana mainnet
  assets, sourced through CoinGecko onchain endpoints.
- **Authority cross-check**: mint/freeze authority is verified directly
  against Solana RPC mainnet (`getAccountInfo`, jsonParsed, on the mint),
  not just taken from the API; the evidence panel names the RPC as source.
- **Agent action onchain**: risk-level changes are anchored with a signed
  Memo transaction on Solana devnet from a dedicated agent keypair (never a
  user wallet, faucet-funded devnet SOL only), linkable in any explorer.
  Transaction serialization and Ed25519 signing are implemented in
  `apps/agent/src/memo.ts` (zero dependencies); the memo text carries the
  SHA-256 hash of the scored snapshot so anyone can verify exactly which
  data the agent acted on. `npm run agent:memo-test` anchors the latest
  stored snapshot as an explicitly-labelled manual test (not a fake alert);
  `npm run agent:memo` lists the anchor log.
  **First anchor confirmed (8 Dec 2026 23:36 WIB):** the agent devnet
  address `FYGNvxRunBpnd1BW3Y3dmdVs59KDemYVfud5n3Mhqw8N` was funded with
  5 devnet SOL via the official web faucet (the public RPC faucet
  `requestAirdrop` is closed — HTTP 410). On the next live cycle Poppy
  changed LOW → MODERATE (score 32 → 38.4) and the anchor confirmed:
  [4bwi6Yct…iWWwZ](https://explorer.solana.com/tx/4bwi6YctCb6bqX9WF8g9m4wRorQM8wbaGw3Qtdkh8vGtxVEiiafiRPA5U4yipGrYR6WcTHnzQHQZBSF95iKiWWwZ?cluster=devnet)
  (slot 530884638, fee 5,000 lamports, memo carries the snapshot
  SHA-256). Level-change anchors are now fully automatic; earlier failed
  attempts stay in the anchor log with their exact error rather than
  hidden.
- **Solana Action**: an acknowledge-alert Action endpoint so a holder can
  sign an acknowledgement from their own wallet. _(planned)_

## Setup

Requires Node.js >= 22 (uses built-in `node:sqlite`). No dependencies to install for the core/agent yet.

```bash
cp .env.example .env   # add your COINGECKO_API_KEY and watchlist
npm test               # unit tests (synthetic fixtures, labelled)
npm run agent:fixture  # scoring demo on labelled synthetic fixtures
npm run agent:discover # live long-tail candidates from CoinGecko pools
npm run agent -- <solana-mint-address> [more...]  # one live cycle, persisted
npm run agent:watch    # autonomous scheduler (default every 15 min)
npm run agent:list     # watchlist + latest scores from SQLite
node apps/agent/src/index.ts --alerts             # risk-level change feed
node apps/agent/src/index.ts --history <mint>     # snapshot history + deltas
npm run web            # dashboard UI at http://127.0.0.1:4173
npm run agent:memo     # Solana devnet Memo anchor log
npm run agent:memo-test  # anchor latest snapshot (labelled manual test)
```

The dashboard (`apps/web`, `node:http`, zero dependencies) renders the
watchlist riskiest-first, a per-token evidence panel (value, thresholds,
points and data source per factor), delta briefs, the alert feed, devnet
Memo anchors with explorer links, and agent cycles — all from SQLite, with
CoinGecko attribution and data timestamps on the page. "Run agent cycle
now" and "Add & score" trigger a live CoinGecko cycle server-side; the API
key never reaches the browser. `GET /api/state` exposes the same state as
JSON. Set `PORT`/`HOST` to deploy.

Snapshots, delta briefs and alerts persist in `data/tailguard.sqlite`
(node:sqlite, zero dependencies). Each cycle cross-checks mint/freeze
authority via Solana RPC mainnet (`--no-rpc` to skip, `--no-store` for a
dry run).

Environment variables are documented in `.env.example`. Never commit `.env`.

On first use the agent generates its dedicated Solana devnet keypair at
`data/agent-devnet.keypair.json` (chmod 600, gitignored — never a user
wallet, never committed). Fund that address with devnet SOL from the
official web faucet before expecting Memo anchors to confirm; without
funds, failed anchors are recorded in the anchor log with their exact
error. A fresh clone starts with an empty SQLite store under `data/`
(also gitignored); the first live cycle creates it.

## Repository layout

- `packages/core` — types, deterministic scoring engine, delta briefs,
  CoinGecko client, payload normalization. Unit-tested, zero dependencies.
- `apps/agent` — the monitoring agent: cycle runner, interval scheduler,
  SQLite snapshot/alert/Memo-anchor store, devnet Memo anchoring, CLI
  (discover/add/list/history/alerts/memo).
- `apps/web` — dashboard UI server + pure HTML renderer (unit-tested).
- `deploy/` — public-demo hosting: static snapshot exporter + Dockerfile.
  Live read-only demo: https://tailguard.beacon.host (static snapshot of
  real agent output, labelled with its data-as-of time; refresh =
  re-export + re-publish). The interactive server's POST endpoints are
  unauthenticated for local use, so any public server deploy must set
  `TAILGUARD_READ_ONLY=1` — see `deploy/README.md`.

## Honest limitations

- Risk scores are heuristics over public data, not financial advice and not
  a guarantee a token is safe or a scam.
- Holder-concentration data depends on API plan availability; when missing,
  the factor is excluded and confidence drops instead of guessing.
- Devnet Memo anchoring proves the agent acted at a time; it does not move
  funds and is not a trading feature. TailGuard never trades.
