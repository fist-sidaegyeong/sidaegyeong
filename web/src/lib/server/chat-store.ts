import { SupabaseReadRepository } from "./read-store.ts";
import type {
  ChatRepository,
  DbRelationRow,
  MatchedRagChunk,
} from "./chat-types.ts";

const LEGACY_JWT_REGEX = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/**
 * Extends `SupabaseReadRepository` with read-only KG relation traversal,
 * pgvector `match_rag_chunks` RPC, and pre-response revocation re-checks.
 * Uses `SUPABASE_SERVICE_READ_KEY` ONLY (`sb_secret_*` sent only in `apikey` header).
 */
export class SupabaseChatRepository
  extends SupabaseReadRepository
  implements ChatRepository
{
  private readonly chatBaseUrl: string;
  private readonly chatReadKey: string;
  private readonly chatFetchImpl: typeof fetch;

  constructor(options: {
    supabaseUrl: string;
    serviceReadKey: string;
    fetchImpl?: typeof fetch;
  }) {
    super(options);
    const trimmedKey = options.serviceReadKey.trim();
    if (trimmedKey.startsWith("sb_publishable_")) {
      throw new Error(
        "SUPABASE_SERVICE_READ_KEY must be a server secret key (sb_secret_*), not a publishable key.",
      );
    }
    this.chatBaseUrl = options.supabaseUrl
      .trim()
      .replace(/\/rest\/v1\/?$/, "")
      .replace(/\/+$/, "");
    this.chatReadKey = trimmedKey;
    this.chatFetchImpl = options.fetchImpl ?? fetch;
  }

  private chatHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      apikey: this.chatReadKey,
    };
    if (!this.chatReadKey.startsWith("sb_secret_") && LEGACY_JWT_REGEX.test(this.chatReadKey)) {
      headers.Authorization = `Bearer ${this.chatReadKey}`;
    }
    return headers;
  }

  async listRelationsByEntityId(
    entityId: string,
    limit = 15,
  ): Promise<DbRelationRow[]> {
    const encoded = encodeURIComponent(entityId);
    const url =
      `${this.chatBaseUrl}/rest/v1/relations` +
      `?select=relation_id,subject_id,predicate,object_id,scene_date_from,scene_date_to,origin_type,confidence,claim_id,publish_ok,revoked_at` +
      `&or=(subject_id.eq.${encoded},object_id.eq.${encoded})` +
      `&publish_ok=eq.true` +
      `&revoked_at=is.null` +
      `&limit=${Math.max(1, Math.min(limit, 30))}`;
    const res = await this.chatFetchImpl(url, {
      method: "GET",
      headers: this.chatHeaders(),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Supabase read relations failed (${res.status}).`);
    }
    return (await res.json()) as DbRelationRow[];
  }

  async matchRagChunks(params: {
    queryEmbedding: number[];
    entityId: string | null;
    allowedEntityIds?: string[] | null;
    embeddingModel?: string;
    matchThreshold: number;
    matchCount: number;
  }): Promise<MatchedRagChunk[]> {
    const url = `${this.chatBaseUrl}/rest/v1/rpc/match_rag_chunks`;
    const vectorLiteral = `[${params.queryEmbedding.join(",")}]`;
    const body: Record<string, unknown> = {
      p_query_embedding: vectorLiteral,
      p_entity_id: params.entityId,
      p_match_threshold: params.matchThreshold,
      p_match_count: params.matchCount,
      p_embedding_model: params.embeddingModel ?? "gemini-embedding-001",
      p_allowed_entity_ids:
        params.allowedEntityIds === undefined
          ? params.entityId
            ? [params.entityId]
            : null
          : params.allowedEntityIds,
    };
    const res = await this.chatFetchImpl(url, {
      method: "POST",
      headers: this.chatHeaders(),
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Supabase RPC match_rag_chunks failed (${res.status}).`);
    }
    return (await res.json()) as MatchedRagChunk[];
  }

  async searchRagChunksLexical(params: {
    terms: string[];
    entityId: string | null;
    allowedEntityIds?: string[] | null;
    matchCount: number;
  }): Promise<MatchedRagChunk[]> {
    const cleanTerms = Array.from(
      new Set(params.terms.map((t) => t.trim()).filter((t) => t.length >= 2)),
    ).slice(0, 12);
    if (cleanTerms.length === 0) return [];
    const url = `${this.chatBaseUrl}/rest/v1/rpc/search_rag_chunks_lexical`;
    const body: Record<string, unknown> = {
      p_terms: cleanTerms,
      p_entity_id: params.entityId,
      p_allowed_entity_ids:
        params.allowedEntityIds === undefined
          ? params.entityId
            ? [params.entityId]
            : null
          : params.allowedEntityIds,
      p_match_count: params.matchCount,
    };
    const res = await this.chatFetchImpl(url, {
      method: "POST",
      headers: this.chatHeaders(),
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) {
      // Non-fatal fallback if lexical RPC is unavailable in an older DB.
      return [];
    }
    return (await res.json()) as MatchedRagChunk[];
  }

  async getActiveSourceIds(sourceIds: readonly string[]): Promise<Set<string>> {
    const rows = await this.getSourcesByIds(sourceIds);
    const active = new Set<string>();
    for (const row of rows) {
      if (
        row.review_status === "approved" &&
        row.publish_ok &&
        row.revoked_at === null
      ) {
        active.add(row.source_id);
      }
    }
    return active;
  }
}
