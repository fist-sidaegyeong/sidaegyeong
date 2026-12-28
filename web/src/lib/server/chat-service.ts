import {
  DEFAULT_SCENE_DATE,
  type ApiErrorResponse,
  type ChatAnswerSegment,
  type ChatRequest,
  type ChatResponse,
  type CitationRecord,
  type EntityCardResponse,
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
  isPlaceSaleVerificationQuestion,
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
        citations.push({
          source_id: src.source_id,
          archive_name: src.archive_name,
          title: src.title,
          ...(src.year_label ? { year_label: src.year_label } : {}),
          locator: {
            ...ev.locator_json,
            ...(!ev.locator_json?.url && isSafePublicHttpsUrl(src.public_url)
              ? { url: src.public_url }
              : {}),
          },
          credit_line: src.credit_line,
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

/**
 * POST /api/chat — Stateless Hybrid RAG (SQL Claims + KG Relations + pgvector Chunks + Gemini Structured Output).
 * Strictly enforces:
 * - Fail-closed entity/placement/date validation
 * - Question B place/sale verification guard (no inference from author biblio or exhibit placement)
 * - `model_ok=false` sources never sent to Gemini (answered via `card_direct_no_llm`)
 * - Post-generation citation whitelist & in-flight revocation re-check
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

    // Step 3: Load live claims, evidence, sources, chunks, and KG relations.
    const [claims, relations] = await Promise.all([
      deps.repository.getClaimsByEntityId(req.entity_id),
      deps.repository.listRelationsByEntityId(req.entity_id, 15),
    ]);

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

    const activeRelations: DbRelationRow[] = relations.filter(
      (r) => r.publish_ok && isNotRevoked(r.revoked_at),
    );

    // Step 4: Question B guard — place/sale verification without direct sale record.
    if (
      isPlaceSaleVerificationQuestion(req.question) &&
      !hasDirectPlaceSaleClaim(publicClaims, effectivePlaceId)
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
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: "1926년 이 책방에서 실제로 판매했다는 직접 기록은 확인하지 못했습니다. 현재 공간 배치는 당시 시대적 문맥을 바탕으로 한 전시 연출이며, 확인된 서지 사실(저자·발행 정보 등)은 사료 카드에서 확인하실 수 있습니다.",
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

    // Step 4b: Price verification guard — no direct price claim -> insufficient_evidence, exclude irrelevant author source.
    if (
      isPriceVerificationQuestion(req.question) &&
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
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: [
            {
              text: "현재 AI 응답 서비스를 사용할 수 없어 저장된 사료 카드의 검증된 사실만 표시합니다.",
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

    // Step 7: Embed query + pgvector retrieval strictly filtered to selected entity candidates.
    const allowedEntityIds = [req.entity_id];
    let matchedChunks: MatchedRagChunk[] = [];
    try {
      const queryEmbedding = await deps.geminiClient.embedQuery(req.question);
      const rawMatched = await deps.repository.matchRagChunks({
        queryEmbedding,
        entityId: req.entity_id,
        allowedEntityIds,
        embeddingModel: "gemini-embedding-001",
        matchThreshold: 0.45,
        matchCount: 6,
      });
      // Defense-in-depth: drop any chunk not belonging to the selected candidate entity set.
      matchedChunks = rawMatched.filter((ch) =>
        ch.entity_ids.some((eid) => allowedEntityIds.includes(eid)),
      );
    } catch {
      return {
        status: 200,
        body: {
          mode: "degraded_llm_unavailable",
          rag_used: false,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: [
            {
              text: "AI 검색 연결이 일시적으로 원활하지 않아 저장된 사료 카드의 검증된 사실만 안내합니다.",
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
          rag_used: true,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: [],
          general_context: [
            {
              text: "현재 승인되어 AI 검색에 활용할 수 있는 사료 청크가 없어 답변을 생성하지 않았습니다.",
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
        placeId: effectivePlaceId,
        sceneDate: req.scene_date,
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

      // Re-verify live active sources to catch in-flight revocations.
      const activeSourceIds =
        await deps.repository.getActiveSourceIds(candidateSourceIds);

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
            };

      const verified = verifyAndFilterLlmSegments({
        output: llmOutput,
        claims: modelEligibleClaims,
        chunks: matchedChunks,
        activeSourceIds,
      });

      const mode =
        verified.archive_answer.length === 0 && verified.general_context.length === 0
          ? "insufficient_evidence"
          : "grounded_rag";

      return {
        status: 200,
        body: {
          mode,
          rag_used: true,
          llm_called: true,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: verified.archive_answer,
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
              : verified.general_context,
          rejected_citations_count: verified.rejected_citations_count,
          fallback_card: safeFallbackCard,
        },
        headers: { ...NO_STORE_HEADERS },
      };
    } catch {
      return {
        status: 200,
        body: {
          mode: "degraded_llm_unavailable",
          rag_used: true,
          llm_called: false,
          entity_id: req.entity_id,
          placement_id: req.placement_id ?? null,
          place_id: effectivePlaceId,
          scene_date: req.scene_date,
          archive_answer: claimsToArchiveSegments(publicClaims),
          general_context: [
            {
              text: "AI 답변 생성 중 오류가 발생하여 저장된 사료 카드의 검증된 사실만 안내합니다.",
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
  } catch {
    return errorResponse(500, "INTERNAL_ERROR", "Failed to process chat request.");
  }
}
