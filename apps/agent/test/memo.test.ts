// Memo anchoring unit tests. Synthetic fixtures only; no network, no funds.
import assert from "node:assert/strict";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scoreToken } from "../../../packages/core/src/scoring.ts";
import { rugToken } from "../../../packages/core/test/fixtures.ts";
import {
  base58Decode,
  base58Encode,
  buildMemoText,
  buildMemoTransaction,
  loadOrCreateKeypair,
  MEMO_PROGRAM_ID,
  snapshotHash,
} from "../src/memo.ts";

test("base58 round-trips and matches known vectors", () => {
  assert.equal(base58Encode(new Uint8Array([0, 0, 1])), "112");
  assert.deepEqual([...base58Decode("112")], [0, 0, 1]);
  const memo = base58Decode(MEMO_PROGRAM_ID);
  assert.equal(memo.length, 32);
  assert.equal(base58Encode(memo), MEMO_PROGRAM_ID);
  assert.throws(() => base58Decode("0OIl"), /invalid base58/);
});

test("keypair generation persists chmod 600 and reloads identically", () => {
  const path = join(mkdtempSync(join(tmpdir(), "tailguard-")), "agent.keypair.json");
  const a = loadOrCreateKeypair(path);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(base58Decode(a.address).length, 32);
  const b = loadOrCreateKeypair(path);
  assert.equal(b.address, a.address);
});

test("memo text carries hash, transition and attribution; manual test is labelled", () => {
  const report = scoreToken(rugToken);
  const change = buildMemoText({ snapshot: rugToken, report, prevLevel: "MODERATE", kind: "level-change" });
  assert.match(change.text, /TailGuard level-change/);
  assert.match(change.text, new RegExp(`MODERATE->${report.level}`));
  assert.match(change.text, /CoinGecko/);
  assert.equal(change.hash, snapshotHash(rugToken, report));
  assert.equal(change.hash.length, 64);
  const manual = buildMemoText({ snapshot: rugToken, report, prevLevel: null, kind: "manual-test" });
  assert.match(manual.text, /manual anchor test, no level change/);
  // Hash is deterministic and sensitive to the data.
  assert.equal(snapshotHash(rugToken, report), change.hash);
  assert.notEqual(snapshotHash({ ...rugToken, priceUsd: 999 }, report), change.hash);
});

test("memo transaction wire format: signature verifies over the message", () => {
  const path = join(mkdtempSync(join(tmpdir(), "tailguard-")), "agent.keypair.json");
  const kp = loadOrCreateKeypair(path);
  const blockhash = base58Encode(new Uint8Array(32).fill(7));
  const tx = buildMemoTransaction(kp, "TailGuard test memo", blockhash);
  const wire = Buffer.from(tx.wireBase64, "base64");
  assert.equal(wire[0], 1); // one signature
  const signature = wire.subarray(1, 65);
  const message = wire.subarray(65);
  assert.deepEqual(Buffer.from(message), Buffer.from(tx.message));
  assert.equal(base58Encode(new Uint8Array(signature)), tx.signature);
  // Header: 1 signer, 0 readonly-signed, 1 readonly-unsigned; 2 account keys.
  assert.deepEqual([...message.subarray(0, 4)], [1, 0, 1, 2]);
  assert.deepEqual([...message.subarray(4, 36)], [...kp.publicKeyRaw]);
  assert.deepEqual([...message.subarray(36, 68)], [...base58Decode(MEMO_PROGRAM_ID)]);
  // Ed25519 signature is valid for the agent public key.
  const pub = createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(kp.publicKeyRaw)]),
    format: "der", type: "spki",
  });
  assert.ok(cryptoVerify(null, message, pub, signature));
  assert.ok(message.includes(Buffer.from("TailGuard test memo")));
});
