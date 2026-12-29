import {
  DEFAULT_SCENE_DATE,
  type ApiErrorResponse,
  type ChatAnswerSegment,
  type ChatRequest,
  type ChatResponse,
  type CitationRecord,
  type EntityCardResponse,
  type EvidenceBasis,
  type RetrievalScope,
} from "../../types/sidaegyeong.ts";
import {
  isValidCanonicalId,
  isValidPlacementId,
  isValidSceneDate,
  toUiBadge,
} from "../id-validation.ts";
import {
  hasDirectPlaceSaleClaim,
  hasDirectPriceClaim,
  hasDirectPublicationMonthDayClaim,
  isAuthorQuestion,
  isExactDayOrMonthQuestion,
  isPlaceSaleVerificationQuestion,
  isPriceComparisonQuestion,
  isPriceVerificationQuestion,
  isSimpleBiblioQuestion,
  verifyAndFilterLlmSegments,
} from "./citation-guard.ts";
import { isSafePublicHttpsUrl } from "./r2-signer.ts";
import {
  handleGetEntityCard,
  isSourceActiveForPublicRead,
  NO_STORE_HEADERS,
  type ApiResult,
} from "./read-service.ts";
import type {
  ChatServiceDeps,
  DbRelationRow,
  GroundedClaimBundle,
  MatchedRagChunk,
} from "./chat-types.ts";
import type {
  DbClaimEvidenceRow,
  DbClaimRow,
  DbRagChunkRow,
  DbRagSourceRow,
} from "./read-types.ts";

const MAX_QUESTION_LENGTH = 1000;
const MAX_HISTORY_TURNS = 8;

function isEntityIdNotSource(id: string): boolean {
  return isValidCanonicalId(id) && !id.startsWith("src_");
}

function isNotRevoked(revokedAt: string | null | undefined): boolean {
  return revokedAt === null || revokedAt === undefined || revokedAt === "";
}

function errorResponse(
  status: number,
  error: ApiErrorResponse["error"],
  detail: string,
  fallbackAvailable?: boolean,
): ApiResult<ApiErrorResponse> {
  return {
    status,
    body: {
      error,
      detail,
      ...(fallbackAvailable !== undefined
        ? { fallback_available: fallbackAvailable }
        : {}),
    },
    headers: { ...NO_STORE_HEADERS },
  };
}

function parseChatRequest(
  rawBody: unknown,
  defaultSceneDate: string,
): { ok: true; value: ChatRequest } | { ok: false; response: ApiResult<ApiErrorResponse> } {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return {
      ok: false,
      response: errorResponse(400, "INVALID_REQUEST", "Request body must be a JSON object."),
    };
  }

  const body = rawBody as Record<string, unknown>;
  const entityId = typeof body.entity_id === "string" ? body.entity_id.trim() : "";
  const placementId =
    body.placement_id === null || body.placement_id === undefined || body.placement_id === ""
      ? null
      : typeof body.placement_id === "string"
        ? body.placement_id.trim()
        : "__invalid__";
  const placeId =
    body.place_id === null || body.place_id === undefined || body.place_id === ""
      ? null
      : typeof body.place_id === "string"
        ? body.place_id.trim()
        : "__invalid__";
  const sceneDate =
    typeof body.scene_date === "string" && body.scene_date.trim()
      ? body.scene_date.trim()
      : defaultSceneDate;
  const question = typeof body.question === "string" ? body.question.trim() : "";

  if (!isEntityIdNotSource(entityId)) {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_ENTITY_OR_PLACEMENT",
        `Invalid entity_id '${entityId}'.`,
      ),
    };
  }
  if (!isValidSceneDate(sceneDate)) {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_ENTITY_OR_PLACEMENT",
        `Invalid scene_date '${sceneDate}'. Expected YYYY-MM-DD.`,
      ),
    };
  }
  if (placementId !== null) {
    if (!isValidPlacementId(placementId)) {
      return {
        ok: false,
        response: errorResponse(
          400,
          "INVALID_ENTITY_OR_PLACEMENT",
          `Invalid placement_id '${placementId}'.`,
        ),
      };
    }
    if (placementId.split("__i_")[0] !== entityId) {
      return {
        ok: false,
        response: errorResponse(
          400,
          "INVALID_ENTITY_OR_PLACEMENT",
          "placement_id does not belong to entity_id.",
        ),
      };
    }
  }
  if (placeId !== null && !isEntityIdNotSource(placeId)) {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_ENTITY_OR_PLACEMENT",
        `Invalid place_id '${placeId}'.`,
      ),
    };
  }
  if (!question) {
    return {
      ok: false,
      response: errorResponse(400, "INVALID_REQUEST", "question is required."),
    };
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_REQUEST",
        `question must be ${MAX_QUESTION_LENGTH} characters or fewer.`,
      ),
    };
  }

  const retrievalScopeRaw =
    body.retrieval_scope === undefined || body.retrieval_scope === null || body.retrieval_scope === ""
      ? "direct"
      : typeof body.retrieval_scope === "string"
        ? body.retrieval_scope.trim()
        : "__invalid__";

  if (retrievalScopeRaw !== "direct" && retrievalScopeRaw !== "era_expanded") {
    return {
      ok: false,
      response: errorResponse(
        400,
        "INVALID_REQUEST",
        `Invalid retrieval_scope '${retrievalScopeRaw}'. Expected 'direct' or 'era_expanded'.`,
      ),
    };
  }
  const retrievalScope: RetrievalScope = retrievalScopeRaw;

  let history: ChatRequest["history"] = undefined;
  if (Array.isArray(body.history)) {
    history = body.history
      .filter(
        (turn): turn is { role: "user" | "assistant"; content: string } =>
          Boolean(
            turn &&
              typeof turn === "object" &&
              ((turn as { role?: unknown }).role === "user" ||
                (turn as { role?: unknown }).role === "assistant") &&
              typeof (turn as { content?: unknown }).content === "string" &&
              (turn as { content: string }).content.trim().length > 0,
          ),
      )
      .slice(-MAX_HISTORY_TURNS)
      .map((t) => ({ role: t.role, content: t.content.trim().slice(0, MAX_QUESTION_LENGTH) }));
  }

  return {
    ok: true,
    value: {
      entity_id: entityId,
      placement_id: placementId,
      place_id: placeId,
      scene_date: sceneDate,
      question,
      retrieval_scope: retrievalScope,
      history,
    },
  };
}

