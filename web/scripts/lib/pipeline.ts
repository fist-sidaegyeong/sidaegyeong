import {
  chunkApprovedSource,
  computeSourceContentSha256,
  type ChunkerOptions,
} from "./chunker.ts";
import {
  isValidEmbeddingVector,
  NoopEmbeddingProvider,
  type EmbeddingProvider,
} from "./embeddings.ts";
import {
  evaluateClaimGates,
  evaluateEvidenceGates,
  evaluateSourceGates,
  isNonEmptyRevokedAt,
  isSourceRowPublishEligible,
  isSourceRowRagEligible,
  isStrictTrue,
} from "./governance.ts";
import { createEmptyCounts, type IngestStore } from "./store.ts";
import {
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
  type ClaimEvidenceRow,
  type ClaimRow,
  type EntityRow,
  type IngestReport,
  type PlacementRow,
  type PublicMediaRow,
  type RagSourceRow,
  type RelationRow,
  type RevokeReport,
  type SidaegyeongIngestBundle,
} from "./types.ts";
import {
  doesPlacementMatchEntity,
  ENTITY_KINDS,
  HSO_CATEGORIES,
  isValidEntityId,
  isValidHttpsUrl,
  isValidKindMatch,
  isValidSceneDate,
  isValidSha256,
  isValidSourceId,
  validateSelectableNodeNames,
} from "./validators.ts";

export interface IngestPipelineOptions {
  mode: "dry_run" | "local_state" | "supabase_apply";
  store: IngestStore;
  embedder?: EmbeddingProvider;
  chunkerOptions?: ChunkerOptions;
  batchIdOverride?: string;
  nowIso?: string;
}

/**
 * Runs the 9-table ordered ingest pipeline with fail-closed governance gates:
 * 1. entities -> 2. rag_sources -> 3. public_media -> 4. placements ->
 * 5. claims -> 6. relations -> 7. rag_chunks (model_ok & use_in_rag ONLY) ->
 * 8. claim_evidence -> 9. entity_cards rebuild.
 */
