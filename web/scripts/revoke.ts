#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runRevokePipeline } from "./lib/pipeline.ts";
import { LocalJsonStore, SupabaseRestStore } from "./lib/store.ts";

function printUsage(): void {
  console.log(`Usage:
  node --experimental-strip-types web/scripts/revoke.ts --source-id <src_...> --reason <text> [options]

Options:
  --source-id <id>           Canonical source_id to revoke (required)
  --reason <text>            Audit reason for revocation (required)
  --local-state <path>       Execute revocation against local JSON state file
  --dry-run                  Preview impact without persisting changes
  --apply                    Execute Supabase RPC revoke_source_immediately + rebuild entity_cards
  --report <path>            Write JSON revoke report to file
  --help                     Show this help message
`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "source-id": { type: "string" },
      reason: { type: "string" },
      "local-state": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      report: { type: "string" },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });

  if (values.help) {
    printUsage();
    return;
  }

  if (!values["source-id"] || !values.reason) {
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

  let mode: "dry_run" | "local_state" | "supabase_apply";
  let store: LocalJsonStore | SupabaseRestStore;

  if (values.apply) {
    store = new SupabaseRestStore({
      supabaseUrl: process.env.SUPABASE_URL ?? "",
      serviceIngestKey: process.env.SUPABASE_SERVICE_INGEST_KEY ?? "",
    });
    mode = "supabase_apply";
  } else if (values["local-state"] && !values["dry-run"]) {
    store = new LocalJsonStore(resolve(values["local-state"]));
    mode = "local_state";
  } else {
    const initial = values["local-state"]
      ? new LocalJsonStore(resolve(values["local-state"])).snapshot
      : undefined;
    store = new LocalJsonStore(null, initial);
    mode = "dry_run";
  }

  const report = await runRevokePipeline({
    mode,
    store,
    sourceId: values["source-id"],
    reason: values.reason,
  });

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
  process.stderr.write(`revoke error: ${message}\n`);
  process.exitCode = 1;
});
