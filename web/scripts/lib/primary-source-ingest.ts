import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  isValidEmbeddingVector,
  NoopEmbeddingProvider,
  type EmbeddingProvider,
} from "./embeddings.ts";
import {
  buildArtifactObjectKey,
  PRIVATE_PRIMARY_SOURCES_BUCKET,
  type ArtifactStorageClient,
  type StoredArtifactReceipt,
} from "./storage-artifacts.ts";
import { buildSupabaseSecretHeaders } from "./store.ts";
import {
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_SCENE_DATE,
  DEFAULT_SCENE_ID,
  type ClaimEvidenceRow,
  type ClaimRow,
  type PlacementRow,
  type RagChunkRow,
  type RagSourceRow,
  type RelationRow,
} from "./types.ts";

export interface SourceArtifactRow {
  artifact_id: string;
  source_id: string;
  artifact_version: string;
  storage_bucket: string;
  storage_object_key: string;
  mime_type: string;
  byte_size: number;
  content_sha256: string;
  edition_label: string | null;
  catalog_id: string | null;
  archive_name: string;
  public_url: string | null;
  rights_storage_ok: boolean;
  rights_ocr_ok: boolean;
  rights_index_ok: boolean;
  rights_model_ok: boolean;
  rights_excerpt_ok: boolean;
  rights_original_public_ok: boolean;
  rights_basis: string;
  review_status: "approved" | "pending_review" | "rejected";
  export_batch_id: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
}

export interface SourceTextUnitRow {
  unit_id: string;
  artifact_id: string;
  source_id: string;
  artifact_version: string;
  page_label: string;
  pdf_page_no: number | null;
  article_title: string;
  section_column: string | null;
  paragraph_no: number;
  bbox_json: Record<string, unknown> | null;
  raw_text: string;
  ocr_draft: string | null;
  verified_text: string;
  search_text: string;
  transcription_coverage: "full" | "partial";
  char_start: number;
  char_end: number;
  unit_sha256: string;
  review_status: "approved" | "pending_review" | "rejected";
  export_batch_id: string | null;
  revoked_at: string | null;
}

export interface PrimaryChunkRow extends RagChunkRow {
  artifact_id: string;
  artifact_version: string;
  unit_id: string;
  chunk_origin_kind: "primary_text" | "biblio_caption" | "claim_summary" | "unverified_legacy";
  char_start: number;
  char_end: number;
  chunker_version: string;
  search_text: string;
}

export interface PrimaryEvidenceRow extends ClaimEvidenceRow {
  artifact_version: string | null;
  unit_id: string | null;
}

export interface PrimarySourceUnitInput {
  unit_id: string;
  page_label: string;
  pdf_page_no?: number | null;
  article_title: string;
  section_column?: string | null;
  paragraph_no: number;
  bbox_json?: Record<string, unknown> | null;
  raw_text: string;
  ocr_draft?: string | null;
  verified_text: string;
  search_text: string;
  transcription_coverage: "full" | "partial";
  entity_ids: string[];
  claim_ids?: string[];
  /** Explicit half-open slice [char_start, char_end) in verified_text; defaults to [0, verified_text.length). */
  char_start?: number;
  char_end?: number;
}

export interface PrimarySourceArtifactInput {
  artifact_id: string;
  source_id: string;
  artifact_version: string;
  archive_slug: string;
  local_file_path: string;
  mime_type: string;
  expected_sha256?: string;
  edition_label: string;
  title: string;
  archive_name: string;
  catalog_id: string;
  public_url: string;
  year_label: string;
  license_type: string;
  credit_line: string;
  rights: {
    storage_ok: boolean;
    ocr_ok: boolean;
    index_ok: boolean;
    model_ok: boolean;
    excerpt_ok: boolean;
    original_public_ok: boolean;
    basis: string;
  };
  review_status: "approved" | "pending_review" | "rejected";
  units: PrimarySourceUnitInput[];
}

export interface PrimarySourceBundle {
  batch_id: string;
  scene_id?: string;
  scene_date?: string;
  artifacts: PrimarySourceArtifactInput[];
  placements?: PlacementRow[];
  claims?: ClaimRow[];
  relations?: RelationRow[];
  claim_evidence?: Array<
    Omit<PrimaryEvidenceRow, "revoked_at"> & { revoked_at?: string | null }
  >;
}

