import type {
  DbRelationRow,
  GeminiChatClient,
  GroundedClaimBundle,
  MatchedRagChunk,
  StructuredLlmOutput,
} from "./chat-types.ts";

export const DEFAULT_GEMINI_CHAT_MODEL = "gemini-4-neon";
export const DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    segments: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING" },
          claim_id: { type: "STRING", nullable: true },
          source_ids: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
          kind: {
            type: "STRING",
            enum: ["archive", "general_context"],
          },
        },
        required: ["text", "source_ids", "kind"],
      },
    },
  },
  required: ["segments"],
} as const;

const SYSTEM_INSTRUCTION = `당신은 1926년 경성 단성사 네거리를 다루는 '시대경(Sidaegyeong)'의 역사 사료 해설 도우미입니다.
반드시 아래 규칙을 지키세요:
1. 제공된 [검증된 사료 사실(claims)]과 [승인된 사료 청크(chunks)]에 근거한 내용만 kind="archive"로 작성하고, 실제로 근거가 된 source_id만 source_ids에 넣으세요.
2. 제공되지 않은 source_id를 절대 지어내지 마세요.
3. 특정 장소에서의 실제 판매·진열·존재 여부는 해당 장소에 대한 직접 기록(sold_at_place 등)이 없으면 단정하지 말고, 확인되지 않았음을 명확히 밝히세요. 저자·출판 서지 정보나 전시 배치만으로 판매 사실을 추론하지 마세요.
4. 사료에 직접 없는 일반 역사 배경 설명이나 보조 맥락(TMI)은 kind="general_context"로 분리하고 source_ids는 반드시 빈 배열([])로 두세요.
5. 한국어로 간결하고 정확하게 답하세요.`;

export class GeminiRestClient implements GeminiChatClient {
  private readonly apiKey: string;
  private readonly chatModel: string;
  private readonly embeddingModel: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    apiKey: string;
    chatModel?: string;
    embeddingModel?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = options.apiKey.trim();
    this.chatModel = options.chatModel?.trim() || DEFAULT_GEMINI_CHAT_MODEL;
    this.embeddingModel =
      options.embeddingModel?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embedQuery(text: string): Promise<number[]> {
    const model = encodeURIComponent(this.embeddingModel);
    const url = `${GEMINI_API_BASE}/${model}:embedContent`;

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        content: {
          parts: [{ text }],
        },
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: 768,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(`Gemini embedContent failed (${res.status}).`);
    }

    const data = (await res.json()) as {
      embedding?: { values?: number[] };
    };
    const values = data.embedding?.values;
    if (
      !Array.isArray(values) ||
      values.length !== 768 ||
      !values.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      throw new Error("Gemini embedContent returned an invalid 768-dim embedding.");
    }
    let normSq = 0;
    for (const v of values) normSq += v * v;
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm <= 0) {
      throw new Error("Gemini embedContent returned a zero embedding vector.");
    }
    return values.map((v) => v / norm);
  }

  async generateGroundedAnswer(input: {
    question: string;
    entityId: string;
    entityLabelKo: string;
    placeId: string | null;
    sceneDate: string;
    claims: GroundedClaimBundle[];
    relations: DbRelationRow[];
    chunks: MatchedRagChunk[];
    history?: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<StructuredLlmOutput> {
    const model = encodeURIComponent(this.chatModel);
    const url = `${GEMINI_API_BASE}/${model}:generateContent`;

    const evidenceContext = {
      entity_id: input.entityId,
      entity_label_ko: input.entityLabelKo,
      place_id: input.placeId,
      scene_date: input.sceneDate,
      claims: input.claims.map((c) => ({
        claim_id: c.claim_id,
        claim_type: c.claim_type,
        statement_ko: c.statement_ko,
        evidence_level: c.evidence_level,
        source_ids: c.citations.map((cit) => cit.source_id),
      })),
      relations: input.relations.map((r) => ({
        subject_id: r.subject_id,
        predicate: r.predicate,
        object_id: r.object_id,
        origin_type: r.origin_type,
      })),
      chunks: input.chunks.map((ch) => ({
        chunk_id: ch.chunk_id,
        source_id: ch.source_id,
        claim_ids: ch.claim_ids,
        archive_name: ch.archive_name,
        content: ch.content,
      })),
    };

    // Never pass client-supplied assistant text back as grounded evidence,
    // and pack prior user questions into a single user turn so Gemini API never
    // receives invalid consecutive `role: "user"` messages.
    const priorUserQuestions = (input.history ?? [])
      .filter((turn) => turn.role === "user" && turn.content.trim().length > 0)
      .slice(-6)
      .map((turn, idx) => `${idx + 1}. ${turn.content.trim()}`);

    const historySection =
      priorUserQuestions.length > 0
        ? `[이전 질문 맥락]\n${priorUserQuestions.join("\n")}\n\n`
        : "";

    const contents: Array<{
      role: "user" | "model";
      parts: Array<{ text: string }>;
    }> = [
      {
        role: "user",
        parts: [
          {
            text:
              `[근거 사료 데이터]\n${JSON.stringify(evidenceContext, null, 2)}\n\n` +
              historySection +
              `[사용자 질문]\n${input.question}`,
          },
        ],
      },
    ];

    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents,
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(`Gemini generateContent failed (${res.status}).`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("Gemini generateContent returned empty content.");
    }

    const parsed = JSON.parse(rawText) as StructuredLlmOutput;
    if (!parsed || !Array.isArray(parsed.segments)) {
      throw new Error("Gemini generateContent returned malformed JSON.");
    }
    return parsed;
  }
}
