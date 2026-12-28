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

const SIMPLE_AUTHOR_OR_BIBLIO_PATTERNS = [
  /누가\s*(썼|지었|저술|작성)/,
  /작가(가|는|은)?\s*(누구|뭐)/,
  /저자(가|는|은)?\s*(누구|뭐)/,
  /언제\s*(발행|출판|출간)/,
  /who\s+wrote/i,
];

/** Returns true when the visitor asks whether an item was actually sold/present at a specific place/date. */
export function isPlaceSaleVerificationQuestion(question: string): boolean {
  return SALES_OR_EXISTENCE_PATTERNS.some((re) => re.test(question));
}

/** Returns true for straightforward bibliographic lookups (author, publication date). */
export function isSimpleBiblioQuestion(question: string): boolean {
  return SIMPLE_AUTHOR_OR_BIBLIO_PATTERNS.some((re) => re.test(question));
}

/**
 * Checks whether there is a direct `sold_at_place` (or `present_at_place`) claim
 * matching the requested `placeId` (if provided).
 * Exhibit placement alone or author/publication biblio NEVER satisfies this check.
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

export interface VerifiedLlmResult {
  archive_answer: ChatAnswerSegment[];
  general_context: ChatAnswerSegment[];
  rejected_citations_count: number;
}

/**
 * Strict post-generation citation & revocation guard:
 * - Every `source_id` MUST exist in the actually retrieved whitelist AND still be active (non-revoked).
 * - If a `claim_id` is supplied, every cited `source_id` MUST actually belong to that `claim_id`
 *   (or a retrieved `rag_chunk` linked to that `claim_id`), preventing misattribution of real sources.
 * - Any `archive` segment left with 0 verified citations is downgraded or dropped so we never
 *   present an ungrounded claim as `시대경 Insight`.
 */
export function verifyAndFilterLlmSegments(params: {
  output: StructuredLlmOutput;
  claims: readonly GroundedClaimBundle[];
  chunks: readonly MatchedRagChunk[];
  activeSourceIds: ReadonlySet<string>;
}): VerifiedLlmResult {
  const { output, claims, chunks, activeSourceIds } = params;

  const claimMap = new Map<string, GroundedClaimBundle>();
  const sourceCitationMap = new Map<string, CitationRecord>();
  const claimAllowedSources = new Map<string, Set<string>>();

  for (const claim of claims) {
    claimMap.set(claim.claim_id, claim);
    const allowed = new Set<string>();
    for (const c of claim.citations) {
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
    if (!activeSourceIds.has(chunk.source_id)) continue;
    if (!sourceCitationMap.has(chunk.source_id)) {
      sourceCitationMap.set(chunk.source_id, {
        source_id: chunk.source_id,
        archive_name: chunk.archive_name,
        title: chunk.source_title,
        year_label: chunk.year_label ?? undefined,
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
      // General context / Gemini TMI never carries archive citations.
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

    const claimedId =
      typeof seg.claim_id === "string" && claimMap.has(seg.claim_id)
        ? seg.claim_id
        : null;
    if (seg.claim_id && !claimedId) {
      rejectedCitationsCount += 1;
    }

    const allowedForClaim = claimedId
      ? claimAllowedSources.get(claimedId) ?? new Set<string>()
      : null;

    const verifiedCitations: CitationRecord[] = [];
    const seen = new Set<string>();
    for (const rawSrcId of seg.source_ids ?? []) {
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
      // Never emit an uncited statement as archive_answer; demote to Gemini TMI.
      generalContext.push({
        text,
        claim_id: null,
        evidence_level: "general_context",
        ui_badge: toUiBadge("general_context"),
        citations: [],
      });
      continue;
    }

    const evidenceLevel: EvidenceLevel = claimedId
      ? claimMap.get(claimedId)!.evidence_level
      : "verified_primary";

    archiveAnswer.push({
      text,
      claim_id: claimedId,
      evidence_level: evidenceLevel,
      ui_badge: toUiBadge(evidenceLevel),
      citations: verifiedCitations,
    });
  }

  return {
    archive_answer: archiveAnswer,
    general_context: generalContext,
    rejected_citations_count: rejectedCitationsCount,
  };
}
