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
  /진열했/,
  /진열하거나/,
  /비치했/,
  /실제로\s*(있었|팔|진열|비치|구입|샀)/,
  /책방에(서)?\s*(샀|구입|취급|팔|진열|비치|있었)/,
  /sold/i,
];

const PRICE_PATTERNS = [
  /가격/,
  /얼마(?!나)/,
  /정가/,
  /값[이은는을]/,
  /price/i,
  /cost/i,
];

const NON_RETAIL_COST_PATTERNS = [
  /제작\s*비용/,
  /제작비/,
  /촬영\s*비용/,
  /촬영비/,
  /입장료/,
  /관람료/,
  /production\s*cost/i,
  /admission\s*fee/i,
];

const EXPLICIT_MONETARY_RECORD_PATTERN =
  /(?:\d[\d,\s]*(?:만|천|백)?\s*(?:원|전|圓|錢)|일만\s*오천\s*원|一萬五千圓|사십\s*전|이십\s*전|四十錢|二十錢)/;

const PRICE_COMPARISON_PATTERNS = [
  /몇\s*그릇/,
  /(책값|가격|그\s*돈).*(설렁탕|국밥|쌀|월급|물가|요즘|지금)/,
  /(설렁탕|국밥|쌀|월급|물가).*(몇|비교|값|가격)/,
  /(당시|지금|요즘)\s*(물가|화폐|돈으로)/,
];

const PUBLICATION_DATE_PATTERNS = [
  /언제\s*(나왔|발행|출판|출간|간행|나온|나옴)/,
  /(발행|출판|출간|간행)\s*(일|날짜|연도|년도|시기)/,
  /몇\s*년(도)?에\s*(나왔|발행|출판|출간|간행)/,
  /정확히\s*며칠/,
  /며칠에\s*(나왔|발행|출판|출간|간행)/,
  /몇\s*월\s*며칠/,
  /초판일|발행일|출간일|출판일/,
  /when\s+was\s+.+(published|released)/i,
];

