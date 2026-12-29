import type {
  CitationLocator,
  CitationRecord,
  CuratedNoteRecord,
  EvidenceLevel,
  OriginType,
  RetrievalScope,
} from "../../types/sidaegyeong.ts";
import type { ReadApiDeps } from "./read-service.ts";
import type { ReadRepository } from "./read-store.ts";

export interface DbRelationRow {
  relation_id: string;
  subject_id: string;
  predicate: string;
  object_id: string;
  scene_date_from: string | null;
  scene_date_to: string | null;
  origin_type: OriginType;
  confidence: number | null;
  claim_id: string | null;
  publish_ok: boolean;
  revoked_at: string | null;
}

export interface MatchedRagChunk {
  chunk_id: string;
  source_id: string;
  entity_ids: string[];
  claim_ids: string[];
  chunk_type: "primary_text" | "biblio_caption" | "claim_summary";
  chunk_origin_kind?:
    | "primary_text"
    | "biblio_caption"
    | "claim_summary"
    | "unverified_legacy";
  artifact_id?: string | null;
  artifact_version?: string | null;
  unit_id?: string | null;
  char_start?: number | null;
  char_end?: number | null;
  edition_label?: string | null;
  catalog_id?: string | null;
  page_label?: string | null;
  article_title?: string | null;
  section_column?: string | null;
  paragraph_no?: number | null;
  content: string;
  locator_json: CitationLocator;
  archive_name: string;
  source_title: string;
  year_label: string | null;
  credit_line: string;
  public_url: string | null;
  similarity: number;
}

export interface GroundedClaimBundle {
  claim_id: string;
  claim_type: string;
  statement_ko: string;
  origin_type: OriginType;
  evidence_level: EvidenceLevel;
  place_scope_id: string | null;
  scene_date_scope: string | null;
  model_ok: boolean;
  citations: CitationRecord[];
}

export interface ChatRepository extends ReadRepository {
  listRelationsByEntityId(entityId: string, limit?: number): Promise<DbRelationRow[]>;
  matchRagChunks(params: {
    queryEmbedding: number[];
    entityId: string | null;
    allowedEntityIds?: string[] | null;
    embeddingModel?: string;
    matchThreshold: number;
    matchCount: number;
  }): Promise<MatchedRagChunk[]>;
  searchRagChunksLexical?(params: {
    terms: string[];
    entityId: string | null;
    allowedEntityIds?: string[] | null;
    matchCount: number;
  }): Promise<MatchedRagChunk[]>;
  getActiveSourceIds(sourceIds: readonly string[]): Promise<Set<string>>;
}

export interface StructuredLlmSegment {
  text: string;
  claim_id: string | null;
  source_ids: string[];
  kind: "archive" | "general_context";
}

export interface StructuredLlmOutput {
  segments: StructuredLlmSegment[];
}

export interface GeminiChatClient {
  embedQuery(text: string): Promise<number[]>;
  generateGroundedAnswer(input: {
    question: string;
    entityId: string;
    entityLabelKo: string;
    placementId?: string | null;
    placeId: string | null;
    sceneDate: string;
    retrievalScope?: RetrievalScope;
    curatedNotes?: CuratedNoteRecord[];
    claims: GroundedClaimBundle[];
    relations: DbRelationRow[];
    chunks: MatchedRagChunk[];
    history?: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<StructuredLlmOutput>;
}

export interface ChatServiceDeps {
  repository: ChatRepository | null;
  readDeps: ReadApiDeps;
  geminiClient: GeminiChatClient | null;
}
