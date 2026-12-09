// CoinGecko API client (Pro / Analyst plan).
//
// The API key is read from the COINGECKO_API_KEY environment variable and is
// only ever sent as the x-cg-pro-api-key header from the server/agent side.
// It must never reach the frontend, the repo, or logs.
//
// Endpoints used (onchain / GeckoTerminal data via CoinGecko):
//   GET /onchain/networks/solana/tokens/{address}
//   GET /onchain/networks/solana/tokens/{address}/pools
//   GET /onchain/networks/solana/tokens/{address}/info
// TODO(verify with live Analyst key, 9 Dec): confirm holders endpoint shape
// and plan gating; scoring already degrades gracefully without it.

export interface CoinGeckoClientOptions {
  apiKey?: string;
  baseUrl?: string;
  /** Cache TTL per URL in ms. Default 60s — agent cycles are minutes apart. */
  cacheTtlMs?: number;
  maxRetries?: number;
  /** Per-request timeout ms (default 30s) so a hung connection cannot
   *  stall an agent cycle or the dashboard "run now" forever. */
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

interface CacheEntry {
  at: number;
  body: unknown;
}

export class CoinGeckoError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class CoinGeckoClient {
  private apiKey: string;
  private baseUrl: string;
  private cacheTtlMs: number;
  private maxRetries: number;
  private timeoutMs: number;
  private fetchFn: typeof fetch;
  private cache = new Map<string, CacheEntry>();
  /** Timestamps of recent requests, for a simple self rate-limit guard. */
  private requestTimes: number[] = [];

  constructor(opts: CoinGeckoClientOptions = {}) {
    this.apiKey = opts.apiKey ?? process.env.COINGECKO_API_KEY ?? "";
    this.baseUrl = (opts.baseUrl ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
    this.cacheTtlMs = opts.cacheTtlMs ?? 60_000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  get hasKey(): boolean {
    return this.apiKey.length > 0;
  }

  private guardRateLimit(): void {
    // Analyst plan: 500 RPM. Self-limit far below that; the agent polls a
    // small watchlist every few minutes, so this should never trip in
    // practice — it exists to make a runaway loop fail loudly, not burn quota.
    const now = Date.now();
    this.requestTimes = this.requestTimes.filter((t) => now - t < 60_000);
    if (this.requestTimes.length >= 120) {
      throw new CoinGeckoError(429, "TailGuard self rate-limit guard tripped (120 req/min)");
    }
    this.requestTimes.push(now);
  }

  async get(path: string): Promise<unknown> {
    if (!this.hasKey) {
      throw new CoinGeckoError(0, "COINGECKO_API_KEY is not set (see .env.example)");
    }
    const url = `${this.baseUrl}${path}`;
    const cached = this.cache.get(url);
    if (cached && Date.now() - cached.at < this.cacheTtlMs) return cached.body;

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      this.guardRateLimit();
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          headers: { "x-cg-pro-api-key": this.apiKey, accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        // Network error / timeout: retry with backoff like a 5xx.
        lastError = new CoinGeckoError(0, `CoinGecko request failed for ${path}: ${e instanceof Error ? e.message : String(e)}`);
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      if (res.ok) {
        const body: unknown = await res.json();
        this.cache.set(url, { at: Date.now(), body });
        return body;
      }
      if (res.status === 429 || res.status >= 500) {
        lastError = new CoinGeckoError(res.status, `CoinGecko ${res.status} for ${path}`);
        const retryAfter = Number(res.headers.get("retry-after") ?? "0");
        const waitMs = retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw new CoinGeckoError(res.status, `CoinGecko ${res.status} for ${path}`);
    }
    throw lastError ?? new CoinGeckoError(0, `CoinGecko request failed for ${path}`);
  }

  token(address: string): Promise<unknown> {
    return this.get(`/onchain/networks/solana/tokens/${address}`);
  }

  tokenPools(address: string): Promise<unknown> {
    return this.get(`/onchain/networks/solana/tokens/${address}/pools`);
  }

  tokenInfo(address: string): Promise<unknown> {
    return this.get(`/onchain/networks/solana/tokens/${address}/info`);
  }

  /** Trending Solana pools — discovery surface for long-tail candidates. */
  trendingPools(): Promise<unknown> {
    return this.get(`/onchain/networks/solana/trending_pools`);
  }

  /** Newest Solana pools — where fresh long-tail risk shows up first. */
  newPools(): Promise<unknown> {
    return this.get(`/onchain/networks/solana/new_pools`);
  }
}