function buildGroundedClaims(params: {
  claims: DbClaimRow[];
  evidenceRows: DbClaimEvidenceRow[];
  sourceMap: Map<string, DbRagSourceRow>;
  chunkMap: Map<string, DbRagChunkRow>;
  sceneDate: string;
  effectivePlaceId: string | null;
}): GroundedClaimBundle[] {
  const { claims, evidenceRows, sourceMap, chunkMap, sceneDate, effectivePlaceId } =
    params;

  const evidenceByClaim = new Map<string, DbClaimEvidenceRow[]>();
  for (const ev of evidenceRows) {
    if (
      ev.review_status !== "approved" ||
      ev.publish_ok !== true ||
      !isNotRevoked(ev.revoked_at) ||
      ev.support_role === "contradicts"
    ) {
      continue;
    }
    const src = sourceMap.get(ev.source_id);
    if (!isSourceActiveForPublicRead(src)) continue;
    if (ev.chunk_id) {
      const ch = chunkMap.get(ev.chunk_id);
      if (!ch || !ch.is_active || ch.source_id !== ev.source_id) continue;
    }
    const list = evidenceByClaim.get(ev.claim_id) ?? [];
    list.push(ev);
    evidenceByClaim.set(ev.claim_id, list);
  }

  const bundles: GroundedClaimBundle[] = [];
  for (const claim of claims) {
    if (
      claim.review_status !== "approved" ||
      claim.publish_ok !== true ||
      !isNotRevoked(claim.revoked_at)
    ) {
      continue;
    }
    if (claim.scene_date_scope && claim.scene_date_scope !== sceneDate) continue;
    if (claim.place_scope_id && claim.place_scope_id !== effectivePlaceId) continue;

    const validEvidence = evidenceByClaim.get(claim.claim_id) ?? [];
    if (validEvidence.length === 0) continue;

    const citations: CitationRecord[] = [];
    const seen = new Set<string>();
    let allSourcesModelOk = claim.model_ok === true;

    for (const ev of validEvidence) {
      const src = sourceMap.get(ev.source_id)!;
      if (
        !(
          ev.model_ok === true &&
          src.model_ok === true &&
          src.use_in_rag === true
        )
      ) {
        allSourcesModelOk = false;
      }
      if (!seen.has(src.source_id)) {
        seen.add(src.source_id);
        const linkedChunk = ev.chunk_id ? chunkMap.get(ev.chunk_id) : undefined;
        const isVerifiedPrimaryChunk =
          linkedChunk?.chunk_origin_kind === "primary_text" &&
          Boolean(linkedChunk.artifact_id) &&
          Boolean(linkedChunk.unit_id);
        const evidenceBasis: EvidenceBasis =
          ev.support_role === "biblio_field"
            ? "biblio_field"
            : isVerifiedPrimaryChunk
              ? "primary_text"
              : ev.chunk_id
                ? "chunk_excerpt"
                : "direct_primary";
        citations.push({
          source_id: src.source_id,
          archive_name: src.archive_name,
          title: src.title,
          ...(src.year_label ? { year_label: src.year_label } : {}),
          ...(ev.excerpt_public ? { excerpt_public: ev.excerpt_public } : {}),
          locator: {
            ...ev.locator_json,
            ...(ev.artifact_version ?? linkedChunk?.artifact_version
              ? { artifact_version: (ev.artifact_version ?? linkedChunk?.artifact_version) ?? undefined }
              : {}),
            ...(ev.unit_id ?? linkedChunk?.unit_id
              ? { unit_id: (ev.unit_id ?? linkedChunk?.unit_id) ?? undefined }
              : {}),
            ...(linkedChunk?.char_start != null ? { char_start: linkedChunk.char_start } : {}),
            ...(linkedChunk?.char_end != null ? { char_end: linkedChunk.char_end } : {}),
            ...(!ev.locator_json?.url && isSafePublicHttpsUrl(src.public_url)
              ? { url: src.public_url }
              : {}),
          },
          credit_line: src.credit_line,
          claim_id: claim.claim_id,
          evidence_id: ev.evidence_id,
          ...(ev.chunk_id ? { chunk_id: ev.chunk_id } : {}),
          ...(ev.artifact_version ?? linkedChunk?.artifact_version
            ? { artifact_version: (ev.artifact_version ?? linkedChunk?.artifact_version) ?? undefined }
            : {}),
          ...(ev.unit_id ?? linkedChunk?.unit_id
            ? { unit_id: (ev.unit_id ?? linkedChunk?.unit_id) ?? undefined }
            : {}),
          ...(linkedChunk?.chunk_origin_kind
            ? { chunk_origin_kind: linkedChunk.chunk_origin_kind }
            : {}),
          support_role:
            ev.support_role === "contradicts" ? "contextual" : ev.support_role,
          evidence_basis: evidenceBasis,
        });
      }
    }

    const hasPrimarySupport = validEvidence.some(
      (ev) =>
        ev.support_role === "direct_primary" ||
        ev.support_role === "biblio_field",
    );
    const effectiveLevel =
      claim.evidence_level === "verified_primary" &&
      claim.origin_type === "raw_fact" &&
      hasPrimarySupport
        ? "verified_primary"
        : "curated_or_estimated";

    bundles.push({
      claim_id: claim.claim_id,
      claim_type: claim.claim_type,
      statement_ko: claim.statement_ko,
      origin_type: claim.origin_type,
      evidence_level: effectiveLevel,
      place_scope_id: claim.place_scope_id,
      scene_date_scope: claim.scene_date_scope,
      model_ok: allSourcesModelOk,
      citations,
    });
  }

  return bundles;
}

