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
 * Gemini 768-dim embedding provider (used ONLY when explicitly enabled via CLI flag + API key).
 * Enforces a defense-in-depth `isSourceRowRagEligible` gate BEFORE sending any text externally.
 */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: { apiKey: string; model?: string; baseUrl?: string }) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new Error("GEMINI_API_KEY is required when embed provider is 'gemini'.");
    }
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || DEFAULT_EMBEDDING_MODEL;
    this.baseUrl =
      options.baseUrl?.trim() ||
      "https://generativelanguage.googleapis.com/v1beta";
  }

  async embed(chunk: RagChunkRow, source: RagSourceRow): Promise<number[]> {
    // Defense-in-depth: never transmit content from a disallowed/revoked source.
    if (!isSourceRowRagEligible(source)) {
      throw new Error(
        `Blocked external embedding call for disallowed source '${source.source_id}'.`,
      );
    }

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:embedContent`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        model: `models/${this.model}`,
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
    if (
      !Array.isArray(values) ||
      values.length !== EMBEDDING_DIMENSIONS ||
      !values.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      throw new Error(
        `Expected ${EMBEDDING_DIMENSIONS}-dim float embedding from Gemini model '${this.model}'.`,
      );
    }

    return values as number[];
  }
}