const EXACT_DAY_OR_MONTH_PATTERNS = [
  /정확히\s*며칠/,
  /며칠에\s*(나왔|발행|출판|출간|간행)/,
  /몇\s*월\s*며칠/,
  /몇\s*월\s*에\s*(나왔|발행|출판|출간|간행)/,
  /정확한\s*(발행|출간|출판)?\s*(날짜|일자|월일)/,
  /(발행일|출간일|출판일|초판일)/,
  /exact\s+(date|day)/i,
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

/** Returns true when the visitor asks who authored/wrote the item. */
export function isAuthorQuestion(question: string): boolean {
  return AUTHOR_QUESTION_PATTERNS.some((re) => re.test(question));
}

/** Returns true when the visitor asks whether an item was actually sold/displayed/present at a specific place/date. */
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

/** Returns true when the visitor asks specifically for exact publication month/day. */
export function isExactDayOrMonthQuestion(question: string): boolean {
  return EXACT_DAY_OR_MONTH_PATTERNS.some((re) => re.test(question));
}

/** Returns true when verified claims directly confirm publication month or day. */
export function hasDirectPublicationMonthDayClaim(
  claims: readonly GroundedClaimBundle[],
): boolean {
  return claims.some(
    (claim) =>
      (claim.claim_type === "publication_date" ||
        claim.claim_type === "published_at") &&
      claim.citations.length > 0 &&
      /(?:\d{4}년\s*\d{1,2}월|\d{4}-\d{2})/.test(claim.statement_ko),
  );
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

/**
 * Checks whether there is a direct `price` claim with at least one citation.
 * When the visitor specifically asks about production cost or theater admission fee
 * (e.g., `『아리랑』 제작 비용`, `단성사 입장료`), a verified grounded claim whose
 * canonical text explicitly records that monetary figure also satisfies the guard.
 */
export function hasDirectPriceClaim(
  claims: readonly GroundedClaimBundle[],
  question?: string,
): boolean {
  const hasRetailPrice = claims.some(
    (claim) =>
      (claim.claim_type === "price" || claim.claim_type === "retail_price") &&
      claim.citations.length > 0,
  );
  if (hasRetailPrice) return true;
  if (question && NON_RETAIL_COST_PATTERNS.some((re) => re.test(question))) {
    return claims.some(
      (claim) =>
        claim.citations.length > 0 &&
        EXPLICIT_MONETARY_RECORD_PATTERN.test(claim.statement_ko),
    );
  }
  return false;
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
  activeClaimIds?: ReadonlySet<string>;
  activeChunkIds?: ReadonlySet<string>;
  question?: string;
}): VerifiedLlmResult {
  const {
    output,
    claims,
    chunks,
    activeSourceIds,
    activeClaimIds,
    activeChunkIds,
    question,
  } = params;
  const purePubDateQuestion = Boolean(
    question &&
      isPublicationDateQuestion(question) &&
      !isAuthorQuestion(question),
  );
  const pureExactDayQuestion = Boolean(
    question &&
      isExactDayOrMonthQuestion(question) &&
      !isAuthorQuestion(question) &&
      !hasDirectPublicationMonthDayClaim(claims),
  );
  const compoundAuthorAndSale = Boolean(
    question &&
      isAuthorQuestion(question) &&
      isPlaceSaleVerificationQuestion(question),
  );

  const claimMap = new Map<string, GroundedClaimBundle>();
  const sourceCitationMap = new Map<string, CitationRecord>();
  const claimSourceCitationMap = new Map<string, CitationRecord>();
  const claimAllowedSources = new Map<string, Set<string>>();
  const revokedClaimSourceKeys = new Set<string>();
  const retrievedSourceIds = new Set<string>();

  for (const claim of claims) {
    if (activeClaimIds && !activeClaimIds.has(claim.claim_id)) {
      for (const c of claim.citations) retrievedSourceIds.add(c.source_id);
      continue;
    }
    claimMap.set(claim.claim_id, claim);
    const allowed = new Set<string>();
    for (const c of claim.citations) {
      retrievedSourceIds.add(c.source_id);
      const claimSrcKey = `${claim.claim_id}::${c.source_id}`;
      // If a claim citation is bound to a specific chunk_id that became inactive/ablated,
      // block it and prevent another chunk/unit on the same source_id from substituting for it.
      if (c.chunk_id && activeChunkIds && !activeChunkIds.has(c.chunk_id)) {
        revokedClaimSourceKeys.add(claimSrcKey);
        continue;
      }
      if (activeSourceIds.has(c.source_id)) {
        allowed.add(c.source_id);
        if (!claimSourceCitationMap.has(claimSrcKey)) {
          claimSourceCitationMap.set(claimSrcKey, c);
        }
        if (!sourceCitationMap.has(c.source_id)) {
          sourceCitationMap.set(c.source_id, c);
        }
      }
    }
    claimAllowedSources.set(claim.claim_id, allowed);
  }

  // Prefer verified primary_text chunks first so sourceCitationMap binds exact primary lineage
  const orderedChunks = [...chunks].sort((a, b) => {
    const aPri = a.chunk_origin_kind === "primary_text" ? 0 : 1;
    const bPri = b.chunk_origin_kind === "primary_text" ? 0 : 1;
    return aPri - bPri || b.similarity - a.similarity;
  });

  for (const chunk of orderedChunks) {
    retrievedSourceIds.add(chunk.source_id);
    if (!activeSourceIds.has(chunk.source_id)) continue;
    if (activeChunkIds && !activeChunkIds.has(chunk.chunk_id)) continue;
    const isVerifiedPrimaryChunk =
      chunk.chunk_origin_kind === "primary_text" &&
      Boolean(chunk.artifact_id) &&
      Boolean(chunk.unit_id);
    const chunkCit: CitationRecord = {
      source_id: chunk.source_id,
      archive_name: chunk.archive_name,
      title: chunk.source_title,
      year_label: chunk.year_label ?? undefined,
      excerpt_public: chunk.content.slice(0, 260),
      locator: {
        ...chunk.locator_json,
        ...(chunk.page_label ? { page: chunk.page_label } : {}),
        ...(chunk.section_column ? { section_column: chunk.section_column, region: chunk.section_column } : {}),
        ...(chunk.article_title ? { article_title: chunk.article_title, field: chunk.article_title } : {}),
        ...(chunk.paragraph_no != null ? { paragraph: chunk.paragraph_no } : {}),
        ...(chunk.edition_label ? { edition_label: chunk.edition_label } : {}),
        ...(chunk.artifact_version ? { artifact_version: chunk.artifact_version } : {}),
        ...(chunk.unit_id ? { unit_id: chunk.unit_id } : {}),
        ...(chunk.char_start != null ? { char_start: chunk.char_start } : {}),
        ...(chunk.char_end != null ? { char_end: chunk.char_end } : {}),
        ...(chunk.public_url ? { url: chunk.public_url } : {}),
      },
      credit_line: chunk.credit_line,
      chunk_id: chunk.chunk_id,
      ...(chunk.artifact_version ? { artifact_version: chunk.artifact_version } : {}),
      ...(chunk.unit_id ? { unit_id: chunk.unit_id } : {}),
      ...(chunk.edition_label ? { edition_label: chunk.edition_label } : {}),
      ...(chunk.chunk_origin_kind ? { chunk_origin_kind: chunk.chunk_origin_kind } : {}),
      evidence_basis: isVerifiedPrimaryChunk ? "primary_text" : "chunk_excerpt",
    };

    const mergeIntoCitation = (existing: CitationRecord): CitationRecord => ({
      ...existing,
      chunk_id: existing.chunk_id ?? chunkCit.chunk_id,
      artifact_version: existing.artifact_version ?? chunkCit.artifact_version,
      unit_id: existing.unit_id ?? chunkCit.unit_id,
      edition_label: existing.edition_label ?? chunkCit.edition_label,
      chunk_origin_kind: existing.chunk_origin_kind ?? chunkCit.chunk_origin_kind,
      evidence_basis: isVerifiedPrimaryChunk ? "primary_text" : existing.evidence_basis,
      locator: {
        ...chunkCit.locator,
        ...existing.locator,
        ...(chunkCit.edition_label && !existing.locator.edition_label
          ? { edition_label: chunkCit.edition_label }
          : {}),
      },
    });

    const existingCit = sourceCitationMap.get(chunk.source_id);
    if (
      !existingCit ||
      (isVerifiedPrimaryChunk &&
        (existingCit.evidence_basis !== "primary_text" ||
          (!existingCit.edition_label && Boolean(chunkCit.edition_label))))
    ) {
      sourceCitationMap.set(
        chunk.source_id,
        existingCit ? mergeIntoCitation(existingCit) : chunkCit,
      );
    }
    for (const cid of chunk.claim_ids) {
      if (activeClaimIds && !activeClaimIds.has(cid)) continue;
      const claimSrcKey = `${cid}::${chunk.source_id}`;
      // Never let a sibling unit/chunk on the same source_id backfill a claim whose bound chunk was revoked/ablated.
      if (revokedClaimSourceKeys.has(claimSrcKey)) continue;

      const existingClaimCit = claimSourceCitationMap.get(claimSrcKey);
      if (
        existingClaimCit &&
        ((existingClaimCit.chunk_id && existingClaimCit.chunk_id !== chunk.chunk_id) ||
          (existingClaimCit.unit_id &&
            chunk.unit_id &&
            existingClaimCit.unit_id !== chunk.unit_id))
      ) {
        continue;
      }

      const set = claimAllowedSources.get(cid) ?? new Set<string>();
      set.add(chunk.source_id);
      claimAllowedSources.set(cid, set);

      if (!existingClaimCit) {
        claimSourceCitationMap.set(claimSrcKey, chunkCit);
      } else {
        claimSourceCitationMap.set(claimSrcKey, mergeIntoCitation(existingClaimCit));
      }
    }
  }

  const archiveAnswer: ChatAnswerSegment[] = [];
  const generalContext: ChatAnswerSegment[] = [];
  const emittedClaimIds = new Set<string>();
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
        if (claimedId) {
          const exactClaimCit = claimSourceCitationMap.get(
            `${claimedId}::${rawSrcId}`,
          );
          if (!exactClaimCit) {
            rejectedCitationsCount += 1;
            continue;
          }
          verifiedCitations.push(exactClaimCit);
        } else {
          verifiedCitations.push(sourceCitationMap.get(rawSrcId)!);
        }
      }
    }

    if (verifiedCitations.length === 0) {
      // Uncited archive claim: reject rather than relabeling fabricated/revoked text as general_context.
      continue;
    }

    if (claimedId) {
      const claim = claimMap.get(claimedId)!;
      // Reject pure author-only claim when user asked strictly when/exact day it was published
      // and the claim statement contains no publication/year information.
      if (
        (purePubDateQuestion || pureExactDayQuestion) &&
        (claim.claim_type === "author" || claim.claim_type === "author_biblio") &&
        !/(발행|출간|출판|초판|\d{4}년)/.test(claim.statement_ko)
      ) {
        rejectedCitationsCount += verifiedCitations.length;
        continue;
      }

      // In compound author + unverified bookstore sale/display questions,
      // keep ONLY direct author/sale claims in archive_answer, and reject any
      // segment that tries to assert bookstore display/sale while borrowing an author claim.
      if (compoundAuthorAndSale) {
        const isAuthorClaim =
          claim.claim_type === "author" || claim.claim_type === "author_biblio";
        const isSaleClaim =
          claim.claim_type === "sold_at_place" ||
          claim.claim_type === "sale_record";
        if (!isAuthorClaim && !isSaleClaim) {
          rejectedCitationsCount += verifiedCitations.length;
          continue;
        }
        if (isAuthorClaim && /(?:팔았|팔렸|판매|진열|비치)/.test(text)) {
          rejectedCitationsCount += verifiedCitations.length;
          continue;
        }
      }

      if (emittedClaimIds.has(claimedId)) {
        continue;
      }
      emittedClaimIds.add(claimedId);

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
      if (pureExactDayQuestion && chunks.length === 0) {
        // Never cite an author biblio record as proof of exact publication day!
        rejectedCitationsCount += verifiedCitations.length;
        continue;
      }
      if (
        compoundAuthorAndSale &&
        /(진열|팔았|판매|비치)/.test(text) &&
        chunks.length === 0
      ) {
        rejectedCitationsCount += verifiedCitations.length;
        continue;
      }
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
