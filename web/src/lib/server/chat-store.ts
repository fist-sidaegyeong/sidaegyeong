import { SupabaseReadRepository } from "./read-store.ts";
import type {
  ChatRepository,
  DbRelationRow,
  MatchedRagChunk,
} from "./chat-types.ts";

/**
 * Extends `SupabaseReadRepository` with read-only KG relation traversal,
 * pgvector `match_rag_chunks` RPC, and pre-response revocation re-checks.
 * Uses `SUPABASE_SERVICE_READ_KEY` ONLY.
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
    this.chatBaseUrl = options.supabaseUrl.replace(/\/+$/, "");
    this.chatReadKey = options.serviceReadKey.trim();
    this.chatFetchImpl = options.fetchImpl ?? fetch;
  }

  private chatHeaders(): Record<string, string> {
    return {
      Accept: "application/json",
      "Content-Type": "application/json",
      apikey: this.chatReadKey,
      Authorization: `Bearer ${this.chatReadKey}`,
    };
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
    entityId: string;
    matchThreshold: number;
    matchCount: number;
  }): Promise<MatchedRagChunk[]> {
    const url = `${this.chatBaseUrl}/rest/v1/rpc/match_rag_chunks`;
    const vectorLiteral = `[${params.queryEmbedding.join(",")}]`;
    const res = await this.chatFetchImpl(url, {
      method: "POST",
      headers: this.chatHeaders(),
      body: JSON.stringify({
        p_query_embedding: vectorLiteral,
        p_entity_id: params.entityId,
        p_match_threshold: params.matchThreshold,
        p_match_count: params.matchCount,
      }),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Supabase RPC match_rag_chunks failed (${res.status}).`);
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