function claimsToArchiveSegments(
  claims: readonly GroundedClaimBundle[],
): ChatAnswerSegment[] {
  return claims.map((c) => ({
    text: c.statement_ko,
    claim_id: c.claim_id,
    evidence_level: c.evidence_level,
    ui_badge: toUiBadge(c.evidence_level),
    citations: c.citations,
  }));
}

function inferResponseEvidenceBasis(
  archiveAnswer: readonly ChatAnswerSegment[],
  approvedChunksUsed: number,
): EvidenceBasis | "mixed" | "none" {
  const cits = archiveAnswer.flatMap((seg) => seg.citations);
  if (cits.length === 0) return "none";
  const hasPrimaryText = cits.some((c) => c.evidence_basis === "primary_text");
  const hasChunk =
    approvedChunksUsed > 0 &&
    cits.some((c) => c.evidence_basis === "chunk_excerpt");
  const hasBiblio = cits.some((c) => c.evidence_basis === "biblio_field");
  const hasDirect = cits.some((c) => c.evidence_basis === "direct_primary");
  if (hasPrimaryText && (hasBiblio || hasChunk)) return "mixed";
  if (hasPrimaryText) return "primary_text";
  if (hasChunk && (hasBiblio || hasDirect)) return "mixed";
  if (hasChunk) return "chunk_excerpt";
  if (hasBiblio) return "biblio_field";
  return "direct_primary";
}

/**
 * Extracts high-signal lexical search tokens (proper nouns, Hanja, numbers,
 * catalog IDs, old orthography) so exact primary-text details never miss vector cutoff.
 */
export function extractLexicalQueryTerms(question: string): string[] {
  const stopWords = new Set([
    "무엇", "무슨", "어디", "언제", "누가", "어떻게", "얼마", "알려", "알려줘",
    "알려주세요", "설명", "설명해", "있나요", "인가요", "인가", "나요", "입니까",
    "있었나요", "기록", "사료", "내용", "대해", "대한", "관련", "당시", "여기",
  ]);
  const tokens = question
    .replace(/[?!.,'""`『』「」〈〉()\[\]{}:;·—–\-]/g, " ")
    .split(/\s+/)
    .map((tok) =>
      tok
        .trim()
        .replace(/(?:은|는|이|가|을|를|의|에서|에게|으로|로|과|와|도|만|까지|부터|인가요|인가|나요|입니까|습니까|였나요|했나요|인가요)$/u, ""),
    )
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok));
  return Array.from(new Set(tokens)).slice(0, 10);
}

function formatPlacementLocationForChat(placementId: string | null | undefined): string {
  if (placementId === "item_book_nim__i_01") return "책방 중앙 평대";
  if (placementId === "item_book_nim__i_02") return "책방 서가 진열본";
  return "현재 전시 위치";
}

function buildPlaceSaleDistinctionNote(placementId: string | null | undefined): string {
  const loc = formatPlacementLocationForChat(placementId);
  return `현재 ${loc} 배치는 1926년 경성 책방 분위기를 보여주기 위한 전시 연출입니다. 1926년 당시 이 책방에서 실제로 진열하거나 판매했다는 직접 사료 기록은 현재 공개된 자료에서 확인할 수 없습니다.`;
}

