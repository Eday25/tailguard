// Minimal .env loader (no dependency). Reads KEY=VALUE lines from the repo
// root .env when the variable is not already set. Values are never logged.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function repoRoot(): string {
  // apps/agent/src/env.ts -> repo root is three levels up.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

export function loadEnv(path = join(repoRoot(), ".env")): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key] !== undefined && process.env[key] !== "") continue;
    process.env[key] = raw.replace(/^["']|["']$/g, "");
  }
}

/** Dedicated devnet agent keypair path (generated locally, gitignored). */
export function devnetKeypairPath(): string {
  return process.env.TAILGUARD_DEVNET_KEYPAIR || join(repoRoot(), "data", "agent-devnet.keypair.json");
}
