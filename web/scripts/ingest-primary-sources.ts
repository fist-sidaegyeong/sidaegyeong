#!/usr/bin/env node
/**
 * Traceable Primary-Source Ingest CLI for Sidaegyeong.
 *
 * Usage:
 *   node --experimental-strip-types scripts/ingest-primary-sources.ts \
 *     --bundle scripts/bundles/primary_sources_1926_bookstore_danseongsa.json \
 *     --dry-run
 *
 *   node --experimental-strip-types scripts/ingest-primary-sources.ts \
 *     --bundle scripts/bundles/primary_sources_1926_bookstore_danseongsa.json \
 *     --apply --embed-provider gemini
 *
 *   node --experimental-strip-types scripts/ingest-primary-sources.ts \
 *     --revoke-version src_nl_cnts_00094295867:v1 --reason "test"
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  GeminiEmbeddingProvider,
  NoopEmbeddingProvider,
  type EmbeddingProvider,
} from "./lib/embeddings.ts";
import {
  runPrimarySourceIngest,
  SupabasePrimarySourceRepo,
  type PrimarySourceBundle,
} from "./lib/primary-source-ingest.ts";
import { SupabasePrivateStorageClient } from "./lib/storage-artifacts.ts";

function loadEnvFile(envPath: string): void {
  if (!existsSync(envPath)) return;
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

async function main() {
  loadEnvFile(resolve(process.cwd(), ".env.local"));

  const args = process.argv.slice(2);
  const bundlePath = getArg(args, "--bundle");
  const isApply = args.includes("--apply");
  const isDryRun = args.includes("--dry-run") || !isApply;
  const embedProviderArg = getArg(args, "--embed-provider") ?? (isApply ? "gemini" : "none");
  const revokeVersionArg = getArg(args, "--revoke-version");
  const reasonArg = getArg(args, "--reason") ?? "version_revocation";

  const supabaseUrl = process.env.SUPABASE_URL;
  const ingestKey = process.env.SUPABASE_SERVICE_INGEST_KEY;
  if (!supabaseUrl || !ingestKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_INGEST_KEY must be set in environment or .env.local.");
  }

  const repo = new SupabasePrimarySourceRepo({
    supabaseUrl,
    serviceIngestKey: ingestKey,
  });

  if (revokeVersionArg) {
    const [sourceId, version] = revokeVersionArg.split(":");
    if (!sourceId || !version) {
      throw new Error("--revoke-version expects <source_id>:<artifact_version>");
    }
    const res = await repo.revokeArtifactVersion(sourceId, version, reasonArg);
    console.log(JSON.stringify({ action: "revoke_version", ...res }, null, 2));
    return;
  }

  if (!bundlePath) {
    throw new Error("--bundle <path> is required.");
  }

  const bundle = JSON.parse(
    readFileSync(resolve(bundlePath), "utf8"),
  ) as PrimarySourceBundle;

  const storage = new SupabasePrivateStorageClient({
    supabaseUrl,
    serviceIngestKey: ingestKey,
  });

  let embedder: EmbeddingProvider = new NoopEmbeddingProvider();
  if (embedProviderArg === "gemini") {
    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      throw new Error("GEMINI_API_KEY is required when --embed-provider gemini.");
    }
    const rawModel = (process.env.GEMINI_EMBEDDING_MODEL || "").trim();
    const resolvedModel =
      !rawModel || rawModel === "text-embedding-004"
        ? "gemini-embedding-001"
        : rawModel;
    embedder = new GeminiEmbeddingProvider({
      apiKey: geminiKey,
      model: resolvedModel,
    });
  }

  const report = await runPrimarySourceIngest(bundle, {
    mode: isDryRun ? "dry_run" : "apply",
    repo,
    storage,
    embedder,
  });

  console.log(JSON.stringify(report, null, 2));
  if (report.rejected.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
