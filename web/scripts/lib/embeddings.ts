import { isSourceRowRagEligible } from "./governance.ts";
import {
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS,
  type RagChunkRow,
  type RagSourceRow,
} from "./types.ts";

export interface EmbeddingProvider {
  readonly model: string;
  embed(chunk: RagChunkRow, source: RagSourceRow): Promise<number[] | null>;
}

/** Validates a 768-dim finite, non-zero embedding vector. */
export function isValidEmbeddingVector(
  values: unknown,
  expectedDimensions: number = EMBEDDING_DIMENSIONS,
): values is number[] {
  if (!Array.isArray(values) || values.length !== expectedDimensions) {
    return false;
  }
  let normSq = 0;
  for (const v of values) {
    if (typeof v !== "number" || !Number.isFinite(v)) return false;
    normSq += v * v;
  }
  return normSq > 0 && Number.isFinite(normSq);
}

/** L2-normalizes a validated embedding vector for consistent cosine similarity. */
export function normalizeEmbeddingVector(values: readonly number[]): number[] {
  let normSq = 0;
  for (const v of values) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (!Number.isFinite(norm) || norm <= 0) {
    throw new Error("Cannot normalize zero or non-finite embedding vector.");
  }
  return values.map((v) => v / norm);
}

/** Safe default provider: never makes external calls and leaves `embedding: null`. */
export class NoopEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  constructor(model: string = DEFAULT_EMBEDDING_MODEL) {
    this.model = model;
  }
  async embed(_chunk: RagChunkRow, _source: RagSourceRow): Promise<number[] | null> {
    return null;
  }
}

/**
 * Gemini 768-dim document embedding provider (`RETRIEVAL_DOCUMENT`, L2-normalized).
 * Enforces a defense-in-depth `isSourceRowRagEligible` gate BEFORE sending any text externally.
 */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    apiKey: string;
    model?: string;
    baseUrl?: string;
    fetchImpl?: typeof fetch;
  }) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error("GEMINI_API_KEY is required when embed provider is 'gemini'.");
    }
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || DEFAULT_EMBEDDING_MODEL;
    this.baseUrl =
      options.baseUrl?.trim() ||
      "https://generativelanguage.googleapis.com/v1beta";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embed(chunk: RagChunkRow, source: RagSourceRow): Promise<number[]> {
    // Defense-in-depth: never transmit content from a disallowed/revoked source.
    if (!isSourceRowRagEligible(source)) {
      throw new Error(
        `Blocked external embedding call for disallowed source '${source.source_id}'.`,
      );
    }
    if (!chunk.content || chunk.content.trim().length === 0) {
      throw new Error(
        `Refusing to embed empty content for chunk '${chunk.chunk_id}'.`,
      );
    }

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:embedContent`;
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        model: `models/${this.model}`,
        taskType: "RETRIEVAL_DOCUMENT",
        content: {
          parts: [{ text: chunk.content }],
        },
        outputDimensionality: EMBEDDING_DIMENSIONS,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(
        `Gemini embedding failed (${response.status}): ${errText.slice(0, 200)}`,
      );
    }

    const payload = (await response.json()) as {
      embedding?: { values?: unknown };
    };
    const values = payload.embedding?.values;
    if (!isValidEmbeddingVector(values, EMBEDDING_DIMENSIONS)) {
      throw new Error(
        `Expected non-zero finite ${EMBEDDING_DIMENSIONS}-dim float embedding from Gemini model '${this.model}'.`,
      );
    }

    return normalizeEmbeddingVector(values);
  }
}
