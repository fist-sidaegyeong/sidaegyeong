#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  GeminiEmbeddingProvider,
  NoopEmbeddingProvider,
  type EmbeddingProvider,
} from "./lib/embeddings.ts";
import { runIngestPipeline } from "./lib/pipeline.ts";
import { LocalJsonStore, SupabaseRestStore } from "./lib/store.ts";
import type {
  DatabaseSnapshot,
  IdRegistryFile,
  SidaegyeongIngestBundle,
  WorldAdapterOutput,
} from "./lib/types.ts";
import { convertWorldAdapterToBundle } from "./lib/world-adapter-import.ts";

function printUsage(): void {
  console.log(`Usage:
  node --experimental-strip-types web/scripts/ingest.ts --input <bundle.json> [options]

Options:
  --input <path>             Path to ingest bundle JSON (or WorldAdapter JSON with --world-adapter)
  --world-adapter            Treat --input as PR #22 Stage 9 WorldAdapter output
  --registry <path>          Optional world/id_registry.json v1.1 path (with --world-adapter)
  --batch-id <id>            Override bundle batch_id
  --local-state <path>       Persist simulated 9-table state to a local JSON file
  --dry-run                  Validate, filter, and chunk without writing (default unless --apply/--local-state)
  --apply                    Write to Supabase via SUPABASE_URL + SUPABASE_SERVICE_INGEST_KEY
  --embed-provider <mode>    none (default) | gemini (only allowed with --apply + GEMINI_API_KEY)
  --max-chunk-chars <n>      Max characters per chunk (default: 900)
  --overlap-chars <n>        Overlap characters between split parts (default: 100)
  --report <path>            Write JSON ingest report to file
  --help                     Show this help message
`);
}

function readJsonFile<T>(filePath: string): T {
  const abs = resolve(filePath);
  return JSON.parse(readFileSync(abs, "utf8")) as T;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      "world-adapter": { type: "boolean", default: false },
      registry: { type: "string" },
      "batch-id": { type: "string" },
      "local-state": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      "embed-provider": { type: "string", default: "none" },
      "max-chunk-chars": { type: "string" },
      "overlap-chars": { type: "string" },
      report: { type: "string" },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });

  if (values.help) {
    printUsage();
    return;
  }

  if (!values.input) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (values.apply && values["dry-run"]) {
    throw new Error("Cannot pass both --apply and --dry-run.");
  }
  if (values.apply && values["local-state"]) {
    throw new Error("Cannot pass both --apply and --local-state.");
  }

  const embedMode = values["embed-provider"] ?? "none";
  if (embedMode !== "none" && embedMode !== "gemini") {
    throw new Error(`Invalid --embed-provider '${embedMode}'. Use 'none' or 'gemini'.`);
  }
  if (embedMode === "gemini" && !values.apply) {
    throw new Error(
      "Refusing external Gemini embedding calls without --apply (safety guard).",
    );
  }

  const rawInput = readJsonFile<unknown>(values.input);
  let bundle: SidaegyeongIngestBundle;
  let conversionWarnings: string[] = [];

  if (values["world-adapter"]) {
    const batchId =
      values["batch-id"]?.trim() ||
      `batch_stage9_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    const registry = values.registry
      ? readJsonFile<IdRegistryFile>(values.registry)
      : undefined;
    const converted = convertWorldAdapterToBundle(
      rawInput as WorldAdapterOutput,
      batchId,
      registry,
    );
    bundle = converted.bundle;
    conversionWarnings = converted.warnings;
  } else {
    bundle = rawInput as SidaegyeongIngestBundle;
  }

  let mode: "dry_run" | "local_state" | "supabase_apply";
  let store: LocalJsonStore | SupabaseRestStore;

  if (values.apply) {
    const supabaseUrl = process.env.SUPABASE_URL ?? "";
    const ingestKey = process.env.SUPABASE_SERVICE_INGEST_KEY ?? "";
    store = new SupabaseRestStore({
      supabaseUrl,
      serviceIngestKey: ingestKey,
    });
    mode = "supabase_apply";
  } else if (values["local-state"] && !values["dry-run"]) {
    store = new LocalJsonStore(resolve(values["local-state"]));
    mode = "local_state";
  } else {
    // Dry run: load initial state read-only if --local-state is provided, never write back.
    const initial = values["local-state"]
      ? new LocalJsonStore(resolve(values["local-state"])).snapshot
      : undefined;
    store = new LocalJsonStore(null, initial as DatabaseSnapshot | undefined);
    mode = "dry_run";
  }

  let embedder: EmbeddingProvider = new NoopEmbeddingProvider();
  if (embedMode === "gemini") {
    embedder = new GeminiEmbeddingProvider({
      apiKey: process.env.GEMINI_API_KEY ?? "",
      model: process.env.GEMINI_EMBEDDING_MODEL,
    });
  }

  const maxChars = values["max-chunk-chars"]
    ? Number.parseInt(values["max-chunk-chars"], 10)
    : undefined;
  const overlapChars = values["overlap-chars"]
    ? Number.parseInt(values["overlap-chars"], 10)
    : undefined;

  const report = await runIngestPipeline(bundle, {
    mode,
    store,
    embedder,
    batchIdOverride: values["batch-id"],
    chunkerOptions: {
      ...(maxChars !== undefined ? { maxChars } : {}),
      ...(overlapChars !== undefined ? { overlapChars } : {}),
    },
  });

  if (conversionWarnings.length > 0) {
    report.warnings.unshift(...conversionWarnings);
  }

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (values.report) {
    const reportPath = resolve(values.report);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, serialized, "utf8");
  }
  process.stdout.write(serialized);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`ingest error: ${message}\n`);
  process.exitCode = 1;
});
