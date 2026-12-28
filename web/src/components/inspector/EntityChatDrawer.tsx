"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatAnswerSegment,
  ChatResponse,
  ChatStatusReason,
  CitationRecord,
  CuratedQaItem,
  EntityCardResponse,
  RetrievalScope,
  UiBadge,
} from "../../types/sidaegyeong.ts";
import type { SelectedWorldObject } from "../world/world-types.ts";

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  question?: string;
  askedQuestion?: string;
  response?: ChatResponse;
  savedQa?: CuratedQaItem;
  error?: string;
  retryQuestion?: string;
}

const LIVE_SAMPLE_QUESTIONS = [
  { label: "실시간 검색", text: "이 책은 언제 나왔어?" },
  { label: "후속 검증", text: "그럼 여기서 실제로 팔았어?" },
] as const;

function badgeLabel(badge: UiBadge): string {
  return badge === "sidaegyeong_insight" ? "시대경 Insight" : "Gemini TMI";
}

function statusReasonLabel(reason?: ChatStatusReason): string | null {
  switch (reason) {
    case "grounded":
      return "실시간 검색 · 인용 검증";
    case "uningested_data":
      return "자료 미적재 (승인 청크 없음)";
    case "retrieval_error":
      return "검색 장애 (저장 카드 폴백)";
    case "insufficient_direct_evidence":
      return "직접 증거 부족";
    case "model_error":
      return "모델 장애 (저장 카드 폴백)";
    case "model_restricted":
      return "카드 열람 전용 (model_ok=false)";
    default:
      return null;
  }
}

