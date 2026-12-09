// Solana devnet Memo anchoring for risk-level changes.
//
// When a watched token's risk level changes, the agent signs a Memo
// transaction on Solana devnet containing the snapshot hash, score, level
// transition and token mint — a public, verifiable trail that the agent
// acted at that time. Devnet only, from a dedicated agent keypair generated
// locally (never a user wallet, never real funds; fees are paid from the
// free devnet faucet). TailGuard never trades.
//
// Zero dependencies, like the rest of the repo: base58, legacy transaction
// serialization and Ed25519 signing (node:crypto) are implemented here
// instead of pulling in @solana/web3.js. The wire format is the standard
// Solana legacy transaction: compact-u16 signature count + 64-byte
// signatures + message (header, account keys, recent blockhash,
// instructions). The single instruction calls the Memo program with the
// memo text as data and the agent key as signer.

import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  sign as cryptoSign,
  type KeyObject,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RiskReport, TokenSnapshot } from "../../../packages/core/src/types.ts";

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";

// ---------------------------------------------------------------- base58
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits: number[] = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => B58[d]).join("");
}

export function base58Decode(text: string): Uint8Array {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros++;
  const bytes: number[] = [];
  for (let i = zeros; i < text.length; i++) {
    const idx = B58.indexOf(text[i]);
    if (idx < 0) throw new Error(`invalid base58 character: ${text[i]}`);
    let carry = idx;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) out[zeros + i] = bytes[bytes.length - 1 - i];
  return out;
}

// ---------------------------------------------------------------- keypair
export interface AgentKeypair {
  /** base58 public key (the devnet agent address). */
  address: string;
  publicKeyRaw: Uint8Array;
  privateKey: KeyObject;
}

function keypairFromSeed(seed: Uint8Array): AgentKeypair {
  if (seed.length !== 32) throw new Error("ed25519 seed must be 32 bytes");
  // PKCS8 DER prefix for Ed25519 + raw 32-byte seed.
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.from(seed),
  ]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string };
  if (!jwk.x) throw new Error("could not derive ed25519 public key");
  const publicKeyRaw = new Uint8Array(Buffer.from(jwk.x, "base64url"));
  return { address: base58Encode(publicKeyRaw), publicKeyRaw, privateKey };
}

/**
 * Load the dedicated devnet agent keypair, generating and persisting one
 * (chmod 600, gitignored `*.keypair.json`) on first use. File format is the
 * Solana-standard JSON array of 64 bytes (seed || public key), so the same
 * file also works with the Solana CLI if a judge wants to inspect it.
 */
export function loadOrCreateKeypair(path: string): AgentKeypair {
  if (existsSync(path)) {
    const raw = JSON.parse(readFileSync(path, "utf8")) as number[];
    if (!Array.isArray(raw) || raw.length !== 64) {
      throw new Error(`keypair file ${path} is not a 64-byte Solana keypair JSON`);
    }
    return keypairFromSeed(new Uint8Array(raw.slice(0, 32)));
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" }) as { d?: string; x?: string };
  if (!jwk.d || !jwk.x) throw new Error("could not export generated ed25519 key");
  const seed = new Uint8Array(Buffer.from(jwk.d, "base64url"));
  const kp = keypairFromSeed(seed);
  mkdirSync(dirname(path) || ".", { recursive: true });
  const bytes = [...seed, ...kp.publicKeyRaw];
  writeFileSync(path, JSON.stringify(bytes), { mode: 0o600 });
  return kp;
}

// ---------------------------------------------------------------- memo text
/** Canonical JSON (sorted keys) so the snapshot hash is stable. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
}

export function snapshotHash(snapshot: TokenSnapshot, report: RiskReport): string {
  return createHash("sha256").update(canonical({ snapshot, report })).digest("hex");
}

export interface MemoAnchorInput {
  snapshot: TokenSnapshot;
  report: RiskReport;
  /** Previous level for a real level-change anchor; null for a manual test anchor. */
  prevLevel: string | null;
  kind: "level-change" | "manual-test";
}

export function buildMemoText(input: MemoAnchorInput): { text: string; hash: string } {
  const hash = snapshotHash(input.snapshot, input.report);
  const transition =
    input.kind === "level-change" && input.prevLevel
      ? `${input.prevLevel}->${input.report.level}`
      : `level=${input.report.level} (manual anchor test, no level change)`;
  const text =
    `TailGuard ${input.kind} | ${input.snapshot.symbol} ${input.snapshot.address} | ` +
    `${transition} score=${input.report.score}/100 confidence=${input.report.confidence} | ` +
    `observed=${input.snapshot.observedAt} | snapshot sha256=${hash} | ` +
    `data: CoinGecko onchain + Solana RPC authority check`;
  return { text, hash };
}

