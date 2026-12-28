import { createHash } from "node:crypto";
import { isSourceRowRagEligible } from "./governance.ts";
import {
  isValidChunkId,
  isValidEntityId,
  isValidSourceId,
  normalizePageNumber,
  normalizePartNumber,
  sanitizeZoneToken,
} from "./validators.ts";
import type {
  ChunkType,
  IngestSourceRegionInput,
  RagChunkRow,
  RagSourceRow,
} from "./types.ts";

export interface ChunkerOptions {
  maxChars?: number;
  overlapChars?: number;
  embeddingModel?: string;
}

export const DEFAULT_MAX_CHUNK_CHARS = 900;
export const DEFAULT_OVERLAP_CHARS = 100;

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Computes a deterministic content digest over all regions of a source. */
export function computeSourceContentSha256(
  regions: readonly IngestSourceRegionInput[],
): string {
  const canonical = regions
    .map((r) => ({
      page: r.page,
      zone: sanitizeZoneToken(r.zone),
      content: normalizeText(r.content),
    }))
    .sort((a, b) => a.page - b.page || a.zone.localeCompare(b.zone));
  return sha256Hex(JSON.stringify(canonical));
}

export function buildChunkId(
  sourceId: string,
  page: number,
  zone: string,
  part: number,
): string {
  if (!isValidSourceId(sourceId)) {
    throw new Error(`Invalid source_id for chunk ID: '${sourceId}'`);
  }
  const pageToken = normalizePageNumber(page);
  const zoneToken = sanitizeZoneToken(zone);
  const partToken = normalizePartNumber(part);
  const chunkId = `chk_${sourceId}_p${pageToken}_${zoneToken}_${partToken}`;
  if (!isValidChunkId(chunkId)) {
    throw new Error(`Generated invalid chunk_id: '${chunkId}'`);
  }
  return chunkId;
}

interface TextSlice {
  text: string;
  char_start: number;
  char_end: number;
}

/**
 * Splits a single region's text into deterministic slices respecting paragraph/sentence boundaries.
 * Never merges across different pages, zones, or sources.
 */
function splitRegionText(
  text: string,
  maxChars: number,
  overlapChars: number,
): TextSlice[] {
  if (text.length === 0) return [];
  if (text.length <= maxChars) {
    return [{ text, char_start: 0, char_end: text.length }];
  }

  const slices: TextSlice[] = [];
  const safeOverlap = Math.min(Math.max(0, overlapChars), Math.floor(maxChars / 3));
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);

    if (end < text.length) {
      const window = text.slice(start, end);
      const paragraphBreak = window.lastIndexOf("\n\n");
      const sentenceBreak = Math.max(
        window.lastIndexOf(". "),
        window.lastIndexOf(".\n"),
        window.lastIndexOf("。"),
        window.lastIndexOf("! "),
        window.lastIndexOf("? "),
      );
      const lineBreak = window.lastIndexOf("\n");
      const minAcceptable = Math.floor(maxChars * 0.4);

      if (paragraphBreak >= minAcceptable) {
        end = start + paragraphBreak;
      } else if (sentenceBreak >= minAcceptable) {
        end = start + sentenceBreak + 1;
      } else if (lineBreak >= minAcceptable) {
        end = start + lineBreak;
      }
    }

    const sliceRaw = text.slice(start, end);
    const leadingTrim = sliceRaw.length - sliceRaw.trimStart().length;
    const trimmed = sliceRaw.trim();
    if (trimmed.length > 0) {
      const actualStart = start + leadingTrim;
      const actualEnd = actualStart + trimmed.length;
      slices.push({
        text: trimmed,
        char_start: actualStart,
        char_end: actualEnd,
      });
    }

    if (end >= text.length) break;
    const nextStart = end - safeOverlap;
    start = nextStart > start ? nextStart : end;
  }

  return slices;
}

/**
 * Generates deterministic per-source RAG chunks (`chk_<source_id>_p<page>_<zone>_<part>`).
 * Refuses to produce any chunk unless `source` passes ALL 5 governance gates:
 * `approved && publish_ok && model_ok && use_in_rag && revoked_at == null`.
 */
export function chunkApprovedSource(
  source: RagSourceRow,
  regions: readonly IngestSourceRegionInput[],
  options: ChunkerOptions = {},
): RagChunkRow[] {
  if (!isSourceRowRagEligible(source)) {
    throw new Error(
      `Refusing to chunk non-RAG-eligible source '${source.source_id}'.`,
    );
  }

  const maxChars = options.maxChars ?? DEFAULT_MAX_CHUNK_CHARS;
  const overlapChars = options.overlapChars ?? DEFAULT_OVERLAP_CHARS;
  const embeddingModel = options.embeddingModel ?? "text-embedding-004";

  if (!Number.isInteger(maxChars) || maxChars < 50) {
    throw new Error(`maxChars must be an integer >= 50 (got ${maxChars}).`);
  }

  const sortedRegions = [...regions].sort(
    (a, b) =>
      a.page - b.page ||
      sanitizeZoneToken(a.zone).localeCompare(sanitizeZoneToken(b.zone)),
  );

  const chunks: RagChunkRow[] = [];
  const seenIds = new Set<string>();

  for (const region of sortedRegions) {
    const normalized = normalizeText(region.content);
    if (!normalized) continue;

    const zoneToken = sanitizeZoneToken(region.zone);
    const slices = splitRegionText(normalized, maxChars, overlapChars);
    const chunkType: ChunkType =
      region.chunk_type ??
      (source.asset_type === "biblio" ? "biblio_caption" : "primary_text");

    const entityIds = Array.from(
      new Set((region.entity_ids ?? []).filter((id) => isValidEntityId(id))),
    ).sort();
    const claimIds = Array.from(
      new Set((region.claim_ids ?? []).filter((id) => id.trim().length > 0)),
    ).sort();

    for (let idx = 0; idx < slices.length; idx++) {
      const part = idx + 1;
      const chunkId = buildChunkId(source.source_id, region.page, zoneToken, part);
      if (seenIds.has(chunkId)) {
        throw new Error(
          `Duplicate chunk_id '${chunkId}' detected within source '${source.source_id}'.`,
        );
      }
      seenIds.add(chunkId);

      const slice = slices[idx];
      chunks.push({
        chunk_id: chunkId,
        source_id: source.source_id,
        entity_ids: entityIds,
        claim_ids: claimIds,
        chunk_type: chunkType,
        content: slice.text,
        content_sha256: sha256Hex(slice.text),
        locator_json: {
          page: region.page,
          zone: zoneToken,
          part,
          char_start: slice.char_start,
          char_end: slice.char_end,
          ...(region.field ? { field: region.field } : {}),
          ...(region.url ?? source.public_url
            ? { url: region.url ?? source.public_url ?? undefined }
            : {}),
        },
        embedding: null,
        embedding_model: embeddingModel,
        is_active: true,
      });
    }
  }

  return chunks;
}