export async function runIngestPipeline(
  bundle: SidaegyeongIngestBundle,
  options: IngestPipelineOptions,
): Promise<IngestReport> {
  const startedAt = options.nowIso ?? new Date().toISOString();
  const batchId = (options.batchIdOverride ?? bundle.batch_id ?? "").trim();
  if (!batchId) {
    throw new Error("batch_id is required.");
  }

  const embedder = options.embedder ?? new NoopEmbeddingProvider();
  const store = options.store;

  const report: IngestReport = {
    mode: options.mode,
    batch_id: batchId,
    graph_version: bundle.graph_version ?? null,
    started_at: startedAt,
    finished_at: startedAt,
    counts: {
      entities: createEmptyCounts(),
      rag_sources: createEmptyCounts(),
      public_media: createEmptyCounts(),
      placements: createEmptyCounts(),
      claims: createEmptyCounts(),
      relations: createEmptyCounts(),
      rag_chunks: createEmptyCounts(),
      claim_evidence: createEmptyCounts(),
      entity_cards: createEmptyCounts(),
    },
    embedding_calls: 0,
    embedded_chunks: 0,
    blocked_model_sources: [],
    blocked_rag_sources: [],
    rejected: [],
    warnings: [],
  };

  const reject = (table: string, id: string, code: string, reason: string) => {
    report.rejected.push({ table, id, code, reason });
    const key = table as keyof IngestReport["counts"];
    if (report.counts[key]) {
      report.counts[key].rejected++;
    }
  };

  const affectedEntityIds = new Set<string>();
  const allowedEntityIds = new Set<string>();
  const allowedSourceRows = new Map<string, RagSourceRow>();
  const allowedClaimRows = new Map<string, ClaimRow>();
  const allowedChunkSource = new Map<string, string>();
  const blockedSourceIds = new Set<string>();

  // 1. Entities
  for (const input of bundle.entities ?? []) {
    if (!isValidEntityId(input.entity_id)) {
      reject(
        "entities",
        String(input.entity_id),
        "INVALID_ENTITY_ID",
        `entity_id '${input.entity_id}' violates PR #8 v1.1 grammar.`,
      );
      continue;
    }
    if (!ENTITY_KINDS.includes(input.kind) || !isValidKindMatch(input.entity_id, input.kind)) {
      reject(
        "entities",
        input.entity_id,
        "ENTITY_KIND_MISMATCH",
        `entity_id '${input.entity_id}' prefix does not match kind '${input.kind}'.`,
      );
      continue;
    }
    if (input.category && !HSO_CATEGORIES.includes(input.category)) {
      reject(
        "entities",
        input.entity_id,
        "INVALID_HSO_CATEGORY",
        `category '${input.category}' is not one of the 7 official HSO categories.`,
      );
      continue;
    }
    if (isNonEmptyRevokedAt(input.revoked_at)) {
      reject("entities", input.entity_id, "ENTITY_REVOKED", "Entity is revoked.");
      continue;
    }
    if (!isStrictTrue(input.publish_ok)) {
      report.counts.entities.skipped++;
      report.warnings.push(
        `Skipped entity '${input.entity_id}' because publish_ok is not strictly true.`,
      );
      continue;
    }
    if (input.mapping_status === "rejected") {
      reject(
        "entities",
        input.entity_id,
        "MAPPING_REJECTED",
        "Entity mapping_status is 'rejected'.",
      );
      continue;
    }
    if (input.era_valid_from && !isValidSceneDate(input.era_valid_from)) {
      reject(
        "entities",
        input.entity_id,
        "INVALID_DATE",
        `Invalid era_valid_from '${input.era_valid_from}'.`,
      );
      continue;
    }
    if (input.era_valid_to && !isValidSceneDate(input.era_valid_to)) {
      reject(
        "entities",
        input.entity_id,
        "INVALID_DATE",
        `Invalid era_valid_to '${input.era_valid_to}'.`,
      );
      continue;
    }

    const row: EntityRow = {
      entity_id: input.entity_id,
      kind: input.kind,
      category: input.category ?? null,
      label_ko: input.label_ko.trim(),
      label_en: input.label_en ?? null,
      mapping_status: input.mapping_status ?? "pending_review",
      evidence_tier: input.evidence_tier ?? "curated_only",
      ontology_uri: input.ontology_uri ?? null,
      pr5_uri: input.pr5_uri ?? null,
      era_valid_from: input.era_valid_from ?? null,
      era_valid_to: input.era_valid_to ?? null,
      era_note: input.era_note ?? null,
      publish_ok: true,
    };

    const outcome = await store.upsertEntity(row);
    report.counts.entities[outcome]++;
    allowedEntityIds.add(row.entity_id);
    affectedEntityIds.add(row.entity_id);
  }

  // 2. RAG Sources (governance gate + hash conflict check + anti-resurrection guard)
  const ragEligibleInputs: Array<{
    row: RagSourceRow;
    regions: NonNullable<SidaegyeongIngestBundle["rag_sources"]>[number]["regions"];
  }> = [];

  for (const input of bundle.rag_sources ?? []) {
    if (!isValidSourceId(input.source_id)) {
      reject(
        "rag_sources",
        String(input.source_id),
        "INVALID_SOURCE_ID",
        `source_id '${input.source_id}' must match ^src_[a-z0-9_]+$ without '__'. (Store uppercase original numbers in catalog_id.)`,
      );
      blockedSourceIds.add(String(input.source_id));
      continue;
    }

    if (input.public_url && !isValidHttpsUrl(input.public_url)) {
      reject(
        "rag_sources",
        input.source_id,
        "INVALID_PUBLIC_URL",
        `public_url '${input.public_url}' must be a valid https:// URL.`,
      );
      blockedSourceIds.add(input.source_id);
      continue;
    }

    const computedSha =
      input.content_sha256 && input.content_sha256.trim().length > 0
        ? input.content_sha256.trim().toLowerCase()
        : input.regions && input.regions.length > 0
          ? computeSourceContentSha256(input.regions)
          : null;

    if (computedSha && !isValidSha256(computedSha)) {
      reject(
        "rag_sources",
        input.source_id,
        "INVALID_SHA256",
        `content_sha256 must be a 64-character lowercase hex digest.`,
      );
      blockedSourceIds.add(input.source_id);
      continue;
    }

    const existing = await store.getSource(input.source_id);
    const decision = evaluateSourceGates(input, existing);

    if (!decision.allow_model) {
      report.blocked_model_sources.push(input.source_id);
    }
    if (!decision.allow_rag_chunk) {
      report.blocked_rag_sources.push(input.source_id);
    }

    if (!decision.allow_store_metadata) {
      blockedSourceIds.add(input.source_id);
      reject(
        "rag_sources",
        input.source_id,
        decision.blocked_reasons.includes("EXISTING_SOURCE_REVOKED_NO_RESURRECTION")
          ? "REVOKED_NO_RESURRECTION"
          : decision.blocked_reasons.includes("SOURCE_EXPOSES_PII")
            ? "PII_BLOCKED"
            : decision.blocked_reasons.includes("SOURCE_REVOKED")
              ? "SOURCE_REVOKED"
              : "GATE_BLOCKED",
        decision.blocked_reasons.join("; "),
      );
      continue;
    }

    // Conflict guard (schema561): same source_id with different content_sha256 must NOT overwrite.
    if (
      existing &&
      existing.content_sha256 &&
      computedSha &&
      existing.content_sha256 !== computedSha
    ) {
      blockedSourceIds.add(input.source_id);
      reject(
        "rag_sources",
        input.source_id,
        "SOURCE_CONTENT_HASH_CONFLICT",
        `Existing sha256 '${existing.content_sha256}' differs from incoming '${computedSha}'. Review before overwriting.`,
      );
      continue;
    }

    const row: RagSourceRow = {
      source_id: input.source_id,
      title: input.title.trim(),
      archive_name: input.archive_name.trim(),
      // Preserve catalog_id (original native number) verbatim!
      catalog_id: input.catalog_id ?? null,
      public_url: input.public_url ?? null,
      year_label: input.year_label ?? null,
      license_type: (input.license_type ?? "").trim(),
      credit_line: input.credit_line.trim(),
      asset_type: input.asset_type,
      source_origin: input.source_origin ?? "github",
      review_status: "approved",
      publish_ok: decision.allow_publish,
      model_ok: decision.allow_model,
      use_in_rag: decision.allow_rag_chunk,
      content_sha256: computedSha,
      export_batch_id: batchId,
      revoked_at: null,
      revoked_reason: null,
    };

    const outcome = await store.upsertSource(row);
    report.counts.rag_sources[outcome]++;
    allowedSourceRows.set(row.source_id, row);

    if (decision.allow_rag_chunk && input.regions && input.regions.length > 0) {
      ragEligibleInputs.push({ row, regions: input.regions });
    } else if (!decision.allow_rag_chunk && input.regions && input.regions.length > 0) {
      report.warnings.push(
        `Source '${row.source_id}' stored for card/biblio only; ${input.regions.length} region(s) blocked from chunking/embedding (${decision.blocked_reasons.join(", ")}).`,
      );
    }
  }

  // 3. Public Media
  for (const input of bundle.public_media ?? []) {
    if (!isStrictTrue(input.publish_ok) || isNonEmptyRevokedAt(input.revoked_at)) {
      report.counts.public_media.skipped++;
      continue;
    }
    if (input.entity_id) {
      const entity = allowedEntityIds.has(input.entity_id)
        ? true
        : Boolean(await store.getEntity(input.entity_id));
      if (!entity) {
        reject(
          "public_media",
          input.media_id,
          "ORPHAN_ENTITY_REF",
          `entity_id '${input.entity_id}' does not exist.`,
        );
        continue;
      }
    }
    if (input.source_id) {
      const src =
        allowedSourceRows.get(input.source_id) ??
        (await store.getSource(input.source_id));
      if (!src || !isSourceRowPublishEligible(src)) {
        reject(
          "public_media",
          input.media_id,
          "SOURCE_NOT_PUBLIC_OR_REVOKED",
          `source_id '${input.source_id}' is not approved/public or is revoked.`,
        );
        continue;
      }
    }

    const row: PublicMediaRow = {
      media_id: input.media_id,
      entity_id: input.entity_id ?? null,
      source_id: input.source_id ?? null,
      media_type: input.media_type,
      r2_key: input.r2_key,
      asset_version: input.asset_version ?? "v1",
      access_mode: input.access_mode ?? "signed_url",
      caption: input.caption ?? null,
      credit_line: input.credit_line,
      sort_order: input.sort_order ?? 0,
      publish_ok: true,
      revoked_at: null,
    };
    const outcome = await store.upsertMedia(row);
    report.counts.public_media[outcome]++;
  }

  // 4. Placements (multi-placement safe; public_street allows place_id: null)
  for (const input of bundle.placements ?? []) {
    if (!doesPlacementMatchEntity(input.placement_id, input.entity_id)) {
      reject(
        "placements",
        String(input.placement_id),
        "INVALID_PLACEMENT_ID",
        `placement_id '${input.placement_id}' does not match entity_id '${input.entity_id}'.`,
      );
      continue;
    }
    if (!isStrictTrue(input.publish_ok)) {
      report.counts.placements.skipped++;
      continue;
    }
    const entityExists =
      allowedEntityIds.has(input.entity_id) ||
      Boolean(await store.getEntity(input.entity_id));
    if (!entityExists) {
      reject(
        "placements",
        input.placement_id,
        "ORPHAN_ENTITY_REF",
        `entity_id '${input.entity_id}' does not exist.`,
      );
      continue;
    }
    if (input.place_id) {
      const placeExists =
        allowedEntityIds.has(input.place_id) ||
        Boolean(await store.getEntity(input.place_id));
      if (!placeExists) {
        reject(
          "placements",
          input.placement_id,
          "ORPHAN_PLACE_REF",
          `place_id '${input.place_id}' does not exist.`,
        );
        continue;
      }
    }
    const sceneDate = input.scene_date ?? bundle.scene_date ?? DEFAULT_SCENE_DATE;
    if (!isValidSceneDate(sceneDate)) {
      reject(
        "placements",
        input.placement_id,
        "INVALID_SCENE_DATE",
        `Invalid scene_date '${sceneDate}'.`,
      );
      continue;
    }
    const nodeNames = input.selectable_node_names ?? [];
    const nodeCheck = validateSelectableNodeNames(
      nodeNames,
      input.placement_id,
      input.entity_id,
    );
    if (!nodeCheck.ok) {
      reject(
        "placements",
        input.placement_id,
        "INVALID_SELECTABLE_NODES",
        nodeCheck.errors.join(" "),
      );
      continue;
    }

    const row: PlacementRow = {
      placement_id: input.placement_id,
      entity_id: input.entity_id,
      place_id: input.place_id ?? null,
      scene_id: input.scene_id ?? bundle.scene_id ?? DEFAULT_SCENE_ID,
      scene_date: sceneDate,
      era_variant: input.era_variant ?? "1926",
      spatial_tier: input.spatial_tier ?? null,
      placement_scope: input.placement_scope ?? null,
      position_json: input.position_json ?? { x: 0, y: 0, z: 0 },
      rotation_json: input.rotation_json ?? { x: 0, y: 0, z: 0 },
      scale_json: input.scale_json ?? { x: 1, y: 1, z: 1 },
      glb_media_id: input.glb_media_id ?? null,
      selectable_node_names: nodeNames,
      interaction_functions: input.interaction_functions ?? [],
      interactive: input.interactive ?? true,
      display_role: input.display_role ?? "exhibit_prop",
      publish_ok: true,
    };
    const outcome = await store.upsertPlacement(row);
    report.counts.placements[outcome]++;
  }

  // 5. Claims (enforce origin_type vs evidence_level separation)
  for (const input of bundle.claims ?? []) {
    const entityExists =
      allowedEntityIds.has(input.entity_id) ||
      Boolean(await store.getEntity(input.entity_id));
    if (!entityExists) {
      reject(
        "claims",
        input.claim_id,
        "ORPHAN_ENTITY_REF",
        `entity_id '${input.entity_id}' does not exist.`,
      );
      continue;
    }

    const existingClaim = await store.getClaim(input.claim_id);
    if (existingClaim && isNonEmptyRevokedAt(existingClaim.revoked_at)) {
      reject(
        "claims",
        input.claim_id,
        "REVOKED_NO_RESURRECTION",
        `Existing claim '${input.claim_id}' is revoked and cannot be resurrected by re-ingest.`,
      );
      continue;
    }

    const decision = evaluateClaimGates(input);
    if (!decision.allow_publish) {
      reject(
        "claims",
        input.claim_id,
        decision.blocked_reasons.some((r) => r.startsWith("INVALID_ORIGIN_EVIDENCE_LEVEL"))
          ? "INVALID_ORIGIN_EVIDENCE_LEVEL"
          : decision.blocked_reasons.includes("CLAIM_REVOKED")
            ? "CLAIM_REVOKED"
            : decision.blocked_reasons.includes("CLAIM_EXPOSES_PII")
              ? "PII_BLOCKED"
              : "GATE_BLOCKED",
        decision.blocked_reasons.join("; "),
      );
      continue;
    }

    const row: ClaimRow = {
      claim_id: input.claim_id,
      entity_id: input.entity_id,
      claim_type: input.claim_type,
      statement_ko: input.statement_ko.trim(),
      structured_value_json: input.structured_value_json ?? null,
      scene_date_scope: input.scene_date_scope ?? null,
      place_scope_id: input.place_scope_id ?? null,
      origin_type: input.origin_type,
      evidence_level: input.evidence_level,
      review_status: "approved",
      publish_ok: true,
      model_ok: decision.allow_model,
      revoked_at: null,
    };
    const outcome = await store.upsertClaim(row);
    report.counts.claims[outcome]++;
    allowedClaimRows.set(row.claim_id, row);
    affectedEntityIds.add(row.entity_id);
  }

  // 6. Relations
  for (const input of bundle.relations ?? []) {
    if (!isStrictTrue(input.publish_ok) || isNonEmptyRevokedAt(input.revoked_at)) {
      report.counts.relations.skipped++;
      continue;
    }
    const subjExists =
      allowedEntityIds.has(input.subject_id) ||
      Boolean(await store.getEntity(input.subject_id));
    const objExists =
      allowedEntityIds.has(input.object_id) ||
      Boolean(await store.getEntity(input.object_id));
    if (!subjExists || !objExists) {
      reject(
        "relations",
        input.relation_id,
        "ORPHAN_ENTITY_REF",
        `subject_id '${input.subject_id}' or object_id '${input.object_id}' does not exist.`,
      );
      continue;
    }
    if (input.claim_id) {
      const claim =
        allowedClaimRows.get(input.claim_id) ??
        (await store.getClaim(input.claim_id));
      if (!claim || !claim.publish_ok || isNonEmptyRevokedAt(claim.revoked_at)) {
        reject(
          "relations",
          input.relation_id,
          "ORPHAN_OR_BLOCKED_CLAIM_REF",
          `claim_id '${input.claim_id}' is missing, non-public, or revoked.`,
        );
        continue;
      }
    }

    const row: RelationRow = {
      relation_id: input.relation_id,
      subject_id: input.subject_id,
      predicate: input.predicate,
      object_id: input.object_id,
      scene_date_from: input.scene_date_from ?? null,
      scene_date_to: input.scene_date_to ?? null,
      origin_type: input.origin_type,
      confidence: input.confidence ?? null,
      claim_id: input.claim_id ?? null,
      publish_ok: true,
      revoked_at: null,
    };
    const outcome = await store.upsertRelation(row);
    report.counts.relations[outcome]++;
  }

  // 7. RAG Chunks + Conditional Embedding (ONLY approved + publish_ok + model_ok + use_in_rag + non-revoked)
  for (const { row: source, regions } of ragEligibleInputs) {
    if (!regions || regions.length === 0) continue;
    if (!isSourceRowRagEligible(source)) {
      report.blocked_rag_sources.push(source.source_id);
      continue;
    }

    const chunks = chunkApprovedSource(source, regions, {
      ...options.chunkerOptions,
      embeddingModel: embedder.model,
    });

    let sourceChunkFailed = false;
    const processedChunkIds: string[] = [];

    for (const chunk of chunks) {
      const existing = await store.getChunk(chunk.chunk_id);
      const existingContentMatches =
        existing !== undefined &&
        existing.content === chunk.content &&
        (!existing.content_sha256 ||
          !chunk.content_sha256 ||
          existing.content_sha256 === chunk.content_sha256);
      const existingModelMatches =
        existing !== undefined && existing.embedding_model === chunk.embedding_model;
      const existingVectorValid =
        existing !== undefined && isValidEmbeddingVector(existing.embedding);

      if (
        existing &&
        existingContentMatches &&
        existingModelMatches &&
        existingVectorValid &&
        isSourceRowRagEligible(source)
      ) {
        // Preserve existing valid vector on unchanged re-ingest (0 extra embedding calls).
        chunk.embedding = existing.embedding;
        chunk.embedding_model = existing.embedding_model;
        chunk.is_active = true;
      } else {
        let vector: number[] | null = null;
        try {
          vector = await embedder.embed(chunk, source);
        } catch (err) {
          sourceChunkFailed = true;
          reject(
            "rag_chunks",
            chunk.chunk_id,
            "EMBEDDING_FAILED",
            err instanceof Error ? err.message : String(err),
          );
          continue;
        }

        if (vector !== null) {
          if (!isValidEmbeddingVector(vector)) {
            sourceChunkFailed = true;
            reject(
              "rag_chunks",
              chunk.chunk_id,
              "INVALID_EMBEDDING_VECTOR",
              `Invalid embedding vector returned for chunk '${chunk.chunk_id}'.`,
            );
            continue;
          }
          report.embedding_calls++;
          report.embedded_chunks++;
          chunk.embedding = vector;
          chunk.is_active = true;
        } else {
          // No new vector available (e.g. --embed-provider none).
          // Never keep a stale vector linked to changed content/model; exclude from search.
          chunk.embedding = null;
          if (existing && (!existingContentMatches || !existingModelMatches)) {
            chunk.is_active = false;
          }
        }
      }

      const outcome = await store.upsertChunk(chunk);
      report.counts.rag_chunks[outcome]++;
      processedChunkIds.push(chunk.chunk_id);
      allowedChunkSource.set(chunk.chunk_id, source.source_id);
      for (const eid of chunk.entity_ids) {
        affectedEntityIds.add(eid);
      }
    }

    // Deactivate shrunk/orphaned chunks ONLY within this source and ONLY if no chunk failed.
    if (!sourceChunkFailed) {
      await store.deactivateStaleChunksForSource(
        source.source_id,
        processedChunkIds,
      );
    }
  }

  // 8. Claim Evidence (links claims <-> sources <-> optional chunks)
  for (const input of bundle.claim_evidence ?? []) {
    const decision = evaluateEvidenceGates(input);
    if (!decision.allow_publish) {
      reject(
        "claim_evidence",
        input.evidence_id,
        decision.blocked_reasons.includes("EVIDENCE_REVOKED")
          ? "EVIDENCE_REVOKED"
          : "GATE_BLOCKED",
        decision.blocked_reasons.join("; "),
      );
      continue;
    }

    if (blockedSourceIds.has(input.source_id)) {
      reject(
        "claim_evidence",
        input.evidence_id,
        "SOURCE_BLOCKED",
        `source_id '${input.source_id}' was rejected by governance gates.`,
      );
      continue;
    }

    const source =
      allowedSourceRows.get(input.source_id) ??
      (await store.getSource(input.source_id));
    if (!source || !isSourceRowPublishEligible(source)) {
      reject(
        "claim_evidence",
        input.evidence_id,
        "SOURCE_NOT_PUBLIC_OR_REVOKED",
        `source_id '${input.source_id}' is missing, non-public, or revoked.`,
      );
      continue;
    }

    const claim =
      allowedClaimRows.get(input.claim_id) ??
      (await store.getClaim(input.claim_id));
    if (!claim || !claim.publish_ok || isNonEmptyRevokedAt(claim.revoked_at)) {
      reject(
        "claim_evidence",
        input.evidence_id,
        "CLAIM_MISSING_OR_BLOCKED",
        `claim_id '${input.claim_id}' is missing, non-public, or revoked.`,
      );
      continue;
    }

    if (input.chunk_id) {
      const chunkSourceId =
        allowedChunkSource.get(input.chunk_id) ??
        (await store.getChunk(input.chunk_id))?.source_id;
      if (!chunkSourceId || chunkSourceId !== input.source_id) {
        reject(
          "claim_evidence",
          input.evidence_id,
          "CHUNK_SOURCE_MISMATCH",
          `chunk_id '${input.chunk_id}' is missing or does not belong to source_id '${input.source_id}'.`,
        );
        continue;
      }
    }

    const effectiveModelOk =
      decision.allow_model && claim.model_ok && source.model_ok;

    const row: ClaimEvidenceRow = {
      evidence_id: input.evidence_id,
      claim_id: input.claim_id,
      source_id: input.source_id,
      chunk_id: input.chunk_id ?? null,
      support_role: input.support_role ?? "direct_primary",
      biblio_field: input.biblio_field ?? null,
      locator_json: input.locator_json ?? {},
      excerpt_public: input.excerpt_public ?? null,
      review_status: "approved",
      publish_ok: true,
      model_ok: effectiveModelOk,
      revoked_at: null,
    };

    const outcome = await store.upsertEvidence(row);
    report.counts.claim_evidence[outcome]++;
    affectedEntityIds.add(claim.entity_id);
  }

  // 9. Rebuild Entity Cards from active, approved, non-revoked data ONLY
  const rebuiltCards = await store.rebuildEntityCards(
    Array.from(affectedEntityIds),
    batchId,
    startedAt,
  );
  report.counts.entity_cards.updated = rebuiltCards.length;

  await store.flush();

  report.blocked_model_sources = Array.from(new Set(report.blocked_model_sources)).sort();
  report.blocked_rag_sources = Array.from(new Set(report.blocked_rag_sources)).sort();
  report.finished_at = options.nowIso ?? new Date().toISOString();
  return report;
}

