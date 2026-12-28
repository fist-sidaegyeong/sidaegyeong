import { toUiBadge } from "../id-validation.ts";
import type {
  ChatAnswerSegment,
  CitationRecord,
  EvidenceLevel,
} from "../../types/sidaegyeong.ts";
import type {
  GroundedClaimBundle,
  MatchedRagChunk,
  StructuredLlmOutput,
} from "./chat-types.ts";

const SALES_OR_EXISTENCE_PATTERNS = [
  /팔았/,
  /판매/,
  /실제로\s*(있었|팔|진열|비치|구입|샀)/,
  /책방에서\s*(샀|구입|취급|팔)/,
  /sold/i,
];

const PRICE_PATTERNS = [
  /가격/,
  /얼마/,
  /정가/,
  /값[이은는을]/,
  /price/i,
  /cost/i,
];

const PRICE_COMPARISON_PATTERNS = [
  /몇\s*그릇/,
  /(책값|가격|그\s*돈).*(설렁탕|국밥|쌀|월급|물가|요즘|지금)/,
  /(설렁탕|국밥|쌀|월급|물가).*(몇|비교|값|가격)/,
  /(당시|지금|요즘)\s*(물가|화폐|돈으로)/,
];

const PUBLICATION_DATE_PATTERNS = [
  /언제\s*(나왔|발행|출판|출간|나온|나옴)/,
  /(발행|출판|출간)\s*(일|날짜|연도|년도|시기)/,
  /몇\s*년(도)?에\s*(나왔|발행|출판|출간)/,
  /when\s+was\s+.+(published|released)/i,
];

const AUTHOR_QUESTION_PATTERNS = [
  /누가\s*(썼|지었|저술|작성)/,
  /작가/,
  /저자/,
  /지은이/,
  /who\s+wrote/i,
];

const SIMPLE_AUTHOR_OR_BIBLIO_PATTERNS = [
  /누가\s*(썼|지었|저술|작성)/,
  /작가(가|는|은)?\s*(누구|뭐)/,
  /저자(가|는|은)?\s*(누구|뭐)/,
  /언제\s*(나왔|발행|출판|출간)/,
  /who\s+wrote/i,
];

/** Returns true when the visitor asks whether an item was actually sold/present at a specific place/date. */
export function isPlaceSaleVerificationQuestion(question: string): boolean {
  return SALES_OR_EXISTENCE_PATTERNS.some((re) => re.test(question));
}

/** Returns true when the visitor asks about an item's price or retail cost. */
export function isPriceVerificationQuestion(question: string): boolean {
  return PRICE_PATTERNS.some((re) => re.test(question));
}

/** Returns true when the visitor asks for cross-item/era price comparisons (e.g., book price vs seolleongtang bowls). */
export function isPriceComparisonQuestion(question: string): boolean {
  return PRICE_COMPARISON_PATTERNS.some((re) => re.test(question));
}

/** Returns true when the visitor asks specifically when the item was published/released. */
export function isPublicationDateQuestion(question: string): boolean {
  return PUBLICATION_DATE_PATTERNS.some((re) => re.test(question));
}

/** Returns true for straightforward bibliographic lookups (author, publication date). */
export function isSimpleBiblioQuestion(question: string): boolean {
  return SIMPLE_AUTHOR_OR_BIBLIO_PATTERNS.some((re) => re.test(question));
}

/**
 * Checks whether there is a direct `sold_at_place` (or `sale_record`) claim
 * matching the requested `placeId` (if provided).
 */
export function hasDirectPlaceSaleClaim(
  claims: readonly GroundedClaimBundle[],
  placeId: string | null,
): boolean {
  return claims.some((claim) => {
    const isSaleType =
      claim.claim_type === "sold_at_place" || claim.claim_type === "sale_record";
    if (!isSaleType) return false;
    if (claim.citations.length === 0) return false;
    if (placeId && claim.place_scope_id && claim.place_scope_id !== placeId) {
      return false;
    }
    return true;
  });
}

/** Checks whether there is a direct `price` claim with at least one citation. */
export function hasDirectPriceClaim(
  claims: readonly GroundedClaimBundle[],
): boolean {
  return claims.some(
    (claim) =>
      (claim.claim_type === "price" || claim.claim_type === "retail_price") &&
      claim.citations.length > 0,
  );
}