function isEntityDateValidForChat(
  entity: { era_valid_from: string | null; era_valid_to: string | null },
  sceneDate: string,
): boolean {
  if (entity.era_valid_from && sceneDate < entity.era_valid_from) return false;
  if (entity.era_valid_to && sceneDate > entity.era_valid_to) return false;
  return true;
}

/**
 * POST /api/chat — Stateless Hybrid RAG (SQL Claims + KG Relations + pgvector Chunks + Gemini Structured Output).
 * Strictly enforces:
 * - Fail-closed entity/placement/date validation
 * - Separate permission checks for public_card, rag_retrieval (use_in_rag), and llm_send (model_ok)
 * - Question B place/sale & compound author+sale verification guard
 * - Exact publication day guard (never cites author biblio entry as proof of day)
 * - `model_ok=false` sources never sent to Gemini (answered via `card_direct_no_llm`)
 * - Post-generation citation whitelist & full in-flight revocation re-check (entities, claims, sources, chunks)
 * - Graceful degradation to saved card when Gemini is unavailable
 */
export async function handlePostChat(
  deps: ChatServiceDeps,
  rawBody: unknown,
): Promise<ApiResult<ChatResponse | ApiErrorResponse>> {
  const defaultSceneDate = deps.readDeps.defaultSceneDate ?? DEFAULT_SCENE_DATE;
  const parsed = parseChatRequest(rawBody, defaultSceneDate);
  if (!parsed.ok) return parsed.response;

  const req = parsed.value;
  if (!deps.repository) {
    return errorResponse(
      503,
      "INTERNAL_ERROR",
      "Read-only database is not configured.",
    );
  }

  try {
    // Step 1-2: Reuse entity card validation & load fallback card (0 LLM calls).
    const cardResult = await handleGetEntityCard(deps.readDeps, req.entity_id, {
      placement_id: req.placement_id,
      place_id: req.place_id,
      scene_date: req.scene_date,
    });
    if (cardResult.status !== 200) {
      return cardResult as ApiResult<ApiErrorResponse>;
    }
    const fallbackCard = cardResult.body as EntityCardResponse;
    const effectivePlaceId = fallbackCard.place_id;
    const retrievalScope: RetrievalScope = req.retrieval_scope ?? "direct";

    // Step 3: Load live claims (selected item + parent place + verified public related entities),
    // evidence, sources, chunks, and bidirectional KG relations with strict BOTH-endpoint verification.
    const [entityClaims, placeClaims, rawRelations] = await Promise.all([
      deps.repository.getClaimsByEntityId(req.entity_id),
      effectivePlaceId && effectivePlaceId !== req.entity_id
        ? deps.repository.getClaimsByEntityId(effectivePlaceId)
        : Promise.resolve([]),
      deps.repository.listRelationsByEntityId(req.entity_id, 20),
    ]);

    const dateValidRelations = rawRelations.filter(
      (r) =>
        r.publish_ok === true &&
        isNotRevoked(r.revoked_at) &&
        (!r.scene_date_from || req.scene_date >= r.scene_date_from) &&
        (!r.scene_date_to || req.scene_date <= r.scene_date_to),
    );
    const rawRelatedIds = Array.from(
      new Set(
        dateValidRelations.map((r) =>
          r.subject_id === req.entity_id ? r.object_id : r.subject_id,
        ),
      ),
    );

    const relatedEntities =
      rawRelatedIds.length > 0
        ? await deps.repository.getEntitiesByIds(rawRelatedIds)
        : [];
    const permittedRelatedIds = new Set(
      relatedEntities
        .filter(
          (e) =>
            e.publish_ok === true &&
            e.mapping_status !== "rejected" &&
            isEntityDateValidForChat(e, req.scene_date),
        )
        .map((e) => e.entity_id),
    );

    // Deduplicate relations and keep ONLY those whose opposite endpoint is permitted & active.
    const dedupRelMap = new Map<string, DbRelationRow>();
    for (const r of dateValidRelations) {
      const otherId = r.subject_id === req.entity_id ? r.object_id : r.subject_id;
      if (!permittedRelatedIds.has(otherId)) continue;
      const key = `${r.subject_id}::${r.predicate}::${r.object_id}`;
      if (!dedupRelMap.has(key) || (r.claim_id && !dedupRelMap.get(key)!.claim_id)) {
        dedupRelMap.set(key, r);
      }
    }
    const candidateActiveRelations = Array.from(dedupRelMap.values());

    // Fetch claims from directly linked public actors/events/places too so KG context is truly retrievable.
    const linkedClaimEntityIds = Array.from(permittedRelatedIds).filter(
      (id) => id !== req.entity_id && id !== effectivePlaceId,
    );
    const linkedClaimsLists =
      linkedClaimEntityIds.length > 0
        ? await Promise.all(
            linkedClaimEntityIds.map((id) =>
              deps.repository!.getClaimsByEntityId(id),
            ),
          )
        : [];

    const claims = [...entityClaims];
    const seenClaimIds = new Set(entityClaims.map((c) => c.claim_id));
    for (const list of [placeClaims, ...linkedClaimsLists]) {
      for (const c of list) {
        if (!seenClaimIds.has(c.claim_id)) {
          seenClaimIds.add(c.claim_id);
          claims.push(c);
        }
      }
    }

    const evidenceRows = await deps.repository.getEvidenceByClaimIds(
      claims.map((c) => c.claim_id),
    );
    const sourceIds = Array.from(new Set(evidenceRows.map((ev) => ev.source_id)));
    const chunkIds = evidenceRows
      .map((ev) => ev.chunk_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    const [sources, chunksById] = await Promise.all([
      deps.repository.getSourcesByIds(sourceIds),
      deps.repository.getChunksByIds(chunkIds),
    ]);

    const sourceMap = new Map(sources.map((s) => [s.source_id, s]));
    const chunkMap = new Map(chunksById.map((c) => [c.chunk_id, c]));

    const publicClaims = buildGroundedClaims({
      claims,
      evidenceRows,
      sourceMap,
      chunkMap,
      sceneDate: req.scene_date,
      effectivePlaceId,
    });
    const publicClaimIdSet = new Set(publicClaims.map((c) => c.claim_id));

    // Also drop any relation whose referenced claim_id is not an active verified public claim.
    const activeRelations: DbRelationRow[] = candidateActiveRelations.filter(
      (r) => !r.claim_id || publicClaimIdSet.has(r.claim_id),
    );

    const asksAuthor = isAuthorQuestion(req.question);
    const asksPlaceSale = isPlaceSaleVerificationQuestion(req.question);
    const hasSaleClaim = hasDirectPlaceSaleClaim(publicClaims, effectivePlaceId);

    // Step 4a: Pure Question B guard — place/sale verification without direct sale record
    // (When user ALSO asks who wrote the book, we let the compound path below answer the author with citation AND mark sale insufficient!)
    if (asksPlaceSale && !hasSaleClaim && !asksAuthor) {
      const irrelevantSources = Array.from(
        new Set(
          publicClaims.flatMap((c) => c.citations.map((cit) => cit.source_id)),
        ),
      );
      return {
        status: 200,
        body: {
          mode: "insufficient_evidence",
          status_reason: "insufficient_direct_evidence",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          approved_chunks_used: 0,
          evidence_basis: "none",
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: buildPlaceSaleDistinctionNote(req.placement_id),
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          excluded_irrelevant_sources: irrelevantSources,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 4b: Exact publication day/month guard (e.g. "정확히 며칠에 나왔나요?")
    // Never cite an author biblio entry (`작가: 한용운`) as proof of exact publication day!
    if (
      isExactDayOrMonthQuestion(req.question) &&
      !asksAuthor &&
      !hasDirectPublicationMonthDayClaim(publicClaims)
    ) {
      const rawYearLabel =
        publicClaims
          .flatMap((c) => c.citations)
          .find((cit) => Boolean(cit.year_label?.trim()))
          ?.year_label?.trim() ?? null;
      const verifiedYear =
        rawYearLabel?.match(/\b(1[89]\d{2}|20\d{2})\b/)?.[1] ?? null;
      const verifiedMonthMatch = publicClaims
        .map((c) =>
          c.statement_ko.match(/((?:1[89]\d{2}|20\d{2})년\s*(?:1[0-2]|[1-9])월)/),
        )
        .find((m) => Boolean(m))?.[1] ?? null;
      const irrelevantSources = Array.from(
        new Set(
          publicClaims.flatMap((c) => c.citations.map((cit) => cit.source_id)),
        ),
      );
      const dayText = verifiedMonthMatch
        ? `현재 공개된 자료에서는 ${verifiedMonthMatch}까지 확인되지만, 정확한 발행 일자(며칠)를 입증하는 1차 발행 기록은 확인할 수 없습니다.`
        : verifiedYear
          ? `현재 공개된 자료에서는 정확한 발행 월·일을 확인할 수 없습니다. 연결된 소장품 서지 정보상 확인된 연도 범위는 ${verifiedYear}년이지만, 구체적인 발행 날짜(월·일)를 입증하는 1차 발행 기록은 아직 연결되지 않았습니다.`
          : "현재 공개된 자료에서는 정확한 발행 월·일을 확인할 수 없습니다. 구체적인 발행 날짜를 입증하는 1차 발행 기록이 아직 연결되지 않았습니다.";
      return {
        status: 200,
        body: {
          mode: "insufficient_evidence",
          status_reason: "insufficient_direct_evidence",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          approved_chunks_used: 0,
          evidence_basis: "none",
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: dayText,
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          excluded_irrelevant_sources: irrelevantSources,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 4b: Price comparison guard (e.g., "책값이면 당시 설렁탕 몇 그릇?") — require direct price records before comparing.
    if (
      isPriceComparisonQuestion(req.question) &&
      !hasDirectPriceClaim(publicClaims)
    ) {
      const irrelevantSources = Array.from(
        new Set(
          publicClaims.flatMap((c) => c.citations.map((cit) => cit.source_id)),
        ),
      );
      return {
        status: 200,
        body: {
          mode: "insufficient_evidence",
          status_reason: "insufficient_direct_evidence",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: "시기·지역·단위가 맞는 이 사물의 정가와 비교 대상 물가 사료가 모두 확인되지 않아 몇 그릇(또는 환산 물가)에 해당하는지 단정할 수 없습니다.",
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          excluded_irrelevant_sources: irrelevantSources,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 4c: Price verification guard — no direct price claim -> insufficient_evidence, exclude irrelevant author source.
    if (
      isPriceVerificationQuestion(req.question) &&
      !hasDirectPriceClaim(publicClaims, req.question)
    ) {
      const irrelevantSources = Array.from(
        new Set(
          publicClaims.flatMap((c) => c.citations.map((cit) => cit.source_id)),
        ),
      );
      return {
        status: 200,
        body: {
          mode: "insufficient_evidence",
          status_reason: "insufficient_direct_evidence",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: "확인된 사료에서 이 대상의 정가나 판매 가격에 대한 직접 기록은 확인하지 못했습니다.",
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          excluded_irrelevant_sources: irrelevantSources,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 5: Enforce `model_ok` gate — never send `model_ok=false` sources to Gemini.
    const modelEligibleClaims = publicClaims.filter((c) => c.model_ok);

    if (publicClaims.length > 0 && modelEligibleClaims.length === 0) {
      return {
        status: 200,
        body: {
          mode: "card_direct_no_llm",
          status_reason: "model_restricted",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: isSimpleBiblioQuestion(req.question)
            ? []
            : [
                {
                  text: "이 대상의 사료는 카드 열람 전용(model_ok=false)으로 설정되어 있어 AI 생성 없이 검증된 사료 사실만 안내해 드립니다.",
                  claim_id: null,
                  evidence_level: "general_context",
                  ui_badge: "gemini_tmi",
                  citations: [],
                },
              ],
          rejected_citations_count: 0,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 6: Graceful degradation when Gemini client is not configured.
    if (!deps.geminiClient) {
      return {
        status: 200,
        body: {
          mode: "degraded_llm_unavailable",
          status_reason: "model_error",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: [
            {
              text: "현재 AI 응답 모델이 연결되어 있지 않아 저장된 사료 카드의 검증된 사실만 표시합니다.",
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 7: Embed query + pgvector retrieval.
    // Path B (default "direct"): consider selected item + parent place + active KG-related entities.
    // Path A ("era_expanded"): explicit separated search across approved same-era/region chunks.
    const relatedEntityIds = activeRelations.map((r) =>
      r.subject_id === req.entity_id ? r.object_id : r.subject_id,
    );
    const directCandidateEntityIds = Array.from(
      new Set([
        req.entity_id,
        ...(effectivePlaceId ? [effectivePlaceId] : []),
        ...relatedEntityIds,
      ]),
    );

    let matchedChunks: MatchedRagChunk[] = [];
    try {
      const lexicalTerms = extractLexicalQueryTerms(req.question);
      const [queryEmbedding, lexicalRaw] = await Promise.all([
        deps.geminiClient.embedQuery(req.question),
        deps.repository.searchRagChunksLexical && lexicalTerms.length > 0
          ? deps.repository
              .searchRagChunksLexical({
                terms: lexicalTerms,
                entityId: retrievalScope === "era_expanded" ? null : req.entity_id,
                allowedEntityIds:
                  retrievalScope === "era_expanded"
                    ? null
                    : directCandidateEntityIds,
                matchCount: 6,
              })
              .catch(() => [] as MatchedRagChunk[])
          : Promise.resolve([] as MatchedRagChunk[]),
      ]);
      const vectorRaw = await deps.repository.matchRagChunks({
        queryEmbedding,
        entityId: retrievalScope === "era_expanded" ? null : req.entity_id,
        allowedEntityIds:
          retrievalScope === "era_expanded" ? null : directCandidateEntityIds,
        embeddingModel: "gemini-embedding-001",
        matchThreshold: 0.45,
        matchCount: 6,
      });

      // Merge lexical + vector matches, deduplicated by chunk_id, prioritizing verified primary_text
      const mergedMap = new Map<string, MatchedRagChunk>();
      for (const ch of [...lexicalRaw, ...vectorRaw]) {
        const existing = mergedMap.get(ch.chunk_id);
        if (!existing || ch.similarity > existing.similarity) {
          mergedMap.set(ch.chunk_id, ch);
        }
      }
      const rawMatched = Array.from(mergedMap.values())
        .sort((a, b) => {
          const aPri = a.chunk_origin_kind === "primary_text" ? 0 : 1;
          const bPri = b.chunk_origin_kind === "primary_text" ? 0 : 1;
          return aPri - bPri || b.similarity - a.similarity;
        })
        .slice(0, 6);

      // Defense-in-depth: in Path B ("direct"), keep only chunks referencing the selected item, place, or related entities.
      matchedChunks =
        retrievalScope === "era_expanded"
          ? rawMatched
          : rawMatched.filter((ch) =>
              ch.entity_ids.some((eid) =>
                directCandidateEntityIds.includes(eid),
              ),
            );
    } catch {
      return {
        status: 200,
        body: {
          mode: "degraded_llm_unavailable",
          status_reason: "retrieval_error",
          retrieval_scope: retrievalScope,
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: [
            {
              text: "사료 검색(임베딩/벡터 조회) 중 일시적 장애가 발생해 저장된 사료 카드의 검증된 사실만 안내합니다.",
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 8: Zero approved chunks & zero model-eligible claims -> do not call Gemini generation.
    if (modelEligibleClaims.length === 0 && matchedChunks.length === 0) {
      return {
        status: 200,
        body: {
          mode: "zero_approved_chunks",
          status_reason: "uningested_data",
          retrieval_scope: retrievalScope,
          rag_used: true,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: "현재 서비스 DB에 승인되어 검색 가능한 사료 청크·사실이 아직 적재되지 않아 AI 답변을 생성하지 않았습니다.",
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
          ],
          rejected_citations_count: 0,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }

    // Step 9: Structured Gemini generation + post-generation whitelist & revocation re-check.
    // Never pass client-supplied assistant text back into the model as grounded evidence.
    const sanitizedUserHistory = (req.history ?? []).filter(
      (turn) => turn.role === "user",
    );
    try {
      const llmOutput = await deps.geminiClient.generateGroundedAnswer({
        question: req.question,
        entityId: req.entity_id,
        entityLabelKo: fallbackCard.label_ko,
        placementId: req.placement_id ?? null,
        placeId: effectivePlaceId,
        sceneDate: req.scene_date,
        retrievalScope,
        curatedNotes: fallbackCard.curated_notes,
        claims: modelEligibleClaims,
        relations: activeRelations,
        chunks: matchedChunks,
        history: sanitizedUserHistory,
      });

      const candidateSourceIds = Array.from(
        new Set([
          ...modelEligibleClaims.flatMap((c) =>
            c.citations.map((cit) => cit.source_id),
          ),
          ...matchedChunks.map((ch) => ch.source_id),
        ]),
      );
      const candidateChunkIds = Array.from(
        new Set([
          ...matchedChunks.map((ch) => ch.chunk_id),
          ...modelEligibleClaims.flatMap((c) =>
            c.citations
              .map((cit) => cit.chunk_id)
              .filter((id): id is string => Boolean(id)),
          ),
        ]),
      );

      // Re-verify live entity, active sources, live claims, and active chunks right before returning
      // to catch any in-flight revocations across the full chain.
      const [liveEntity, activeSourceIds, liveEntityClaims, liveChunks] =
        await Promise.all([
          deps.repository.getEntityById(req.entity_id),
          deps.repository.getActiveSourceIds(candidateSourceIds),
          deps.repository.getClaimsByEntityId(req.entity_id),
          candidateChunkIds.length > 0
            ? deps.repository.getChunksByIds(candidateChunkIds)
            : Promise.resolve([]),
        ]);

      if (
        !liveEntity ||
        liveEntity.publish_ok !== true ||
        liveEntity.mapping_status === "rejected" ||
        !isEntityDateValidForChat(liveEntity, req.scene_date)
      ) {
        return errorResponse(
          403,
          "SOURCE_NOT_PUBLIC_OR_REVOKED",
          "Entity became unpublished or revoked during request.",
          false,
        );
      }

      const liveClaimMap = new Map(liveEntityClaims.map((c) => [c.claim_id, c]));
      const activeClaimIds = new Set<string>();
      for (const c of modelEligibleClaims) {
        const live = liveClaimMap.get(c.claim_id);
        if (live) {
          if (
            live.review_status === "approved" &&
            live.publish_ok === true &&
            isNotRevoked(live.revoked_at)
          ) {
            activeClaimIds.add(c.claim_id);
          }
        } else {
          // Place or linked-entity claim already verified in Step 3
          activeClaimIds.add(c.claim_id);
        }
      }
      const activeChunkIds = new Set(
        liveChunks.filter((ch) => ch.is_active).map((ch) => ch.chunk_id),
      );

      const revokedInFlight = new Set(
        candidateSourceIds.filter((sid) => !activeSourceIds.has(sid)),
      );

      // Strip any in-flight revoked sources from fallback_card as well.
      const safeFallbackCard: EntityCardResponse =
        revokedInFlight.size === 0
          ? fallbackCard
          : {
              ...fallbackCard,
              facts: fallbackCard.facts
                .map((f) => ({
                  ...f,
                  citations: f.citations.filter(
                    (c) => !revokedInFlight.has(c.source_id),
                  ),
                }))
                .filter((f) => f.citations.length > 0),
              curated_notes: [],
              recommended_qa: (fallbackCard.recommended_qa ?? []).filter(
                (qa) => !qa.source_ids.some((sid) => revokedInFlight.has(sid)),
              ),
            };

      const verified = verifyAndFilterLlmSegments({
        output: llmOutput,
        claims: modelEligibleClaims,
        chunks: matchedChunks,
        activeSourceIds,
        activeClaimIds,
        activeChunkIds,
        question: req.question,
      });

      // Compound author + unverified bookstore display/sale guarantee:
      // Ensure ONLY verified author fact carries eMuseum citation, and ALWAYS explicitly
      // separate current exhibition location from unverified 1926 historical display/sale (citations: []).
      let finalArchiveAnswer = verified.archive_answer;
      let finalGeneralContext = verified.general_context;
      if (asksAuthor && asksPlaceSale && !hasSaleClaim) {
        const activeAuthorClaims = modelEligibleClaims.filter(
          (c) =>
            (c.claim_type === "author" || c.claim_type === "author_biblio") &&
            activeClaimIds.has(c.claim_id) &&
            c.citations.some((cit) => activeSourceIds.has(cit.source_id)),
        );
        if (finalArchiveAnswer.length === 0 && activeAuthorClaims.length > 0) {
          finalArchiveAnswer = activeAuthorClaims.map((c) => ({
            text: c.statement_ko,
            claim_id: c.claim_id,
            evidence_level: c.evidence_level,
            ui_badge: toUiBadge(c.evidence_level),
            citations: c.citations.filter((cit) =>
              activeSourceIds.has(cit.source_id),
            ),
          }));
        }
        const distinctionNote = buildPlaceSaleDistinctionNote(req.placement_id);
        const alreadyExplainsDistinction = finalGeneralContext.some(
          (seg) =>
            /(전시\s*연출|전시\s*배치|전시\s*위치)/.test(seg.text) &&
            /(?:확인할\s*수\s*(?:없|있는\s*사료\s*기록[은이]?\s*없)|확인되지\s*않|확인된\s*사료\s*기록[이은]?\s*없|직접\s*(?:사료|기록).*없|알\s*수\s*없)/.test(
              seg.text,
            ),
        );
        if (!alreadyExplainsDistinction) {
          finalGeneralContext = [
            {
              text: distinctionNote,
              claim_id: null,
              evidence_level: "general_context",
              ui_badge: "gemini_tmi",
              citations: [],
            },
            ...finalGeneralContext,
          ];
        }
      }

      const mode =
        finalArchiveAnswer.length === 0 && finalGeneralContext.length === 0
          ? "insufficient_evidence"
          : "grounded_rag";
      const activeMatchedChunksCount = matchedChunks.filter(
        (ch) =>
          activeSourceIds.has(ch.source_id) && activeChunkIds.has(ch.chunk_id),
      ).length;

      return {
        status: 200,
        body: {
          mode,
          status_reason:
            mode === "insufficient_evidence"
              ? "insufficient_direct_evidence"
              : "grounded",
          retrieval_scope: retrievalScope,
          rag_used: true,
          llm_called: true,
          approved_chunks_used: activeMatchedChunksCount,
          evidence_basis: inferResponseEvidenceBasis(
            finalArchiveAnswer,
            activeMatchedChunksCount,
          ),
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: finalArchiveAnswer,
          general_context:
            mode === "insufficient_evidence"
              ? [
                  {
                    text: "제공된 사료 범위 내에서 확인할 수 있는 직접 근거가 부족합니다.",
                    claim_id: null,
                    evidence_level: "general_context",
                    ui_badge: "gemini_tmi",
                    citations: [],
                  },
                ]
              : finalGeneralContext,
          rejected_citations_count: verified.rejected_citations_count,
          fallback_card: safeFallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    } catch {
      const degradedArchive =
        asksAuthor && asksPlaceSale && !hasSaleClaim
          ? claimsToArchiveSegments(
              publicClaims.filter(
                (c) =>
                  c.claim_type === "author" || c.claim_type === "author_biblio",
              ),
            )
          : claimsToArchiveSegments(publicClaims);
      const degradedContext: ChatAnswerSegment[] =
        asksAuthor && asksPlaceSale && !hasSaleClaim
          ? [
              {
                text: buildPlaceSaleDistinctionNote(req.placement_id),
                claim_id: null,
                evidence_level: "general_context",
                ui_badge: "gemini_tmi",
                citations: [],
              },
            ]
          : [
              {
                text: "Gemini 모델 응답 생성 중 장애가 발생하여 저장된 사료 카드의 검증된 사실만 안내합니다.",
                claim_id: null,
                evidence_level: "general_context",
                ui_badge: "gemini_tmi",
                citations: [],
              },
            ];
      return {
        status: 200,
        body: {
          mode: "degraded_llm_unavailable",
          status_reason: "model_error",
          retrieval_scope: retrievalScope,
          rag_used: true,
          llm_called: false,
          approved_chunks_used: 0,
          evidence_basis: inferResponseEvidenceBasis(degradedArchive, 0),
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: degradedArchive,
          general_context: degradedContext,
          rejected_citations_count: 0,
          fallback_card: fallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    }
  } catch {
    return errorResponse(500, "INTERNAL_ERROR", "Failed to process chat request.");
  }
}