export interface PrimaryIngestReport {
  mode: "dry_run" | "apply";
  batch_id: string;
  sources_planned: number;
  sources_written: number;
  artifacts_uploaded: number;
  artifacts_reused: number;
  total_bytes_planned: number;
  units_written: number;
  units_unchanged: number;
  chunks_written: number;
  chunks_unchanged: number;
  embedding_calls: number;
  placements_written: number;
  claims_written: number;
  relations_written: number;
  evidence_written: number;
  cards_rebuilt: number;
  skipped: Array<{ id: string; reason: string }>;
  rejected: Array<{ id: string; code: string; reason: string }>;
  receipts: StoredArtifactReceipt[];
}

export interface PrimarySourceRepository {
  getSource(sourceId: string): Promise<RagSourceRow | undefined>;
  getArtifact(artifactId: string): Promise<SourceArtifactRow | undefined>;
  getUnit(unitId: string): Promise<SourceTextUnitRow | undefined>;
  getChunk(chunkId: string): Promise<PrimaryChunkRow | undefined>;
  upsertSource(row: RagSourceRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertArtifact(row: SourceArtifactRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertUnit(row: SourceTextUnitRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertChunk(row: PrimaryChunkRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertPlacement(row: PlacementRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertClaim(row: ClaimRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertRelation(row: RelationRow): Promise<"inserted" | "updated" | "unchanged">;
  upsertEvidence(row: PrimaryEvidenceRow): Promise<"inserted" | "updated" | "unchanged">;
  rebuildEntityCards(entityIds: readonly string[], batchId: string, nowIso: string): Promise<string[]>;
  revokeArtifactVersion(
    sourceId: string,
    artifactVersion: string,
    reason: string,
    nowIso: string,
  ): Promise<{
    revoked_artifacts: number;
    revoked_units: number;
    deactivated_chunks: number;
    blocked_evidence: number;
  }>;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

/**
 * Validates strict half-open [char_start, char_end) consistency against verified_text.
 */
export function extractVerifiedSlice(
  verifiedText: string,
  charStart?: number,
  charEnd?: number,
): { char_start: number; char_end: number; slice: string } {
  const start = charStart ?? 0;
  const end = charEnd ?? verifiedText.length;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new Error(`Invalid non-integer char offsets: [${start}, ${end}).`);
  }
  if (start < 0 || end <= start || end > verifiedText.length) {
    throw new Error(
      `Char offsets [${start}, ${end}) out of bounds for verified_text length ${verifiedText.length}.`,
    );
  }
  const slice = verifiedText.slice(start, end);
  if (slice.trim().length === 0) {
    throw new Error(`Slice [${start}, ${end}) is empty/whitespace.`);
  }
  return { char_start: start, char_end: end, slice };
}

export function buildPrimaryChunkId(
  sourceId: string,
  artifactVersion: string,
  unitId: string,
): string {
  const shortUnit = unitId.replace(/^unit_/, "");
  const cleanVer = artifactVersion.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
  return `chk_${shortUnit}_${cleanVer}_01`.replace(
    new RegExp(`_${cleanVer}_${cleanVer}_01$`),
    `_${cleanVer}_01`,
  );
}

/**
 * Runs traceable primary-source ingest:
 * 1) Validates rights gates separately (storage, OCR, index, model, excerpt, original_public).
 * 2) Uploads original file to private Storage bucket & verifies SHA-256 + byte size round-trip.
 * 3) Upserts rag_sources -> source_artifacts -> source_text_units -> primary_text rag_chunks
 *    (with idempotent 0-embed skip when content_sha256 + embedding_model + vector unchanged).
 * 4) Upserts verified placements -> claims -> relations -> claim_evidence -> rebuilds entity_cards.
 */
export async function runPrimarySourceIngest(
  bundle: PrimarySourceBundle,
  options: {
    mode: "dry_run" | "apply";
    repo: PrimarySourceRepository;
    storage: ArtifactStorageClient;
    embedder?: EmbeddingProvider;
    nowIso?: string;
    /** Optional test hook to simulate a DB failure right after Storage upload. */
    failBeforeDbCommit?: () => void;
  },
): Promise<PrimaryIngestReport> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const embedder = options.embedder ?? new NoopEmbeddingProvider();
  const report: PrimaryIngestReport = {
    mode: options.mode,
    batch_id: bundle.batch_id,
    sources_planned: bundle.artifacts.length,
    sources_written: 0,
    artifacts_uploaded: 0,
    artifacts_reused: 0,
    total_bytes_planned: 0,
    units_written: 0,
    units_unchanged: 0,
    chunks_written: 0,
    chunks_unchanged: 0,
    embedding_calls: 0,
    placements_written: 0,
    claims_written: 0,
    relations_written: 0,
    evidence_written: 0,
    cards_rebuilt: 0,
    skipped: [],
    rejected: [],
    receipts: [],
  };

  const affectedEntityIds = new Set<string>();
  const validChunkIds = new Set<string>();
  const validSourceIds = new Set<string>();

  for (const item of bundle.artifacts) {
    if (item.review_status !== "approved") {
      report.skipped.push({
        id: item.artifact_id,
        reason: `review_status='${item.review_status}' (not approved)`,
      });
      continue;
    }
    if (!item.rights.storage_ok) {
      report.skipped.push({
        id: item.artifact_id,
        reason: "rights.storage_ok is false (link-only or redistribution restricted)",
      });
      continue;
    }
    if (!existsSync(item.local_file_path)) {
      report.rejected.push({
        id: item.artifact_id,
        code: "MISSING_ORIGINAL_FILE",
        reason: `File not found: ${item.local_file_path}`,
      });
      continue;
    }

    const existingSource = await options.repo.getSource(item.source_id);
    if (existingSource?.revoked_at) {
      report.rejected.push({
        id: item.source_id,
        code: "SOURCE_REVOKED_NO_RESURRECTION",
        reason: "Existing source is revoked; refusing to resurrect.",
      });
      continue;
    }

    // Compute local hash & target immutable object key
    const preReceipt = await options.storage.ensureUploadedAndVerified({
      localFilePath: item.local_file_path,
      objectKey: "dry-run-probe",
      mimeType: item.mime_type,
      expectedSha256: item.expected_sha256,
      dryRun: true,
    });
    const objectKey = buildArtifactObjectKey({
      archiveSlug: item.archive_slug,
      sourceId: item.source_id,
      artifactVersion: item.artifact_version,
      contentSha256: preReceipt.content_sha256,
      localFilePath: item.local_file_path,
    });

    const receipt = await options.storage.ensureUploadedAndVerified({
      localFilePath: item.local_file_path,
      objectKey,
      mimeType: item.mime_type,
      expectedSha256: item.expected_sha256,
      dryRun: options.mode === "dry_run",
    });
    report.receipts.push(receipt);
    report.total_bytes_planned += receipt.byte_size;
    if (receipt.action === "uploaded_and_verified") report.artifacts_uploaded++;
    if (receipt.action === "reused_verified") report.artifacts_reused++;

    // Validate all units & slices BEFORE touching DB so no partial/corrupt unit enters DB
    const preparedUnits: Array<{
      unitRow: SourceTextUnitRow;
      chunkRow: PrimaryChunkRow;
      needsEmbed: boolean;
    }> = [];

    for (const unit of item.units) {
      const { char_start, char_end, slice } = extractVerifiedSlice(
        unit.verified_text,
        unit.char_start,
        unit.char_end,
      );
      const unitSha = sha256Text(
        `${item.artifact_version}|${unit.page_label}|${unit.article_title}|${unit.verified_text}`,
      );
      const unitRow: SourceTextUnitRow = {
        unit_id: unit.unit_id,
        artifact_id: item.artifact_id,
        source_id: item.source_id,
        artifact_version: item.artifact_version,
        page_label: unit.page_label,
        pdf_page_no: unit.pdf_page_no ?? null,
        article_title: unit.article_title,
        section_column: unit.section_column ?? null,
        paragraph_no: unit.paragraph_no,
        bbox_json: unit.bbox_json ?? null,
        raw_text: unit.raw_text,
        ocr_draft: unit.ocr_draft ?? null,
        verified_text: unit.verified_text,
        search_text: unit.search_text,
        transcription_coverage: unit.transcription_coverage,
        char_start,
        char_end,
        unit_sha256: unitSha,
        review_status: item.review_status,
        export_batch_id: bundle.batch_id,
        revoked_at: null,
      };

      const chunkId = buildPrimaryChunkId(
        item.source_id,
        item.artifact_version,
        unit.unit_id,
      );
      const chunkContentSha = sha256Text(slice);
      const existingChunk = await options.repo.getChunk(chunkId);
      const canReuseEmbedding =
        existingChunk !== undefined &&
        existingChunk.content === slice &&
        existingChunk.content_sha256 === chunkContentSha &&
        existingChunk.embedding_model === embedder.model &&
        isValidEmbeddingVector(existingChunk.embedding);

      const chunkRow: PrimaryChunkRow = {
        chunk_id: chunkId,
        source_id: item.source_id,
        entity_ids: Array.from(new Set(unit.entity_ids)).sort(),
        claim_ids: Array.from(new Set(unit.claim_ids ?? [])).sort(),
        chunk_type: "primary_text",
        chunk_origin_kind: "primary_text",
        artifact_id: item.artifact_id,
        artifact_version: item.artifact_version,
        unit_id: unit.unit_id,
        char_start,
        char_end,
        chunker_version: "primary-v1",
        content: slice,
        content_sha256: chunkContentSha,
        search_text: `${unit.article_title} ${unit.search_text} ${item.catalog_id} ${item.edition_label}`,
        locator_json: {
          page: unit.page_label,
          region: unit.section_column ?? undefined,
          field: unit.article_title,
          part: unit.paragraph_no,
          char_start,
          char_end,
          url: item.public_url,
        },
        embedding: canReuseEmbedding ? existingChunk!.embedding : null,
        embedding_model: embedder.model,
        is_active:
          item.rights.index_ok && item.rights.model_ok && item.rights.excerpt_ok,
      };

      const needsEmbed =
        item.rights.index_ok &&
        item.rights.model_ok &&
        !canReuseEmbedding;

      preparedUnits.push({ unitRow, chunkRow, needsEmbed });
      for (const eid of unit.entity_ids) affectedEntityIds.add(eid);
    }

    if (options.mode === "dry_run") {
      report.sources_written++;
      for (const p of preparedUnits) {
        report.units_written++;
        if (item.rights.index_ok && item.rights.model_ok) {
          report.chunks_written++;
          if (p.needsEmbed) report.embedding_calls++;
          validChunkIds.add(p.chunkRow.chunk_id);
        }
      }
      validSourceIds.add(item.source_id);
      continue;
    }

    // Optional failure-injection hook to verify upload-then-DB-fail leaves zero active rows
    if (options.failBeforeDbCommit) {
      options.failBeforeDbCommit();
    }

    const sourceRow: RagSourceRow = {
      source_id: item.source_id,
      title: item.title,
      archive_name: item.archive_name,
      catalog_id: item.catalog_id,
      public_url: item.public_url,
      year_label: item.year_label,
      license_type: item.license_type,
      credit_line: item.credit_line,
      asset_type: "text",
      source_origin: "drive",
      review_status: "approved",
      publish_ok: item.rights.excerpt_ok,
      model_ok: item.rights.model_ok,
      use_in_rag: item.rights.index_ok && item.rights.model_ok,
      content_sha256: receipt.content_sha256,
      export_batch_id: bundle.batch_id,
      revoked_at: null,
      revoked_reason: null,
    };

    const srcOutcome = await options.repo.upsertSource(sourceRow);
    if (srcOutcome !== "unchanged") report.sources_written++;
    validSourceIds.add(item.source_id);

    const artifactRow: SourceArtifactRow = {
      artifact_id: item.artifact_id,
      source_id: item.source_id,
      artifact_version: item.artifact_version,
      storage_bucket: PRIVATE_PRIMARY_SOURCES_BUCKET,
      storage_object_key: receipt.object_key,
      mime_type: item.mime_type,
      byte_size: receipt.byte_size,
      content_sha256: receipt.content_sha256,
      edition_label: item.edition_label,
      catalog_id: item.catalog_id,
      archive_name: item.archive_name,
      public_url: item.public_url,
      rights_storage_ok: item.rights.storage_ok,
      rights_ocr_ok: item.rights.ocr_ok,
      rights_index_ok: item.rights.index_ok,
      rights_model_ok: item.rights.model_ok,
      rights_excerpt_ok: item.rights.excerpt_ok,
      rights_original_public_ok: item.rights.original_public_ok,
      rights_basis: item.rights.basis,
      review_status: "approved",
      export_batch_id: bundle.batch_id,
      revoked_at: null,
      revoked_reason: null,
    };
    await options.repo.upsertArtifact(artifactRow);

    for (const p of preparedUnits) {
      const unitOutcome = await options.repo.upsertUnit(p.unitRow);
      if (unitOutcome === "unchanged") report.units_unchanged++;
      else report.units_written++;

      // Enforce model_ok & index_ok gates BEFORE chunking/embedding
      if (!item.rights.index_ok || !item.rights.model_ok) {
        report.skipped.push({
          id: p.chunkRow.chunk_id,
          reason: `Blocked from RAG chunk/embedding (index_ok=${item.rights.index_ok}, model_ok=${item.rights.model_ok})`,
        });
        continue;
      }

      if (p.needsEmbed) {
        const vec = await embedder.embed(p.chunkRow, sourceRow);
        if (vec !== null) {
          if (!isValidEmbeddingVector(vec)) {
            throw new Error(`Invalid embedding vector for ${p.chunkRow.chunk_id}`);
          }
          p.chunkRow.embedding = vec;
          report.embedding_calls++;
        } else {
          p.chunkRow.is_active = false;
        }
      }

      const chunkOutcome = await options.repo.upsertChunk(p.chunkRow);
      if (chunkOutcome === "unchanged") report.chunks_unchanged++;
      else report.chunks_written++;
      validChunkIds.add(p.chunkRow.chunk_id);
    }
  }

  // Placements
  for (const pl of bundle.placements ?? []) {
    if (options.mode === "dry_run") {
      report.placements_written++;
      continue;
    }
    const out = await options.repo.upsertPlacement({
      ...pl,
      scene_id: pl.scene_id || bundle.scene_id || DEFAULT_SCENE_ID,
      scene_date: pl.scene_date || bundle.scene_date || DEFAULT_SCENE_DATE,
    });
    if (out !== "unchanged") report.placements_written++;
    affectedEntityIds.add(pl.entity_id);
  }

  // Claims
  for (const cl of bundle.claims ?? []) {
    if (options.mode === "dry_run") {
      report.claims_written++;
      continue;
    }
    const out = await options.repo.upsertClaim(cl);
    if (out !== "unchanged") report.claims_written++;
    affectedEntityIds.add(cl.entity_id);
  }

  // Relations
  for (const rel of bundle.relations ?? []) {
    if (options.mode === "dry_run") {
      report.relations_written++;
      continue;
    }
    const out = await options.repo.upsertRelation(rel);
    if (out !== "unchanged") report.relations_written++;
    affectedEntityIds.add(rel.subject_id);
    affectedEntityIds.add(rel.object_id);
  }

  // Claim evidence
  for (const ev of bundle.claim_evidence ?? []) {
    if (options.mode === "dry_run") {
      report.evidence_written++;
      continue;
    }
    if (!validSourceIds.has(ev.source_id)) {
      const existing = await options.repo.getSource(ev.source_id);
      if (!existing || existing.revoked_at) {
        report.rejected.push({
          id: ev.evidence_id,
          code: "SOURCE_NOT_ACTIVE",
          reason: `Source '${ev.source_id}' not active.`,
        });
        continue;
      }
    }
    if (ev.chunk_id && !validChunkIds.has(ev.chunk_id)) {
      const existingChunk = await options.repo.getChunk(ev.chunk_id);
      if (!existingChunk || !existingChunk.is_active) {
        report.rejected.push({
          id: ev.evidence_id,
          code: "CHUNK_NOT_ACTIVE",
          reason: `Chunk '${ev.chunk_id}' not active.`,
        });
        continue;
      }
    }
    const out = await options.repo.upsertEvidence({
      ...ev,
      revoked_at: ev.revoked_at ?? null,
    });
    if (out !== "unchanged") report.evidence_written++;
  }

  if (options.mode === "apply" && affectedEntityIds.size > 0) {
    const rebuilt = await options.repo.rebuildEntityCards(
      Array.from(affectedEntityIds),
      bundle.batch_id,
      nowIso,
    );
    report.cards_rebuilt = rebuilt.length;
  }

  return report;
}

/** In-memory repository for deterministic unit testing of primary-source ingest & version revocation. */
export class InMemoryPrimarySourceRepo implements PrimarySourceRepository {
  readonly sources = new Map<string, RagSourceRow>();
  readonly artifacts = new Map<string, SourceArtifactRow>();
  readonly units = new Map<string, SourceTextUnitRow>();
  readonly chunks = new Map<string, PrimaryChunkRow>();
  readonly placements = new Map<string, PlacementRow>();
  readonly claims = new Map<string, ClaimRow>();
  readonly relations = new Map<string, RelationRow>();
  readonly evidence = new Map<string, PrimaryEvidenceRow>();
  readonly rebuiltCards: string[] = [];

  private upsert<T>(map: Map<string, T>, key: string, val: T): "inserted" | "updated" | "unchanged" {
    const prev = map.get(key);
    if (!prev) {
      map.set(key, structuredClone(val));
      return "inserted";
    }
    if (stableJson(prev) === stableJson(val)) return "unchanged";
    map.set(key, structuredClone(val));
    return "updated";
  }

  async getSource(id: string) { return this.sources.get(id); }
  async getArtifact(id: string) { return this.artifacts.get(id); }
  async getUnit(id: string) { return this.units.get(id); }
  async getChunk(id: string) { return this.chunks.get(id); }
  async upsertSource(row: RagSourceRow) { return this.upsert(this.sources, row.source_id, row); }
  async upsertArtifact(row: SourceArtifactRow) { return this.upsert(this.artifacts, row.artifact_id, row); }
  async upsertUnit(row: SourceTextUnitRow) { return this.upsert(this.units, row.unit_id, row); }
  async upsertChunk(row: PrimaryChunkRow) { return this.upsert(this.chunks, row.chunk_id, row); }
  async upsertPlacement(row: PlacementRow) { return this.upsert(this.placements, row.placement_id, row); }
  async upsertClaim(row: ClaimRow) { return this.upsert(this.claims, row.claim_id, row); }
  async upsertRelation(row: RelationRow) { return this.upsert(this.relations, row.relation_id, row); }
  async upsertEvidence(row: PrimaryEvidenceRow) { return this.upsert(this.evidence, row.evidence_id, row); }

  async rebuildEntityCards(entityIds: readonly string[]) {
    this.rebuiltCards.push(...entityIds);
    return [...entityIds];
  }

  async revokeArtifactVersion(
    sourceId: string,
    artifactVersion: string,
    reason: string,
    nowIso: string,
  ) {
    let revoked_artifacts = 0;
    let revoked_units = 0;
    let deactivated_chunks = 0;
    let blocked_evidence = 0;
    const revokedChunkIds = new Set<string>();

    for (const a of this.artifacts.values()) {
      if (a.source_id === sourceId && a.artifact_version === artifactVersion && !a.revoked_at) {
        a.rights_index_ok = false;
        a.rights_model_ok = false;
        a.rights_excerpt_ok = false;
        a.rights_original_public_ok = false;
        a.revoked_at = nowIso;
        a.revoked_reason = reason;
        revoked_artifacts++;
      }
    }
    for (const u of this.units.values()) {
      if (u.source_id === sourceId && u.artifact_version === artifactVersion && !u.revoked_at) {
        u.revoked_at = nowIso;
        revoked_units++;
      }
    }
    for (const c of this.chunks.values()) {
      if (c.source_id === sourceId && c.artifact_version === artifactVersion) {
        revokedChunkIds.add(c.chunk_id);
        if (c.is_active) {
          c.is_active = false;
          deactivated_chunks++;
        }
      }
    }
    for (const ev of this.evidence.values()) {
      if (
        ev.source_id === sourceId &&
        (ev.artifact_version === artifactVersion || (ev.chunk_id && revokedChunkIds.has(ev.chunk_id))) &&
        !ev.revoked_at
      ) {
        ev.publish_ok = false;
        ev.model_ok = false;
        ev.revoked_at = nowIso;
        blocked_evidence++;
      }
    }
    return { revoked_artifacts, revoked_units, deactivated_chunks, blocked_evidence };
  }
}

/** Supabase PostgREST implementation using `SUPABASE_SERVICE_INGEST_KEY` strictly. */
export class SupabasePrimarySourceRepo implements PrimarySourceRepository {
  private readonly baseUrl: string;
  private readonly ingestKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceIngestKey: string;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = options.supabaseUrl.trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    this.ingestKey = options.serviceIngestKey.trim();
    if (!this.ingestKey || this.ingestKey.startsWith("sb_publishable_")) {
      throw new Error("SUPABASE_SERVICE_INGEST_KEY must be a server secret key.");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(prefer?: string): Record<string, string> {
    return buildSupabaseSecretHeaders(
      this.ingestKey,
      prefer ? { Prefer: prefer } : undefined,
    );
  }

  private async selectOne<T>(table: string, col: string, val: string): Promise<T | undefined> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/rest/v1/${table}?${col}=eq.${encodeURIComponent(val)}&limit=1`,
      { headers: this.headers() },
    );
    if (!res.ok) throw new Error(`GET ${table} failed (${res.status})`);
    const rows = (await res.json()) as T[];
    return rows[0];
  }

  private async selectMany<T>(table: string, query: string): Promise<T[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/rest/v1/${table}?${query}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`GET ${table} failed (${res.status})`);
    return (await res.json()) as T[];
  }

  private async upsertTable<T>(
    table: string,
    onConflict: string,
    row: T,
  ): Promise<"inserted" | "updated" | "unchanged"> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: "POST",
        headers: this.headers("resolution=merge-duplicates,return=minimal"),
        body: JSON.stringify(row),
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Upsert ${table} failed (${res.status}): ${body.slice(0, 220)}`);
    }
    return "updated";
  }

  async getSource(sourceId: string) {
    return this.selectOne<RagSourceRow>("rag_sources", "source_id", sourceId);
  }
  async getArtifact(artifactId: string) {
    return this.selectOne<SourceArtifactRow>("source_artifacts", "artifact_id", artifactId);
  }
  async getUnit(unitId: string) {
    return this.selectOne<SourceTextUnitRow>("source_text_units", "unit_id", unitId);
  }
  async getChunk(chunkId: string): Promise<PrimaryChunkRow | undefined> {
    const raw = await this.selectOne<Record<string, unknown>>("rag_chunks", "chunk_id", chunkId);
    if (!raw) return undefined;
    let parsedEmbedding: number[] | null = null;
    if (Array.isArray(raw.embedding)) {
      parsedEmbedding = raw.embedding as number[];
    } else if (typeof raw.embedding === "string" && raw.embedding.startsWith("[")) {
      try {
        parsedEmbedding = JSON.parse(raw.embedding) as number[];
      } catch {
        parsedEmbedding = null;
      }
    }
    return {
      ...(raw as unknown as PrimaryChunkRow),
      embedding: parsedEmbedding,
    };
  }

  async upsertSource(row: RagSourceRow) {
    const existing = await this.getSource(row.source_id);
    if (
      existing &&
      existing.title === row.title &&
      existing.content_sha256 === row.content_sha256 &&
      existing.publish_ok === row.publish_ok &&
      existing.model_ok === row.model_ok &&
      existing.use_in_rag === row.use_in_rag
    ) {
      return "unchanged";
    }
    return this.upsertTable("rag_sources", "source_id", row);
  }

  async upsertArtifact(row: SourceArtifactRow) {
    const existing = await this.getArtifact(row.artifact_id);
    if (
      existing &&
      existing.content_sha256 === row.content_sha256 &&
      existing.storage_object_key === row.storage_object_key &&
      existing.review_status === row.review_status
    ) {
      return "unchanged";
    }
    return this.upsertTable("source_artifacts", "artifact_id", row);
  }

  async upsertUnit(row: SourceTextUnitRow) {
    const existing = await this.getUnit(row.unit_id);
    if (existing && existing.unit_sha256 === row.unit_sha256 && existing.search_text === row.search_text) {
      return "unchanged";
    }
    return this.upsertTable("source_text_units", "unit_id", row);
  }

  async upsertChunk(row: PrimaryChunkRow) {
    const existing = await this.getChunk(row.chunk_id);
    if (
      existing &&
      existing.content_sha256 === row.content_sha256 &&
      existing.chunk_origin_kind === row.chunk_origin_kind &&
      existing.artifact_id === row.artifact_id &&
      existing.unit_id === row.unit_id &&
      existing.is_active === row.is_active &&
      existing.embedding_model === row.embedding_model &&
      stableJson(existing.entity_ids) === stableJson(row.entity_ids) &&
      stableJson(existing.claim_ids) === stableJson(row.claim_ids) &&
      isValidEmbeddingVector(existing.embedding)
    ) {
      return "unchanged";
    }
    const payload = {
      ...row,
      embedding: Array.isArray(row.embedding) ? `[${row.embedding.join(",")}]` : null,
      embedding_model: row.embedding_model || DEFAULT_EMBEDDING_MODEL,
    };
    return this.upsertTable("rag_chunks", "chunk_id", payload);
  }

  async upsertPlacement(row: PlacementRow) {
    const existing = await this.selectOne<PlacementRow>("placements", "placement_id", row.placement_id);
    if (
      existing &&
      existing.entity_id === row.entity_id &&
      existing.place_id === row.place_id &&
      existing.publish_ok === row.publish_ok &&
      stableJson(existing.selectable_node_names) === stableJson(row.selectable_node_names)
    ) {
      return "unchanged";
    }
    return this.upsertTable("placements", "placement_id", row);
  }

  async upsertClaim(row: ClaimRow) {
    const existing = await this.selectOne<ClaimRow>("claims", "claim_id", row.claim_id);
    if (
      existing &&
      existing.statement_ko === row.statement_ko &&
      existing.review_status === row.review_status &&
      existing.publish_ok === row.publish_ok
    ) {
      return "unchanged";
    }
    return this.upsertTable("claims", "claim_id", row);
  }

  async upsertRelation(row: RelationRow) {
    const existing = await this.selectOne<RelationRow>("relations", "relation_id", row.relation_id);
    if (
      existing &&
      existing.subject_id === row.subject_id &&
      existing.predicate === row.predicate &&
      existing.object_id === row.object_id &&
      existing.publish_ok === row.publish_ok
    ) {
      return "unchanged";
    }
    return this.upsertTable("relations", "relation_id", row);
  }

  async upsertEvidence(row: PrimaryEvidenceRow) {
    const existing = await this.selectOne<PrimaryEvidenceRow>(
      "claim_evidence",
      "evidence_id",
      row.evidence_id,
    );
    if (
      existing &&
      existing.chunk_id === row.chunk_id &&
      existing.unit_id === row.unit_id &&
      existing.excerpt_public === row.excerpt_public &&
      existing.publish_ok === row.publish_ok
    ) {
      return "unchanged";
    }
    return this.upsertTable("claim_evidence", "evidence_id", row);
  }

  async rebuildEntityCards(entityIds: readonly string[], batchId: string, nowIso: string) {
    const rebuilt: string[] = [];
    for (const entityId of Array.from(new Set(entityIds)).sort()) {
      const entity = await this.selectOne<{ entity_id: string; label_ko: string }>(
        "entities",
        "entity_id",
        entityId,
      );
      if (!entity) continue;

      const claims = await this.selectMany<ClaimRow>(
        "claims",
        `entity_id=eq.${encodeURIComponent(entityId)}&review_status=eq.approved&publish_ok=eq.true&revoked_at=is.null`,
      );
      const verifiedFacts: unknown[] = [];
      const curatedNotes: unknown[] = [];
      const sourceIds = new Set<string>();

      for (const claim of claims) {
        const evidence = await this.selectMany<PrimaryEvidenceRow>(
          "claim_evidence",
          `claim_id=eq.${encodeURIComponent(claim.claim_id)}&review_status=eq.approved&publish_ok=eq.true&revoked_at=is.null`,
        );
        const valid: Array<{ ev: PrimaryEvidenceRow; src: RagSourceRow }> = [];
        for (const ev of evidence) {
          const src = await this.getSource(ev.source_id);
          if (!src || src.review_status !== "approved" || !src.publish_ok || src.revoked_at) continue;
          if (ev.chunk_id) {
            const ch = await this.getChunk(ev.chunk_id);
            if (!ch || !ch.is_active || ch.source_id !== ev.source_id) continue;
          }
          valid.push({ ev, src });
          sourceIds.add(ev.source_id);
        }
        if (valid.length === 0) continue;

        const claimSourceIds = Array.from(new Set(valid.map((v) => v.ev.source_id))).sort();
        if (claim.evidence_level === "verified_primary") {
          verifiedFacts.push({
            claim_id: claim.claim_id,
            claim_type: claim.claim_type,
            statement_ko: claim.statement_ko,
            origin_type: claim.origin_type,
            evidence_level: "verified_primary",
            source_ids: claimSourceIds,
            citations: valid.map(({ ev, src }) => ({
              evidence_id: ev.evidence_id,
              source_id: ev.source_id,
              archive_name: src.archive_name,
              biblio_field: ev.biblio_field,
              locator_json: ev.locator_json,
              credit_line: src.credit_line,
              public_url: src.public_url,
            })),
          });
        } else if (claim.evidence_level === "curated_or_estimated") {
          curatedNotes.push({
            claim_id: claim.claim_id,
            claim_type: claim.claim_type,
            statement_ko: claim.statement_ko,
            origin_type: claim.origin_type,
            evidence_level: "curated_or_estimated",
            source_ids: claimSourceIds,
          });
        }
      }

      const prevCard = await this.selectOne<{
        card_version: number;
        summary_ko: string;
        verified_facts_json: unknown[];
        curated_notes_json: unknown[];
        source_ids: string[];
      }>("entity_cards", "entity_id", entityId);

      const nextSourceIds = Array.from(sourceIds).sort();
      if (
        prevCard &&
        stableJson(prevCard.verified_facts_json) === stableJson(verifiedFacts) &&
        stableJson(prevCard.curated_notes_json) === stableJson(curatedNotes) &&
        stableJson(prevCard.source_ids) === stableJson(nextSourceIds)
      ) {
        continue;
      }

      await this.upsertTable("entity_cards", "entity_id", {
        entity_id: entityId,
        card_version: prevCard ? prevCard.card_version + 1 : 1,
        summary_ko: prevCard?.summary_ko || entity.label_ko,
        verified_facts_json: verifiedFacts,
        curated_notes_json: curatedNotes,
        source_ids: nextSourceIds,
        built_from_batch_id: batchId,
        generated_at: nowIso,
      });
      rebuilt.push(entityId);
    }
    return rebuilt;
  }

  async revokeArtifactVersion(
    sourceId: string,
    artifactVersion: string,
    reason: string,
  ) {
    const res = await this.fetchImpl(
      `${this.baseUrl}/rest/v1/rpc/revoke_source_artifact_version`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          p_source_id: sourceId,
          p_artifact_version: artifactVersion,
          p_reason: reason,
        }),
      },
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`RPC revoke_source_artifact_version failed (${res.status}): ${body.slice(0, 200)}`);
    }
    return (await res.json()) as {
      revoked_artifacts: number;
      revoked_units: number;
      deactivated_chunks: number;
      blocked_evidence: number;
    };
  }
}
