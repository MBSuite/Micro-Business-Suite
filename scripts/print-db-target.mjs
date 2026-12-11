#!/usr/bin/env node
// Print the DB target (masked: user@host/database) without connecting.
// Usage: pnpm db:target

import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
import { resolveDbTarget, formatTargetLabel } from "./_lib/db-target-guard.mjs";

// Match `lib/db.ts`: POSTGRES_URL has precedence over DATABASE_URL.
const url = process.env.POSTGRES_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL or POSTGRES_URL is not set");
  process.exit(1);
}

const target = resolveDbTarget(url);
console.log(formatTargetLabel(target));