export interface VerifiedLlmResult {
  archive_answer: ChatAnswerSegment[];
  general_context: ChatAnswerSegment[];
  rejected_citations_count: number;
}

/**
 * Strict post-generation citation, claim-alignment, and revocation guard:
 * - Unknown/invalid `claim_id`: NEVER silently reset to null or promoted to `verified_primary`; segment is rejected.
 * - Valid `claim_id`: every cited `source_id` MUST belong to that claim AND be active (non-revoked);
 *   renders the canonical approved `claim.statement_ko` so unverified prices/dates/sales cannot be smuggled in.
 * - In-flight revocation: any segment citing a source that was retrieved but is no longer in `activeSourceIds`
 *   is DROPPED completely (never downgraded to `general_context`).
 * - Chunk-only segments (where `claim_id` was explicitly null/absent): require active retrieved chunk citation
 *   and are capped at `curated_or_estimated` (never `verified_primary`).
 */
export function verifyAndFilterLlmSegments(params: {
  output: StructuredLlmOutput;
  claims: readonly GroundedClaimBundle[];
  chunks: readonly MatchedRagChunk[];
  activeSourceIds: ReadonlySet<string>;
  question?: string;
}): VerifiedLlmResult {
  const { output, claims, chunks, activeSourceIds, question } = params;
  const purePubDateQuestion = Boolean(
    question &&
      isPublicationDateQuestion(question) &&
      !AUTHOR_QUESTION_PATTERNS.some((re) => re.test(question)),
  );

  const claimMap = new Map<string, GroundedClaimBundle>();
  const sourceCitationMap = new Map<string, CitationRecord>();
  const claimAllowedSources = new Map<string, Set<string>>();
  const retrievedSourceIds = new Set<string>();

  for (const claim of claims) {
    claimMap.set(claim.claim_id, claim);
    const allowed = new Set<string>();
    for (const c of claim.citations) {
      retrievedSourceIds.add(c.source_id);
      if (activeSourceIds.has(c.source_id)) {
        allowed.add(c.source_id);
        if (!sourceCitationMap.has(c.source_id)) {
          sourceCitationMap.set(c.source_id, c);
        }
      }
    }
    claimAllowedSources.set(claim.claim_id, allowed);
  }

  for (const chunk of chunks) {
    retrievedSourceIds.add(chunk.source_id);
    if (!activeSourceIds.has(chunk.source_id)) continue;
    if (!sourceCitationMap.has(chunk.source_id)) {
      sourceCitationMap.set(chunk.source_id, {
        source_id: chunk.source_id,
        archive_name: chunk.archive_name,
        title: chunk.source_title,
        year_label: chunk.year_label ?? undefined,
        excerpt_public: chunk.content.slice(0, 180),
        locator: {
          ...chunk.locator_json,
          ...(chunk.public_url ? { url: chunk.public_url } : {}),
        },
        credit_line: chunk.credit_line,
      });
    }
    for (const cid of chunk.claim_ids) {
      const set = claimAllowedSources.get(cid) ?? new Set<string>();
      set.add(chunk.source_id);
      claimAllowedSources.set(cid, set);
    }
  }

  const archiveAnswer: ChatAnswerSegment[] = [];
  const generalContext: ChatAnswerSegment[] = [];
  let rejectedCitationsCount = 0;

  for (const seg of output.segments ?? []) {
    const text = typeof seg.text === "string" ? seg.text.trim() : "";
    if (!text) continue;

    if (seg.kind === "general_context") {
      if (Array.isArray(seg.source_ids) && seg.source_ids.length > 0) {
        rejectedCitationsCount += seg.source_ids.length;
      }
      generalContext.push({
        text,
        claim_id: null,
        evidence_level: "general_context",
        ui_badge: toUiBadge("general_context"),
        citations: [],
      });
      continue;
    }

    const rawSourceIds = Array.isArray(seg.source_ids) ? seg.source_ids : [];

    // If any cited source was retrieved earlier but revoked in-flight, drop the entire segment!
    const citesRevokedInFlight = rawSourceIds.some(
      (sid) => retrievedSourceIds.has(sid) && !activeSourceIds.has(sid),
    );
    if (citesRevokedInFlight) {
      rejectedCitationsCount += rawSourceIds.filter(
        (sid) => !activeSourceIds.has(sid),
      ).length;
      continue;
    }

    // Distinguish explicit invalid claim_id vs absent/null claim_id.
    const hasExplicitClaimId =
      typeof seg.claim_id === "string" && seg.claim_id.trim().length > 0;
    if (hasExplicitClaimId && !claimMap.has(seg.claim_id!)) {
      // Invalid/non-existent claim_id: reject completely (never promote to verified_primary).
      rejectedCitationsCount += Math.max(1, rawSourceIds.length);
      continue;
    }

    const claimedId = hasExplicitClaimId ? seg.claim_id! : null;
    const allowedForClaim = claimedId
      ? claimAllowedSources.get(claimedId) ?? new Set<string>()
      : null;

    const verifiedCitations: CitationRecord[] = [];
    const seen = new Set<string>();
    for (const rawSrcId of rawSourceIds) {
      const isWhitelisted = sourceCitationMap.has(rawSrcId);
      const isSupportedForClaim =
        allowedForClaim === null ? true : allowedForClaim.has(rawSrcId);

      if (!isWhitelisted || !isSupportedForClaim) {
        rejectedCitationsCount += 1;
        continue;
      }
      if (!seen.has(rawSrcId)) {
        seen.add(rawSrcId);
        verifiedCitations.push(sourceCitationMap.get(rawSrcId)!);
      }
    }

    if (verifiedCitations.length === 0) {
      // Uncited archive claim: reject rather than relabeling fabricated/revoked text as general_context.
      continue;
    }

    if (claimedId) {
      const claim = claimMap.get(claimedId)!;
      // Reject pure author-only claim when user asked strictly when it was published
      // and the claim statement contains no publication/year information.
      if (
        purePubDateQuestion &&
        claim.claim_type === "author" &&
        !/(발행|출간|출판|초판|\d{4}년)/.test(claim.statement_ko)
      ) {
        rejectedCitationsCount += verifiedCitations.length;
        continue;
      }

      const evidenceLevel: EvidenceLevel = claim.evidence_level;
      archiveAnswer.push({
        // Render server-verified canonical statement to prevent hallucinated numbers/dates/places.
        text: claim.statement_ko,
        claim_id: claimedId,
        evidence_level: evidenceLevel,
        ui_badge: toUiBadge(evidenceLevel),
        citations: verifiedCitations,
      });
    } else {
      // Chunk-only or source-year-metadata path (no claim_id): never promoted to verified_primary.
      let safeText = text;
      if (purePubDateQuestion && chunks.length === 0) {
        const yearCitation = verifiedCitations.find((c) =>
          Boolean(c.year_label && c.year_label.trim().length > 0),
        );
        if (!yearCitation) {
          rejectedCitationsCount += verifiedCitations.length;
          continue;
        }
        const verifiedYear = yearCitation.year_label!.trim();
        // Prevent unverified month/day (e.g., "5월 20일") from sneaking into archive_answer when only year_label is verified.
        const mentionsUnverifiedMonthOrDay =
          /(?:\d{1,2}\s*월|\d{1,2}\s*일|\d{4}-\d{2})/.test(text);
        if (mentionsUnverifiedMonthOrDay || !text.includes(verifiedYear)) {
          safeText = `연결된 ${yearCitation.archive_name} 소장품 서지 정보에서는 연도가 ${verifiedYear}년으로 확인됩니다. 정확한 발행 월·일은 별도 1차 발행 기록이 연결되지 않아 단정할 수 없습니다.`;
        }
      }
      archiveAnswer.push({
        text: safeText,
        claim_id: null,
        evidence_level: "curated_or_estimated",
        ui_badge: toUiBadge("curated_or_estimated"),
        citations: verifiedCitations,
      });
    }
  }

  return {
    archive_answer: archiveAnswer,
    general_context: generalContext,
    rejected_citations_count: rejectedCitationsCount,
  };
}