// ------------------------------------------------------------- transaction
function compactU16(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const byte = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(byte);
      break;
    }
    out.push(byte | 0x80);
  }
  return new Uint8Array(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * Serialize + sign a legacy Solana transaction with one Memo instruction.
 * Account keys: [agent (signer, writable fee payer), Memo program (readonly)].
 * Returns the base64 wire transaction and its signature (base58).
 */
export function buildMemoTransaction(
  kp: AgentKeypair,
  memoText: string,
  recentBlockhash: string,
): { wireBase64: string; signature: string; message: Uint8Array } {
  const blockhash = base58Decode(recentBlockhash);
  if (blockhash.length !== 32) throw new Error("recent blockhash must decode to 32 bytes");
  const memoProgram = base58Decode(MEMO_PROGRAM_ID);
  const data = new TextEncoder().encode(memoText);
  const message = concat([
    new Uint8Array([1, 0, 1]), // header: 1 signer, 0 readonly signed, 1 readonly unsigned
    compactU16(2),
    kp.publicKeyRaw,
    memoProgram,
    blockhash,
    compactU16(1), // one instruction
    new Uint8Array([1]), // programIdIndex = Memo program
    compactU16(1), // one account
    new Uint8Array([0]), // account index = agent signer
    compactU16(data.length),
    data,
  ]);
  const signature = new Uint8Array(cryptoSign(null, message, kp.privateKey));
  const wire = concat([compactU16(1), signature, message]);
  return {
    wireBase64: Buffer.from(wire).toString("base64"),
    signature: base58Encode(signature),
    message,
  };
}

// ------------------------------------------------------------------- RPC
export interface DevnetRpc {
  call<T>(method: string, params: unknown[]): Promise<T>;
}

export function devnetRpc(url = process.env.SOLANA_DEVNET_RPC_URL ?? DEFAULT_DEVNET_RPC): DevnetRpc {
  let id = 0;
  return {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        result?: T; error?: { message?: string; code?: number };
      };
      if (!res.ok && !body.error) throw new Error(`devnet RPC ${method} HTTP ${res.status}`);
      if (body.error) {
        throw new Error(
          `devnet RPC ${method} error ${body.error.code ?? ""}: ${body.error.message ?? JSON.stringify(body.error)}`,
        );
      }
      return body.result as T;
    },
  };
}

export async function devnetBalanceLamports(rpc: DevnetRpc, address: string): Promise<number> {
  const r = await rpc.call<{ value: number }>("getBalance", [address]);
  return r.value;
}

/** Free devnet faucet. Throws with the RPC's exact message when rate-limited. */
export async function requestDevnetAirdrop(
  rpc: DevnetRpc,
  address: string,
  lamports = 100_000_000, // 0.1 SOL — enough for thousands of Memo fees
): Promise<string> {
  return rpc.call<string>("requestAirdrop", [address, lamports]);
}

export interface AnchorResult {
  signature: string;
  memoText: string;
  snapshotHash: string;
  explorerUrl: string;
  agentAddress: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Anchor one memo on devnet: ensure fee balance (faucet if empty), fetch a
 * fresh blockhash, sign, send, and poll until confirmed (or timeout, in
 * which case the signature is still returned with confirmed=false via the
 * thrown error message naming it — callers record status honestly).
 */
export async function anchorMemo(
  kp: AgentKeypair,
  input: MemoAnchorInput,
  opts: { rpc?: DevnetRpc; log?: (m: string) => void; confirmTimeoutMs?: number } = {},
): Promise<AnchorResult & { confirmed: boolean }> {
  const rpc = opts.rpc ?? devnetRpc();
  const log = opts.log ?? (() => {});
  const { text, hash } = buildMemoText(input);

  let balance = await devnetBalanceLamports(rpc, kp.address);
  if (balance < 10_000) {
    log(`devnet agent ${kp.address} balance ${balance} lamports; requesting free faucet airdrop…`);
    const faucetSig = await requestDevnetAirdrop(rpc, kp.address);
    log(`faucet airdrop tx ${faucetSig}; waiting for balance…`);
    for (let i = 0; i < 30 && balance < 10_000; i++) {
      await sleep(2_000);
      balance = await devnetBalanceLamports(rpc, kp.address);
    }
    if (balance < 10_000) throw new Error(`faucet airdrop ${faucetSig} not credited after 60s (balance ${balance})`);
  }
  log(`devnet agent ${kp.address} balance ${(balance / 1e9).toFixed(4)} SOL (devnet, no real value)`);

  const bh = await rpc.call<{ value: { blockhash: string } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  const tx = buildMemoTransaction(kp, text, bh.value.blockhash);
  const sent = await rpc.call<string>("sendTransaction", [
    tx.wireBase64,
    { encoding: "base64", preflightCommitment: "confirmed" },
  ]);
  if (sent !== tx.signature) log(`note: RPC returned signature ${sent}, locally computed ${tx.signature}`);

  const deadline = Date.now() + (opts.confirmTimeoutMs ?? 60_000);
  let confirmed = false;
  while (Date.now() < deadline) {
    const st = await rpc.call<{ value: Array<{ confirmationStatus?: string; err?: unknown } | null> }>(
      "getSignatureStatuses",
      [[sent], { searchTransactionHistory: true }],
    );
    const s = st.value[0];
    if (s?.err) throw new Error(`memo tx ${sent} failed onchain: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) {
      confirmed = true;
      break;
    }
    await sleep(2_000);
  }
  return {
    signature: sent,
    memoText: text,
    snapshotHash: hash,
    explorerUrl: `https://explorer.solana.com/tx/${sent}?cluster=devnet`,
    agentAddress: kp.address,
    confirmed,
  };
}
