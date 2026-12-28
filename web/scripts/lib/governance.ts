import { isValidOriginEvidencePair } from "./validators.ts";
import type {
  IngestClaimInput,
  IngestEvidenceInput,
  IngestSourceInput,
  RagSourceRow,
} from "./types.ts";

const DISALLOWED_LICENSES = new Set([
  "",
  "unverified",
  "revoked",
  "restricted",
  "unknown",
  "private",
  "deny",
]);

/** Strictly checks boolean `true`. Missing, null, `1`, or `"true"` are DENIED (fail-closed). */
export function isStrictTrue(value: unknown): value is true {
  return value === true;
}

export function isNonEmptyRevokedAt(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function hasValidLicense(
  licenseType: unknown,
  rightsBasis?: unknown,
): { ok: boolean; reason?: string } {
  if (typeof licenseType !== "string") {
    return { ok: false, reason: "Missing license_type (fail-closed)." };
  }
  const normalized = licenseType.trim().toLowerCase();
  if (DISALLOWED_LICENSES.has(normalized)) {
    return {
      ok: false,
      reason: `Disallowed or unverified license_type '${licenseType}'.`,
    };
  }
  if (rightsBasis !== undefined && rightsBasis !== null) {
    if (typeof rightsBasis !== "string" || rightsBasis.trim().length === 0) {
      return { ok: false, reason: "rights_basis provided but empty." };
    }
  }
  return { ok: true };
}

export interface SourceGateDecision {
  allow_store_metadata: boolean;
  allow_publish: boolean;
  allow_model: boolean;
  allow_rag_chunk: boolean;
  allow_embed: boolean;
  blocked_reasons: string[];
}

/**
 * Evaluates the 5-way governance state machine for a `rag_sources` entry.
 * Fail-closed rules:
 * - Missing `review_status` or boolean permission flags are NEVER allowed.
 * - `revoked_at` non-null blocks publish, model, RAG chunking, and embedding immediately.
 * - `exposes_pii === true` blocks publish, model, RAG chunking, and embedding immediately.
 * - `model_ok === false` blocks model transmission, RAG chunking, and embedding (even if `use_in_rag === true`).
 * - `use_in_rag === false` blocks RAG chunking and embedding (even if `model_ok === true`).
 */
export function evaluateSourceGates(
  source: IngestSourceInput,
  existing?: RagSourceRow,
): SourceGateDecision {
  const blocked: string[] = [];

  if (existing && isNonEmptyRevokedAt(existing.revoked_at)) {
    blocked.push("EXISTING_SOURCE_REVOKED_NO_RESURRECTION");
    return {
      allow_store_metadata: false,
      allow_publish: false,
      allow_model: false,
      allow_rag_chunk: false,
      allow_embed: false,
      blocked_reasons: blocked,
    };
  }

  if (isNonEmptyRevokedAt(source.revoked_at)) {
    blocked.push("SOURCE_REVOKED");
  }

  if (source.exposes_pii === true) {
    blocked.push("SOURCE_EXPOSES_PII");
  }

  const reviewApproved = source.review_status === "approved";
  if (!reviewApproved) {
    blocked.push(
      `REVIEW_NOT_APPROVED:${String(source.review_status ?? "missing")}`,
    );
  }

  const publishTrue = isStrictTrue(source.publish_ok);
  if (!publishTrue) {
    blocked.push(`PUBLISH_NOT_ALLOWED:${String(source.publish_ok ?? "missing")}`);
  }

  const modelTrue = isStrictTrue(source.model_ok);
  if (!modelTrue) {
    blocked.push(`MODEL_NOT_ALLOWED:${String(source.model_ok ?? "missing")}`);
  }

  const ragTrue = isStrictTrue(source.use_in_rag);
  if (!ragTrue) {
    blocked.push(`RAG_NOT_ALLOWED:${String(source.use_in_rag ?? "missing")}`);
  }

  let licenseOk = true;
  if (publishTrue || modelTrue || ragTrue) {
    const lic = hasValidLicense(source.license_type, source.rights_basis);
    if (!lic.ok) {
      licenseOk = false;
      blocked.push(`LICENSE_INVALID:${lic.reason}`);
    }
  }

  const notRevoked = !isNonEmptyRevokedAt(source.revoked_at);
  const noPii = source.exposes_pii !== true;

  const allowPublish =
    notRevoked && noPii && reviewApproved && publishTrue && licenseOk;
  const allowModel = allowPublish && modelTrue;
  const allowRag = allowModel && ragTrue;

  return {
    allow_store_metadata: notRevoked && noPii && allowPublish,
    allow_publish: allowPublish,
    allow_model: allowModel,
    allow_rag_chunk: allowRag,
    allow_embed: allowRag,
    blocked_reasons: blocked,
  };
}

export interface ClaimGateDecision {
  allow_publish: boolean;
  allow_model: boolean;
  blocked_reasons: string[];
}

export function evaluateClaimGates(claim: IngestClaimInput): ClaimGateDecision {
  const blocked: string[] = [];

  if (isNonEmptyRevokedAt(claim.revoked_at)) {
    blocked.push("CLAIM_REVOKED");
  }
  if (claim.exposes_pii === true) {
    blocked.push("CLAIM_EXPOSES_PII");
  }
  if (!isValidOriginEvidencePair(claim.origin_type, claim.evidence_level)) {
    blocked.push(
      `INVALID_ORIGIN_EVIDENCE_LEVEL:${claim.origin_type}/${claim.evidence_level}`,
    );
  }
  const reviewApproved = claim.review_status === "approved";
  if (!reviewApproved) {
    blocked.push(
      `REVIEW_NOT_APPROVED:${String(claim.review_status ?? "missing")}`,
    );
  }
  const publishTrue = isStrictTrue(claim.publish_ok);
  if (!publishTrue) {
    blocked.push(`PUBLISH_NOT_ALLOWED:${String(claim.publish_ok ?? "missing")}`);
  }
  const modelTrue = isStrictTrue(claim.model_ok);
  if (!modelTrue) {
    blocked.push(`MODEL_NOT_ALLOWED:${String(claim.model_ok ?? "missing")}`);
  }

  const validOrigin = isValidOriginEvidencePair(
    claim.origin_type,
    claim.evidence_level,
  );
  const allowPublish =
    !isNonEmptyRevokedAt(claim.revoked_at) &&
    claim.exposes_pii !== true &&
    validOrigin &&
    reviewApproved &&
    publishTrue;

  return {
    allow_publish: allowPublish,
    allow_model: allowPublish && modelTrue,
    blocked_reasons: blocked,
  };
}

export function evaluateEvidenceGates(
  evidence: IngestEvidenceInput,
): ClaimGateDecision {
  const blocked: string[] = [];
  if (isNonEmptyRevokedAt(evidence.revoked_at)) {
    blocked.push("EVIDENCE_REVOKED");
  }
  const reviewApproved = evidence.review_status === "approved";
  if (!reviewApproved) {
    blocked.push(
      `REVIEW_NOT_APPROVED:${String(evidence.review_status ?? "missing")}`,
    );
  }
  const publishTrue = isStrictTrue(evidence.publish_ok);
  if (!publishTrue) {
    blocked.push(
      `PUBLISH_NOT_ALLOWED:${String(evidence.publish_ok ?? "missing")}`,
    );
  }
  const modelTrue = isStrictTrue(evidence.model_ok);
  if (!modelTrue) {
    blocked.push(`MODEL_NOT_ALLOWED:${String(evidence.model_ok ?? "missing")}`);
  }

  const allowPublish =
    !isNonEmptyRevokedAt(evidence.revoked_at) && reviewApproved && publishTrue;

  return {
    allow_publish: allowPublish,
    allow_model: allowPublish && modelTrue,
    blocked_reasons: blocked,
  };
}

/** Checks that a stored `rag_sources` row is currently eligible for chunking/embedding. */
export function isSourceRowRagEligible(source: RagSourceRow): boolean {
  return (
    source.review_status === "approved" &&
    source.publish_ok === true &&
    source.model_ok === true &&
    source.use_in_rag === true &&
    !isNonEmptyRevokedAt(source.revoked_at)
  );
}

/** Checks that a stored `rag_sources` row is currently eligible for public card display. */
export function isSourceRowPublishEligible(source: RagSourceRow): boolean {
  return (
    source.review_status === "approved" &&
    source.publish_ok === true &&
    !isNonEmptyRevokedAt(source.revoked_at)
  );
}
