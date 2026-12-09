# TailGuard public demo hosting

## Security rule (read first)

The interactive dashboard (`npm run web`) has **unauthenticated** POST
endpoints — `POST /api/run` (spend CoinGecko quota + maybe sign a devnet
Memo) and `POST /api/watch` (add any mint and score it). That is fine on
`127.0.0.1` and **never safe on the public internet**: anyone could drain
the CoinGecko quota. The CoinGecko key itself is only ever sent server-side
as the `x-cg-pro-api-key` header and never reaches browsers, but quota
abuse does not need the key.

So a public demo is one of these two shapes only:

## Option A — static snapshot (current live demo, beacon.host)

```bash
npm run agent            # one live cycle (or agent:watch on a schedule)
npm run export:static    # -> deploy/dist-static/ (index + per-token pages + state.json)
# publish deploy/dist-static/ to any static host; re-publish to refresh
```

- Contains only computed scores, evidence, alerts, memo-anchor links.
- No API key (the exporter does not even load `.env`), no keypair, no
  endpoints, zero CoinGecko quota per visitor.
- Page banner labels the exact data-as-of and export timestamps
  (WIB + UTC), so a stale snapshot can never masquerade as live.
- beacon.host Free plan fits: static sites never expire with a free
  account; refresh by publishing a new version to the same slug.
  (beacon.host Workers could proxy live data, but Free has no D1/KV
  persistence and a public live-fetch endpoint would need caching +
  fixed-watchlist + rate limits to protect quota — not worth it vs.
  scheduled re-export for this demo.)

## Option B — server deploy (Docker, read-only web + separate agent)

```bash
docker build -t tailguard .
# 1) agent: the only process with the key; writes SQLite on the volume
docker run -d --env-file .env -v tailguard-data:/app/data tailguard \
  node apps/agent/src/index.ts --watch --interval-min 15
# 2) public web: read-only, no key needed at all
docker run -d -p 4173:4173 -v tailguard-data:/app/data \
  -e TAILGUARD_READ_ONLY=1 tailguard
```

- `TAILGUARD_READ_ONLY=1` hides the controls and answers every POST with
  403. Verify after deploy: `curl -X POST https://<host>/api/run` → 403.
- Pass `COINGECKO_API_KEY` only to the agent process via the host's
  secret/env store. Never commit it, never bake it into the image
  (`.dockerignore` excludes `.env`, keypairs, and `data/`).
- The devnet keypair is generated on the volume on first agent run
  (devnet only, no real funds). Do not upload a local keypair.
- Any Node ≥22 host without Docker works the same: `npm run web` with
  `HOST=0.0.0.0 TAILGUARD_READ_ONLY=1`, agent via cron/systemd timer.