function SegmentBlock({
  segment,
  onInspectCitation,
}: {
  segment: ChatAnswerSegment;
  onInspectCitation: (citation: CitationRecord) => void;
}) {
  const isInsight = segment.ui_badge === "sidaegyeong_insight";
  return (
    <div className="hanji-chat-segment">
      <div>
        <span
          className={`hanji-stamp ${isInsight ? "hanji-stamp--insight" : "hanji-stamp--tmi"}`}
        >
          {badgeLabel(segment.ui_badge)}
        </span>
      </div>
      <p>{segment.text}</p>
      {segment.citations.length > 0 && (
        <div className="hanji-chat-cit-bar">
          {segment.citations.map((cit, idx) => (
            <React.Fragment key={cit.source_id}>
              <button
                type="button"
                className="hanji-cit-jump-btn"
                onClick={() => onInspectCitation(cit)}
                title={`${cit.archive_name} (${cit.source_id}) 사료 면에서 보기`}
              >
                [{idx + 1}] {cit.archive_name}
                {cit.title ? ` · ${cit.title}` : ""} 보기
              </button>
              {cit.locator.url && (
                <a
                  href={cit.locator.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hanji-archive-link"
                  style={{ alignSelf: "center" }}
                >
                  원문 ↗
                </a>
              )}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

export function EntityChatDrawer({
  selected,
  card,
  draft,
  onDraftChange,
  isActiveTab,
  pendingSubmission,
  onPendingSubmissionConsumed,
  onJumpToCitation,
  savedScrollTopRef,
}: {
  selected: SelectedWorldObject;
  card: EntityCardResponse;
  draft: string;
  onDraftChange: (value: string) => void;
  isActiveTab: boolean;
  pendingSubmission: { id: number; question: string } | null;
  onPendingSubmissionConsumed: () => void;
  onJumpToCitation: (citation: CitationRecord) => void;
  savedScrollTopRef: React.MutableRefObject<number | null>;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [loading, setLoading] = useState(false);

  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const consumedSubmissionIdRef = useRef<number | null>(null);
  const restoringScrollRef = useRef(false);

  // Restore exact scroll position when returning from Sources (`사료`) to Chat (`질문`)
  useEffect(() => {
    if (!isActiveTab) return;
    if (
      savedScrollTopRef.current !== null &&
      messagesContainerRef.current
    ) {
      restoringScrollRef.current = true;
      const targetTop = savedScrollTopRef.current;
      savedScrollTopRef.current = null;
      requestAnimationFrame(() => {
        if (messagesContainerRef.current) {
          messagesContainerRef.current.scrollTop = targetTop;
        }
        restoringScrollRef.current = false;
      });
    }
  }, [isActiveTab, savedScrollTopRef]);

  useEffect(() => {
    if (!isActiveTab || restoringScrollRef.current) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, loading, isActiveTab]);

  // Cancel in-flight requests and reset stateless drawer history on placement/entity change or unmount
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    requestIdRef.current += 1;
    inFlightRef.current = false;
    consumedSubmissionIdRef.current = null;
    setTurns([]);
    setLoading(false);

    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      requestIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, [selected.entity_id, selected.placement_id]);

  /**
   * Clicking a verified recommended Q&A renders the stored answer immediately with 0 LLM / 0 network calls.
   */
  function showSavedRecommendedQa(qa: CuratedQaItem) {
    if (loading) return;
    const now = Date.now();
    setTurns((prev) => [
      ...prev,
      { id: `u_qa_${now}`, role: "user", question: qa.question },
      {
        id: `a_qa_${now}`,
        role: "assistant",
        askedQuestion: qa.question,
        savedQa: qa,
      },
    ]);
  }

  const submitQuestion = useCallback(
    async (
      rawQuestion: string,
      options?: { isRetry?: boolean; scope?: RetrievalScope },
    ) => {
      const question = rawQuestion.trim();
      if (!question || inFlightRef.current) return;

      const isRetry = options?.isRetry ?? false;
      const scope: RetrievalScope = options?.scope ?? "direct";

      inFlightRef.current = true;
      const reqId = ++requestIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Send only user turns in history (aligned with server-side anti-injection guard)
      const history = turns
        .filter((t) => t.role === "user" && t.question)
        .slice(-6)
        .map((t) => ({ role: "user" as const, content: t.question! }));

      if (!isRetry) {
        const userTurnId = `u_${Date.now()}_${reqId}`;
        setTurns((prev) => [
          ...prev,
          {
            id: userTurnId,
            role: "user",
            question:
              scope === "era_expanded"
                ? `[시대·지역 확장 검색] ${question}`
                : question,
          },
        ]);
        onDraftChange("");
      }
      setLoading(true);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          signal: controller.signal,
          body: JSON.stringify({
            entity_id: selected.entity_id,
            placement_id: selected.placement_id,
            place_id: selected.place_id,
            scene_date: selected.scene_date,
            question,
            retrieval_scope: scope,
            history,
          }),
        });

        if (controller.signal.aborted || reqId !== requestIdRef.current) return;

        if (res.ok) {
          const data = (await res.json()) as ChatResponse;
          if (controller.signal.aborted || reqId !== requestIdRef.current)
            return;
          setTurns((prev) => [
            ...prev,
            {
              id: `a_${Date.now()}_${reqId}`,
              role: "assistant",
              askedQuestion: question,
              response: data,
            },
          ]);
          return;
        }

        const errData = (await res.json().catch(() => null)) as {
          detail?: string;
          error?: string;
        } | null;
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;

        const errorText =
          res.status === 403
            ? "승인 대기 중이거나 철회되어 답변할 수 없는 사료입니다."
            : res.status === 503
              ? errData?.detail ??
                "현재 AI 답변 서비스 또는 사료 DB에 연결할 수 없습니다 (HTTP 503). 잠시 후 다시 시도해 주세요."
              : errData?.detail ?? `질문 처리 실패 (HTTP ${res.status})`;

        // Preserve user's input draft on failure so retry/edit never loses text
        onDraftChange(question);
        setTurns((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}_${reqId}`,
            role: "assistant",
            error: errorText,
            retryQuestion: res.status === 403 ? undefined : question,
          },
        ]);
      } catch {
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        onDraftChange(question);
        setTurns((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}_${reqId}`,
            role: "assistant",
            error: "네트워크 오류로 응답을 받지 못했습니다.",
            retryQuestion: question,
          },
        ]);
      } finally {
        if (reqId === requestIdRef.current) {
          inFlightRef.current = false;
          setLoading(false);
          if (isActiveTab) {
            setTimeout(() => inputRef.current?.focus(), 0);
          }
        }
      }
    },
    [
      turns,
      onDraftChange,
      selected.entity_id,
      selected.placement_id,
      selected.place_id,
      selected.scene_date,
      isActiveTab,
    ],
  );

  // Trigger single submission handed off from Overview (`해설`) bottom input
  useEffect(() => {
    if (!pendingSubmission) return;
    if (consumedSubmissionIdRef.current === pendingSubmission.id) return;
    consumedSubmissionIdRef.current = pendingSubmission.id;
    onPendingSubmissionConsumed();
    void submitQuestion(pendingSubmission.question);
  }, [pendingSubmission, onPendingSubmissionConsumed, submitQuestion]);

  const handleInspectCitation = useCallback(
    (citation: CitationRecord) => {
      if (messagesContainerRef.current) {
        savedScrollTopRef.current = messagesContainerRef.current.scrollTop;
      }
      onJumpToCitation(citation);
    },
    [onJumpToCitation, savedScrollTopRef],
  );

  const recommendedQa = card.recommended_qa ?? [];

  return (
    <div className="hanji-chat-root">
      <div ref={messagesContainerRef} className="hanji-chat-messages">
        {turns.length === 0 && (
          <div className="hanji-state-note">
            <strong>{card.label_ko} · 실시간 사료 질문</strong>
            <span>
              추천 질문은 저장된 검수 답변을 즉시 표시(LLM 0회)하며, 직접 입력한
              질문은 사료·장소·관계를 먼저 검색한 뒤{" "}
              <strong>시대경 Insight</strong>와 <strong>Gemini TMI</strong>로
              분리해 답변합니다.
            </span>
          </div>
        )}

        {turns.map((turn) =>
          turn.role === "user" ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--user"
            >
              {turn.question}
            </div>
          ) : turn.savedQa ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--assistant"
            >
              <SegmentBlock
                segment={{
                  text: turn.savedQa.answer_ko,
                  claim_id: null,
                  evidence_level: turn.savedQa.evidence_level,
                  ui_badge: turn.savedQa.ui_badge,
                  citations: turn.savedQa.citations,
                }}
                onInspectCitation={handleInspectCitation}
              />
              <div className="hanji-chat-meta">
                <span>저장 검수 답변 · LLM 0회</span>
                <button
                  type="button"
                  className="hanji-inline-btn"
                  disabled={loading}
                  onClick={() => onDraftChange(turn.savedQa!.question)}
                >
                  문장 고쳐서 묻기
                </button>
              </div>
            </div>
          ) : turn.error ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--assistant"
            >
              <span className="hanji-stamp hanji-stamp--neutral">오류</span>
              <p>{turn.error}</p>
              {turn.retryQuestion && (
                <div>
                  <button
                    type="button"
                    className="hanji-inline-btn"
                    disabled={loading}
                    onClick={() =>
                      void submitQuestion(turn.retryQuestion!, {
                        isRetry: true,
                      })
                    }
                  >
                    같은 질문 다시 시도
                  </button>
                </div>
              )}
            </div>
          ) : turn.response ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--assistant"
            >
              {statusReasonLabel(turn.response.status_reason) && (
                <div className="hanji-chat-status">
                  {statusReasonLabel(turn.response.status_reason)}
                  {turn.response.retrieval_scope === "era_expanded"
                    ? " · 경로 A(시대 확장)"
                    : " · 경로 B(사물·장소 직접)"}
                </div>
              )}

              {turn.response.archive_answer.map((seg, i) => (
                <SegmentBlock
                  key={`arc_${i}`}
                  segment={seg}
                  onInspectCitation={handleInspectCitation}
                />
              ))}

              {turn.response.general_context.map((seg, i) => (
                <SegmentBlock
                  key={`gen_${i}`}
                  segment={seg}
                  onInspectCitation={handleInspectCitation}
                />
              ))}

              <div className="hanji-chat-meta">
                <span>mode: {turn.response.mode}</span>
                <span>llm: {turn.response.llm_called ? "yes" : "no"}</span>
                {turn.response.rejected_citations_count > 0 && (
                  <span>
                    미검증 인용 차단: {turn.response.rejected_citations_count}건
                  </span>
                )}
                {turn.response.excluded_irrelevant_sources &&
                  turn.response.excluded_irrelevant_sources.length > 0 && (
                    <span>
                      무관 출처 제외:{" "}
                      {turn.response.excluded_irrelevant_sources.length}건
                    </span>
                  )}
              </div>

              {turn.askedQuestion &&
                turn.response.retrieval_scope !== "era_expanded" && (
                  <div>
                    <button
                      type="button"
                      className="hanji-inline-btn"
                      disabled={loading}
                      onClick={() =>
                        void submitQuestion(turn.askedQuestion!, {
                          scope: "era_expanded",
                        })
                      }
                    >
                      같은 시대·지역 확장 검색 (경로 A)로 다시 찾기 →
                    </button>
                  </div>
                )}
            </div>
          ) : null,
        )}

        {loading && (
          <div
            className="hanji-chat-turn hanji-chat-turn--assistant"
            role="status"
          >
            <span>
              사료와 지식그래프를 검색해 답변을 검증하는 중… (기다리는 동안
              해설·사료 책갈피를 보실 수 있습니다)
            </span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="hanji-chat-suggestions">
        {recommendedQa.map((qa) => (
          <button
            key={qa.qa_id}
            type="button"
            className="hanji-suggestion-btn hanji-suggestion-btn--saved"
            disabled={loading}
            onClick={() => showSavedRecommendedQa(qa)}
          >
            <strong>추천(0 LLM):</strong> {qa.question}
          </button>
        ))}

        {LIVE_SAMPLE_QUESTIONS.map((q) => (
          <button
            key={q.text}
            type="button"
            className="hanji-suggestion-btn"
            disabled={loading}
            onClick={() => void submitQuestion(q.text)}
          >
            <strong>{q.label}:</strong> {q.text}
          </button>
        ))}
      </div>

      <form
        className="hanji-chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (composingRef.current) return;
          void submitQuestion(draft);
        }}
      >
        <div className="hanji-ask-form">
          <input
            ref={inputRef}
            type="text"
            className="hanji-ask-input"
            placeholder="직접 질문을 입력하세요… (예: 이 책은 언제 나왔어?)"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") {
                e.stopPropagation();
              }
              if (
                e.key === "Enter" &&
                (composingRef.current ||
                  e.nativeEvent.isComposing ||
                  e.keyCode === 229)
              ) {
                e.preventDefault();
              }
            }}
            disabled={loading}
            maxLength={1000}
          />
          <button
            type="submit"
            className="hanji-ask-submit"
            disabled={loading || !draft.trim()}
          >
            보내기
          </button>
        </div>
      </form>
    </div>
  );
}