export interface RevokePipelineOptions {
  mode: "dry_run" | "local_state" | "supabase_apply";
  store: IngestStore;
  sourceId: string;
  reason: string;
  nowIso?: string;
}

/**
 * Executes the 4-step revocation protocol:
 * 1. Lock source flags (`publish_ok/model_ok/use_in_rag = false`, `revoked_at = now`).
 * 2. Deactivate `rag_chunks` derived from the source.
 * 3. Block `public_media` and report R2 keys that must be deleted.
 * 4. Block `claim_evidence` and rebuild affected `entity_cards` immediately.
 */
export async function runRevokePipeline(
  options: RevokePipelineOptions,
): Promise<RevokeReport> {
  if (!isValidSourceId(options.sourceId)) {
    throw new Error(`Invalid source_id '${options.sourceId}'.`);
  }
  const reason = options.reason.trim();
  if (!reason) {
    throw new Error("A non-empty revocation reason is required.");
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const warnings: string[] = [];

  const result = await options.store.revokeSource(
    options.sourceId,
    reason,
    nowIso,
  );
  const rebuiltCards = await options.store.rebuildEntityCards(
    result.affected_entity_ids,
    null,
    nowIso,
  );
  await options.store.flush();

  if (!result.source_found) {
    warnings.push(`Source '${options.sourceId}' was not found in store.`);
  }
  if (result.orphaned_claim_ids.length > 0) {
    warnings.push(
      `${result.orphaned_claim_ids.length} claim(s) now have zero active evidence (excluded from cards & get_active_entity_claims; review claims.revoked_at if needed).`,
    );
  }
  if (result.r2_keys_to_delete.length > 0) {
    warnings.push(
      `${result.r2_keys_to_delete.length} R2 object(s) must be deleted separately to block previously signed URLs.`,
    );
  }

  return {
    mode: options.mode,
    source_id: options.sourceId,
    reason,
    revoked_at: nowIso,
    source_found: result.source_found,
    deactivated_chunks: result.deactivated_chunks,
    blocked_media: result.blocked_media,
    blocked_evidence: result.blocked_evidence,
    rebuilt_entity_cards: rebuiltCards,
    orphaned_claim_ids: result.orphaned_claim_ids,
    affected_relation_ids: result.affected_relation_ids,
    r2_keys_to_delete: result.r2_keys_to_delete,
    r2_deleted: false,
    warnings,
  };
}
