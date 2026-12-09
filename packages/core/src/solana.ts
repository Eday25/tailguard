// Solana mainnet authority cross-check, straight from RPC.
//
// CoinGecko's token-info already reports mint/freeze authority, but the
// agent verifies the two highest-stakes flags directly against the mint
// account on Solana mainnet (`getAccountInfo`, jsonParsed) so a stale or
// wrong API field can never hide a live mint authority. Read-only; no
// wallet, no signing, no funds.

export interface MintAuthorities {
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
}

export interface SolanaRpcOptions {
  rpcUrl?: string;
  fetchFn?: typeof fetch;
}

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

/** Parse a getAccountInfo jsonParsed response for a mint account. */
export function parseMintAuthorities(body: unknown): MintAuthorities {
  const result = asObj(asObj(body).result);
  const value = result.value;
  if (value === null || value === undefined) {
    throw new Error("Solana RPC: mint account not found");
  }
  const parsed = asObj(asObj(asObj(value).data).parsed);
  const info = asObj(parsed.info);
  if (parsed.type !== "mint" || !("mintAuthority" in info)) {
    // Not a classic SPL mint (e.g. Token-2022 layout RPC could not parse):
    // report unknown rather than guessing; scoring renormalizes.
    return { mintAuthorityActive: null, freezeAuthorityActive: null };
  }
  return {
    mintAuthorityActive: info.mintAuthority !== null && info.mintAuthority !== undefined,
    freezeAuthorityActive: info.freezeAuthority !== null && info.freezeAuthority !== undefined,
  };
}

export async function fetchMintAuthorities(
  address: string,
  opts: SolanaRpcOptions = {},
): Promise<MintAuthorities> {
  const rpcUrl = opts.rpcUrl ?? process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
  const fetchFn = opts.fetchFn ?? fetch;
  const res = await fetchFn(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [address, { encoding: "jsonParsed", commitment: "confirmed" }],
    }),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
  const body: unknown = await res.json();
  const err = asObj(body).error;
  if (err) throw new Error(`Solana RPC error: ${JSON.stringify(asObj(err).message ?? err)}`);
  return parseMintAuthorities(body);
}
