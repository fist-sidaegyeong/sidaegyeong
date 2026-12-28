import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isNonEmptyRevokedAt, isSourceRowPublishEligible } from "./governance.ts";
import type {
  ClaimEvidenceRow,
  ClaimRow,
  DatabaseSnapshot,
  EntityCardCuratedNote,
  EntityCardRow,
  EntityCardVerifiedFact,
  EntityRow,
  PlacementRow,
  PublicMediaRow,
  RagChunkRow,
  RagSourceRow,
  RelationRow,
  TableCounts,
} from "./types.ts";

export type UpsertOutcome = "inserted" | "updated" | "unchanged";

export function createEmptySnapshot(): DatabaseSnapshot {
  return {
    entities: {},
    rag_sources: {},
    public_media: {},
    placements: {},
    claims: {},
    relations: {},
    rag_chunks: {},
    claim_evidence: {},
    entity_cards: {},
  };
}

export function createEmptyCounts(): TableCounts {
  return { inserted: 0, updated: 0, unchanged: 0, skipped: 0, rejected: 0 };
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

export interface RevokeExecutionResult {
  source_found: boolean;
  deactivated_chunks: number;
  blocked_media: number;
  blocked_evidence: number;
  affected_entity_ids: string[];
  orphaned_claim_ids: string[];
  affected_relation_ids: string[];
  r2_keys_to_delete: string[];
}

export interface IngestStore {
  getEntity(entityId: string): Promise<EntityRow | undefined>;
  getSource(sourceId: string): Promise<RagSourceRow | undefined>;
  getClaim(claimId: string): Promise<ClaimRow | undefined>;
  getChunk(chunkId: string): Promise<RagChunkRow | undefined>;
  upsertEntity(row: EntityRow): Promise<UpsertOutcome>;
  upsertSource(row: RagSourceRow): Promise<UpsertOutcome>;
  upsertMedia(row: PublicMediaRow): Promise<UpsertOutcome>;
  upsertPlacement(row: PlacementRow): Promise<UpsertOutcome>;
  upsertClaim(row: ClaimRow): Promise<UpsertOutcome>;
  upsertRelation(row: RelationRow): Promise<UpsertOutcome>;
  upsertChunk(row: RagChunkRow): Promise<UpsertOutcome>;
  deactivateStaleChunksForSource(
    sourceId: string,
    activeChunkIds: readonly string[],
  ): Promise<number>;
  upsertEvidence(row: ClaimEvidenceRow): Promise<UpsertOutcome>;
  rebuildEntityCards(
    entityIds: readonly string[],
    batchId: string | null,
    nowIso: string,
  ): Promise<string[]>;
  revokeSource(
    sourceId: string,
    reason: string,
    nowIso: string,
  ): Promise<RevokeExecutionResult>;
  flush(): Promise<void>;
}

/**
 * Local in-memory / JSON-file store implementing the exact 9-table schema,
 * idempotency semantics, and atomic 4-step revocation protocol.
 */
export class LocalJsonStore implements IngestStore {
  readonly snapshot: DatabaseSnapshot;
  private readonly filePath: string | null;

  constructor(filePath: string | null = null, initial?: DatabaseSnapshot) {
    this.filePath = filePath;
    if (initial) {
      this.snapshot = structuredClone(initial);
    } else if (filePath && existsSync(filePath)) {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<DatabaseSnapshot>;
      this.snapshot = {
        ...createEmptySnapshot(),
        ...parsed,
      };
    } else {
      this.snapshot = createEmptySnapshot();
    }
  }

  private upsertRecord<T>(
    table: Record<string, T>,
    key: string,
    next: T,
  ): UpsertOutcome {
    const prev = table[key];
    if (!prev) {
      table[key] = structuredClone(next);
      return "inserted";
    }
    if (stableJson(prev) === stableJson(next)) {
      return "unchanged";
    }
    table[key] = structuredClone(next);
    return "updated";
  }

  async getEntity(entityId: string): Promise<EntityRow | undefined> {
    return this.snapshot.entities[entityId];
  }

  async getSource(sourceId: string): Promise<RagSourceRow | undefined> {
    return this.snapshot.rag_sources[sourceId];
  }

  async getClaim(claimId: string): Promise<ClaimRow | undefined> {
    return this.snapshot.claims[claimId];
  }

  async getChunk(chunkId: string): Promise<RagChunkRow | undefined> {
    return this.snapshot.rag_chunks[chunkId];
  }

  async upsertEntity(row: EntityRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.entities, row.entity_id, row);
  }

  async upsertSource(row: RagSourceRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.rag_sources, row.source_id, row);
  }

  async upsertMedia(row: PublicMediaRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.public_media, row.media_id, row);
  }

  async upsertPlacement(row: PlacementRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.placements, row.placement_id, row);
  }

  async upsertClaim(row: ClaimRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.claims, row.claim_id, row);
  }

  async upsertRelation(row: RelationRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.relations, row.relation_id, row);
  }

  async upsertChunk(row: RagChunkRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.rag_chunks, row.chunk_id, row);
  }

  async deactivateStaleChunksForSource(
    sourceId: string,
    activeChunkIds: readonly string[],
  ): Promise<number> {
    const keep = new Set(activeChunkIds);
    let deactivated = 0;
    for (const chunk of Object.values(this.snapshot.rag_chunks)) {
      if (chunk.source_id === sourceId && chunk.is_active && !keep.has(chunk.chunk_id)) {
        chunk.is_active = false;
        deactivated++;
      }
    }
    return deactivated;
  }

  async upsertEvidence(row: ClaimEvidenceRow): Promise<UpsertOutcome> {
    return this.upsertRecord(this.snapshot.claim_evidence, row.evidence_id, row);
  }

  async rebuildEntityCards(
    entityIds: readonly string[],
    batchId: string | null,
    nowIso: string,
  ): Promise<string[]> {
    const rebuilt: string[] = [];
    const uniqueIds = Array.from(new Set(entityIds)).sort();

    for (const entityId of uniqueIds) {
      const entity = this.snapshot.entities[entityId];
      if (!entity) continue;

      const verifiedFacts: EntityCardVerifiedFact[] = [];
      const curatedNotes: EntityCardCuratedNote[] = [];
      const cardSourceIds = new Set<string>();

      const entityClaims = Object.values(this.snapshot.claims)
        .filter(
          (cl) =>
            cl.entity_id === entityId &&
            cl.review_status === "approved" &&
            cl.publish_ok === true &&
            !isNonEmptyRevokedAt(cl.revoked_at),
        )
        .sort((a, b) => a.claim_id.localeCompare(b.claim_id));

      for (const claim of entityClaims) {
        const activeEvidence = Object.values(this.snapshot.claim_evidence)
          .filter((ev) => {
            if (ev.claim_id !== claim.claim_id) return false;
            if (
              ev.review_status !== "approved" ||
              ev.publish_ok !== true ||
              isNonEmptyRevokedAt(ev.revoked_at)
            ) {
              return false;
            }
            const source = this.snapshot.rag_sources[ev.source_id];
            if (!source || !isSourceRowPublishEligible(source)) return false;
            if (ev.chunk_id) {
              const chunk = this.snapshot.rag_chunks[ev.chunk_id];
              if (!chunk || !chunk.is_active || chunk.source_id !== ev.source_id) {
                return false;
              }
            }
            return true;
          })
          .sort((a, b) => a.evidence_id.localeCompare(b.evidence_id));

        if (activeEvidence.length === 0) continue;

        const claimSourceIds = Array.from(
          new Set(activeEvidence.map((e) => e.source_id)),
        ).sort();
        for (const sid of claimSourceIds) cardSourceIds.add(sid);

        if (claim.evidence_level === "verified_primary") {
          verifiedFacts.push({
            claim_id: claim.claim_id,
            claim_type: claim.claim_type,
            statement_ko: claim.statement_ko,
            origin_type: claim.origin_type,
            evidence_level: "verified_primary",
            source_ids: claimSourceIds,
            citations: activeEvidence.map((ev) => {
              const src = this.snapshot.rag_sources[ev.source_id];
              return {
                evidence_id: ev.evidence_id,
                source_id: ev.source_id,
                archive_name: src.archive_name,
                biblio_field: ev.biblio_field,
                locator_json: ev.locator_json,
                credit_line: src.credit_line,
                public_url: src.public_url,
              };
            }),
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

      const prevCard = this.snapshot.entity_cards[entityId];
      const nextSummary = prevCard?.summary_ko || entity.label_ko;
      const nextSourceIds = Array.from(cardSourceIds).sort();
      const nextBatchId = batchId ?? prevCard?.built_from_batch_id ?? null;

      const contentUnchanged =
        prevCard !== undefined &&
        prevCard.summary_ko === nextSummary &&
        stableJson(prevCard.verified_facts_json) === stableJson(verifiedFacts) &&
        stableJson(prevCard.curated_notes_json) === stableJson(curatedNotes) &&
        stableJson(prevCard.source_ids) === stableJson(nextSourceIds) &&
        prevCard.built_from_batch_id === nextBatchId;

      if (contentUnchanged) {
        continue;
      }

      const nextCard: EntityCardRow = {
        entity_id: entityId,
        card_version: prevCard ? prevCard.card_version + 1 : 1,
        summary_ko: nextSummary,
        verified_facts_json: verifiedFacts,
        curated_notes_json: curatedNotes,
        source_ids: nextSourceIds,
        built_from_batch_id: nextBatchId,
        generated_at: nowIso,
      };
      this.snapshot.entity_cards[entityId] = nextCard;
      rebuilt.push(entityId);
    }

    return rebuilt;
  }

  async revokeSource(
    sourceId: string,
    reason: string,
    nowIso: string,
  ): Promise<RevokeExecutionResult> {
    const source = this.snapshot.rag_sources[sourceId];
    const affectedEntities = new Set<string>();
    const r2Keys = new Set<string>();

    if (!source) {
      return {
        source_found: false,
        deactivated_chunks: 0,
        blocked_media: 0,
        blocked_evidence: 0,
        affected_entity_ids: [],
        orphaned_claim_ids: [],
        affected_relation_ids: [],
        r2_keys_to_delete: [],
      };
    }

    // Step 1: Lock source flags & mark revoked_at
    source.publish_ok = false;
    source.model_ok = false;
    source.use_in_rag = false;
    source.revoked_at = nowIso;
    source.revoked_reason = reason;

    // Step 2: Deactivate chunks derived from this source
    let deactivatedChunks = 0;
    for (const chunk of Object.values(this.snapshot.rag_chunks)) {
      if (chunk.source_id === sourceId && chunk.is_active) {
        chunk.is_active = false;
        deactivatedChunks++;
        for (const eid of chunk.entity_ids) affectedEntities.add(eid);
      }
    }

    // Step 3: Block media derived from this source and collect R2 keys to purge
    let blockedMedia = 0;
    for (const media of Object.values(this.snapshot.public_media)) {
      if (media.source_id === sourceId) {
        if (media.publish_ok || !isNonEmptyRevokedAt(media.revoked_at)) {
          media.publish_ok = false;
          media.revoked_at = nowIso;
          blockedMedia++;
        }
        r2Keys.add(media.r2_key);
        if (media.entity_id) affectedEntities.add(media.entity_id);
      }
    }

    // Step 4: Block claim_evidence referencing this source & detect orphaned claims/relations
    let blockedEvidence = 0;
    const touchedClaimIds = new Set<string>();
    for (const ev of Object.values(this.snapshot.claim_evidence)) {
      if (ev.source_id === sourceId) {
        if (ev.publish_ok || ev.model_ok || !isNonEmptyRevokedAt(ev.revoked_at)) {
          ev.publish_ok = false;
          ev.model_ok = false;
          ev.revoked_at = nowIso;
          blockedEvidence++;
        }
        touchedClaimIds.add(ev.claim_id);
        const claim = this.snapshot.claims[ev.claim_id];
        if (claim) affectedEntities.add(claim.entity_id);
      }
    }

    // Also include any entity cards currently caching this source_id
    for (const card of Object.values(this.snapshot.entity_cards)) {
      if (card.source_ids.includes(sourceId)) {
        affectedEntities.add(card.entity_id);
      }
    }

    const orphanedClaimIds: string[] = [];
    for (const claimId of touchedClaimIds) {
      const hasRemainingEvidence = Object.values(this.snapshot.claim_evidence).some(
        (ev) =>
          ev.claim_id === claimId &&
          ev.review_status === "approved" &&
          ev.publish_ok === true &&
          !isNonEmptyRevokedAt(ev.revoked_at) &&
          this.snapshot.rag_sources[ev.source_id] !== undefined &&
          isSourceRowPublishEligible(this.snapshot.rag_sources[ev.source_id]),
      );
      if (!hasRemainingEvidence) {
        orphanedClaimIds.push(claimId);
      }
    }

    const orphanedSet = new Set(orphanedClaimIds);
    const affectedRelationIds = Object.values(this.snapshot.relations)
      .filter((rel) => rel.claim_id !== null && orphanedSet.has(rel.claim_id))
      .map((rel) => rel.relation_id)
      .sort();

    return {
      source_found: true,
      deactivated_chunks: deactivatedChunks,
      blocked_media: blockedMedia,
      blocked_evidence: blockedEvidence,
      affected_entity_ids: Array.from(affectedEntities).sort(),
      orphaned_claim_ids: orphanedClaimIds.sort(),
      affected_relation_ids: affectedRelationIds,
      r2_keys_to_delete: Array.from(r2Keys).sort(),
    };
  }

  async flush(): Promise<void> {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, `${JSON.stringify(this.snapshot, null, 2)}\n`, "utf8");
  }
}

const LEGACY_JWT_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * Builds Supabase PostgREST auth headers:
 * - New `sb_secret_*` keys: sent ONLY in `apikey` (never duplicated in `Authorization: Bearer`).
 * - Legacy JWT keys (only if explicitly provided): sent in `apikey` + `Authorization: Bearer`.
 */
export function buildSupabaseSecretHeaders(
  secretKey: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const key = secretKey.trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: key,
    ...(extra ?? {}),
  };
  if (!key.startsWith("sb_secret_") && LEGACY_JWT_REGEX.test(key)) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

/**
 * Supabase PostgREST + RPC store for real `--apply` runs.
 * Uses `SUPABASE_SERVICE_INGEST_KEY` strictly (never anon, publishable, or read-only key).
 */
export class SupabaseRestStore implements IngestStore {
  private readonly baseUrl: string;
  private readonly ingestKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceIngestKey: string;
    fetchImpl?: typeof fetch;
  }) {
    const trimmedUrl = (options.supabaseUrl ?? "").trim();
    if (!trimmedUrl || !trimmedUrl.startsWith("https://")) {
      throw new Error("SUPABASE_URL must be an https:// URL.");
    }
    const trimmedKey = (options.serviceIngestKey ?? "").trim();
    if (trimmedKey.length === 0) {
      throw new Error("SUPABASE_SERVICE_INGEST_KEY is required for --apply.");
    }
    if (trimmedKey.startsWith("sb_publishable_")) {
      throw new Error(
        "SUPABASE_SERVICE_INGEST_KEY must be a server secret key (sb_secret_*), not a publishable key.",
      );
    }
    this.baseUrl = trimmedUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
    this.ingestKey = trimmedKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(prefer?: string): Record<string, string> {
    return buildSupabaseSecretHeaders(
      this.ingestKey,
      prefer ? { Prefer: prefer } : undefined,
    );
  }

  private async selectOne<T>(
    table: string,
    column: string,
    value: string,
  ): Promise<T | undefined> {
    const url = `${this.baseUrl}/rest/v1/${table}?${column}=eq.${encodeURIComponent(value)}&limit=1`;
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      throw new Error(`Supabase GET ${table} failed (${res.status}).`);
    }
    const rows = (await res.json()) as T[];
    return rows[0];
  }

  private async selectMany<T>(
    table: string,
    query: string,
  ): Promise<T[]> {
    const url = `${this.baseUrl}/rest/v1/${table}?${query}`;
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      throw new Error(`Supabase GET ${table} failed (${res.status}).`);
    }
    return (await res.json()) as T[];
  }

  private async upsertTable<T>(
    table: string,
    onConflict: string,
    row: T,
  ): Promise<UpsertOutcome> {
    const url = `${this.baseUrl}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: this.headers("resolution=merge-duplicates,return=minimal"),
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Supabase upsert ${table} failed (${res.status}): ${body.slice(0, 200)}`,
      );
    }
    return "updated";
  }

  async getEntity(entityId: string): Promise<EntityRow | undefined> {
    return this.selectOne<EntityRow>("entities", "entity_id", entityId);
  }

  async getSource(sourceId: string): Promise<RagSourceRow | undefined> {
    return this.selectOne<RagSourceRow>("rag_sources", "source_id", sourceId);
  }

  async getClaim(claimId: string): Promise<ClaimRow | undefined> {
    return this.selectOne<ClaimRow>("claims", "claim_id", claimId);
  }

  async getChunk(chunkId: string): Promise<RagChunkRow | undefined> {
    return this.selectOne<RagChunkRow>("rag_chunks", "chunk_id", chunkId);
  }

  async upsertEntity(row: EntityRow): Promise<UpsertOutcome> {
    return this.upsertTable("entities", "entity_id", row);
  }

  async upsertSource(row: RagSourceRow): Promise<UpsertOutcome> {
    return this.upsertTable("rag_sources", "source_id", row);
  }

  async upsertMedia(row: PublicMediaRow): Promise<UpsertOutcome> {
    return this.upsertTable("public_media", "media_id", row);
  }

  async upsertPlacement(row: PlacementRow): Promise<UpsertOutcome> {
    return this.upsertTable("placements", "placement_id", row);
  }

  async upsertClaim(row: ClaimRow): Promise<UpsertOutcome> {
    return this.upsertTable("claims", "claim_id", row);
  }

  async upsertRelation(row: RelationRow): Promise<UpsertOutcome> {
    return this.upsertTable("relations", "relation_id", row);
  }

  async upsertChunk(row: RagChunkRow): Promise<UpsertOutcome> {
    const payload = {
      ...row,
      embedding:
        Array.isArray(row.embedding) ? `[${row.embedding.join(",")}]` : null,
    };
    return this.upsertTable("rag_chunks", "chunk_id", payload);
  }

  async deactivateStaleChunksForSource(
    sourceId: string,
    activeChunkIds: readonly string[],
  ): Promise<number> {
    const existing = await this.selectMany<Pick<RagChunkRow, "chunk_id" | "is_active">>(
      "rag_chunks",
      `select=chunk_id,is_active&source_id=eq.${encodeURIComponent(sourceId)}&is_active=eq.true`,
    );
    const keep = new Set(activeChunkIds);
    const staleIds = existing
      .map((r) => r.chunk_id)
      .filter((id) => !keep.has(id));
    if (staleIds.length === 0) return 0;

    const filterList = staleIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
    const url = `${this.baseUrl}/rest/v1/rag_chunks?source_id=eq.${encodeURIComponent(sourceId)}&chunk_id=in.(${encodeURIComponent(filterList)})`;
    const res = await this.fetchImpl(url, {
      method: "PATCH",
      headers: this.headers("return=minimal"),
      body: JSON.stringify({ is_active: false }),
    });
    if (!res.ok) {
      throw new Error(`Supabase deactivate stale chunks failed (${res.status}).`);
    }
    return staleIds.length;
  }

  async upsertEvidence(row: ClaimEvidenceRow): Promise<UpsertOutcome> {
    return this.upsertTable("claim_evidence", "evidence_id", row);
  }

  async rebuildEntityCards(
    entityIds: readonly string[],
    batchId: string | null,
    nowIso: string,
  ): Promise<string[]> {
    const rebuilt: string[] = [];
    for (const entityId of Array.from(new Set(entityIds)).sort()) {
      const entity = await this.getEntity(entityId);
      if (!entity) continue;

      const claims = await this.selectMany<ClaimRow>(
        "claims",
        `entity_id=eq.${encodeURIComponent(entityId)}&review_status=eq.approved&publish_ok=eq.true&revoked_at=is.null`,
      );
      const verifiedFacts: EntityCardVerifiedFact[] = [];
      const curatedNotes: EntityCardCuratedNote[] = [];
      const sourceIds = new Set<string>();

      for (const claim of claims) {
        const evidence = await this.selectMany<ClaimEvidenceRow>(
          "claim_evidence",
          `claim_id=eq.${encodeURIComponent(claim.claim_id)}&review_status=eq.approved&publish_ok=eq.true&revoked_at=is.null`,
        );
        const validEvidence: Array<{ ev: ClaimEvidenceRow; src: RagSourceRow }> = [];
        for (const ev of evidence) {
          const src = await this.getSource(ev.source_id);
          if (!src || !isSourceRowPublishEligible(src)) continue;
          if (ev.chunk_id) {
            const chunk = await this.getChunk(ev.chunk_id);
            if (!chunk || !chunk.is_active || chunk.source_id !== ev.source_id) {
              continue;
            }
          }
          validEvidence.push({ ev, src });
          sourceIds.add(ev.source_id);
        }
        if (validEvidence.length === 0) continue;

        const claimSourceIds = Array.from(
          new Set(validEvidence.map((v) => v.ev.source_id)),
        ).sort();
        if (claim.evidence_level === "verified_primary") {
          verifiedFacts.push({
            claim_id: claim.claim_id,
            claim_type: claim.claim_type,
            statement_ko: claim.statement_ko,
            origin_type: claim.origin_type,
            evidence_level: "verified_primary",
            source_ids: claimSourceIds,
            citations: validEvidence.map(({ ev, src }) => ({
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

      const prevCard = await this.selectOne<EntityCardRow>(
        "entity_cards",
        "entity_id",
        entityId,
      );
      const nextCard: EntityCardRow = {
        entity_id: entityId,
        card_version: prevCard ? prevCard.card_version + 1 : 1,
        summary_ko: prevCard?.summary_ko || entity.label_ko,
        verified_facts_json: verifiedFacts,
        curated_notes_json: curatedNotes,
        source_ids: Array.from(sourceIds).sort(),
        built_from_batch_id: batchId ?? prevCard?.built_from_batch_id ?? null,
        generated_at: nowIso,
      };
      await this.upsertTable("entity_cards", "entity_id", nextCard);
      rebuilt.push(entityId);
    }
    return rebuilt;
  }

  async revokeSource(
    sourceId: string,
    reason: string,
    _nowIso: string,
  ): Promise<RevokeExecutionResult> {
    const existing = await this.getSource(sourceId);
    const affectedMedia = await this.selectMany<PublicMediaRow>(
      "public_media",
      `source_id=eq.${encodeURIComponent(sourceId)}`,
    );
    const affectedEvidence = await this.selectMany<ClaimEvidenceRow>(
      "claim_evidence",
      `source_id=eq.${encodeURIComponent(sourceId)}`,
    );
    const affectedCards = await this.selectMany<EntityCardRow>(
      "entity_cards",
      `source_ids=cs.{${encodeURIComponent(sourceId)}}`,
    );

    const res = await this.fetchImpl(`${this.baseUrl}/rest/v1/rpc/revoke_source_immediately`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ p_source_id: sourceId, p_reason: reason }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Supabase RPC revoke_source_immediately failed (${res.status}): ${body.slice(0, 200)}`,
      );
    }

    const rpcResult = (await res.json()) as {
      deactivated_chunks?: number;
      blocked_media?: number;
      blocked_evidence?: number;
    };

    const affectedEntities = new Set<string>();
    for (const m of affectedMedia) {
      if (m.entity_id) affectedEntities.add(m.entity_id);
    }
    for (const c of affectedCards) {
      affectedEntities.add(c.entity_id);
    }
    const orphanedClaimIds: string[] = [];
    for (const ev of affectedEvidence) {
      const claim = await this.getClaim(ev.claim_id);
      if (claim) affectedEntities.add(claim.entity_id);
      const remaining = await this.selectMany<ClaimEvidenceRow>(
        "claim_evidence",
        `claim_id=eq.${encodeURIComponent(ev.claim_id)}&review_status=eq.approved&publish_ok=eq.true&revoked_at=is.null&limit=1`,
      );
      if (remaining.length === 0) orphanedClaimIds.push(ev.claim_id);
    }

    return {
      source_found: Boolean(existing),
      deactivated_chunks: rpcResult.deactivated_chunks ?? 0,
      blocked_media: rpcResult.blocked_media ?? 0,
      blocked_evidence: rpcResult.blocked_evidence ?? 0,
      affected_entity_ids: Array.from(affectedEntities).sort(),
      orphaned_claim_ids: Array.from(new Set(orphanedClaimIds)).sort(),
      affected_relation_ids: [],
      r2_keys_to_delete: Array.from(
        new Set(affectedMedia.map((m) => m.r2_key)),
      ).sort(),
    };
  }

  async flush(): Promise<void> {
    // Immediate writes via PostgREST/RPC; nothing buffered.
  }
}
