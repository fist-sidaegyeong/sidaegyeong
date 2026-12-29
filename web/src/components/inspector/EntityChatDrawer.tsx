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
  errorKind?: "timeout" | "network" | "server" | "forbidden";
  retryQuestion?: string;
}

const CHAT_REQUEST_TIMEOUT_MS = 25_000;

const LIVE_SAMPLE_QUESTIONS = [
  "이 책은 누가 썼고, 당시 이 책방에 진열하거나 팔았나요?",
  "정확히 며칠에 나왔나요?",
] as const;

function badgeLabel(badge: UiBadge): string {
  return badge === "sidaegyeong_insight" ? "시대경 Insight" : "Gemini TMI";
}

function formatCitationBasisTag(cit: CitationRecord): string | null {
  if (cit.evidence_basis === "primary_text") return "사료 원문 발췌";
  if (cit.evidence_basis === "biblio_field") return "소장품 정보 · 서지";
  if (cit.evidence_basis === "chunk_excerpt") return "청크 요약";
  if (cit.evidence_basis === "direct_primary") return "1차 사료";
  return null;
}

function statusReasonLabel(
  reason?: ChatStatusReason,
  response?: ChatResponse,
): string | null {
  switch (reason) {
    case "grounded":
      if (response?.evidence_basis === "primary_text") {
        return "사료 원문 근거 확인";
      }
      if (
        response?.evidence_basis === "biblio_field" ||
        (response?.approved_chunks_used === 0 &&
          (response?.archive_answer.length ?? 0) > 0)
      ) {
        return "서지 근거 확인 (승인 청크 0건 · 구조화 서지 기록 사용)";
      }
      return "사료 근거 확인";
    case "uningested_data":
      return "연결 사료 준비 중";
    case "retrieval_error":
      return "사료 검색이 지연되어 검수된 기록으로 안내합니다";
    case "insufficient_direct_evidence":
      return "직접 기록 미확인";
    case "model_error":
      return "해설 생성이 지연되어 검수된 기록으로 안내합니다";
    case "model_restricted":
      return "소장처 안내에 따라 검수된 기록만 표시합니다";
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
          {segment.citations.map((cit, idx) => {
            const basisTag = formatCitationBasisTag(cit);
            return (
              <React.Fragment key={`${cit.source_id}::${cit.claim_id ?? idx}`}>
                <button
                  type="button"
                  className="hanji-cit-jump-btn"
                  data-source-id={cit.source_id}
                  onClick={() => onInspectCitation(cit)}
                  title={`${cit.archive_name} 사료 면에서 보기`}
                >
                  [{idx + 1}] {cit.archive_name}
                  {basisTag ? ` (${basisTag})` : ""}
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
            );
          })}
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
  const activeSelectionRef = useRef({
    entity_id: selected.entity_id,
    placement_id: selected.placement_id,
  });
  activeSelectionRef.current = {
    entity_id: selected.entity_id,
    placement_id: selected.placement_id,
  };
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
      const reqEntityId = selected.entity_id;
      const reqPlacementId = selected.placement_id;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      let timedOut = false;
      const timeoutTimer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, CHAT_REQUEST_TIMEOUT_MS);

      const isStaleTarget = () =>
        (!timedOut && controller.signal.aborted) ||
        reqId !== requestIdRef.current ||
        activeSelectionRef.current.entity_id !== reqEntityId ||
        activeSelectionRef.current.placement_id !== reqPlacementId;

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
        window.clearTimeout(timeoutTimer);

        if (isStaleTarget()) return;

        if (res.ok) {
          const data = (await res.json()) as ChatResponse;
          if (isStaleTarget()) return;
          if (data.entity_id && data.entity_id !== reqEntityId) return;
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
        if (isStaleTarget()) return;

        const errorKind: ChatTurn["errorKind"] =
          res.status === 403 ? "forbidden" : "server";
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
            errorKind,
            retryQuestion: res.status === 403 ? undefined : question,
          },
        ]);
      } catch {
        window.clearTimeout(timeoutTimer);
        if (isStaleTarget()) return;
        onDraftChange(question);
        setTurns((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}_${reqId}`,
            role: "assistant",
            errorKind: timedOut ? "timeout" : "network",
            error: timedOut
              ? "응답 시간이 길어지고 있습니다. 같은 질문을 다시 시도하거나 아래 검수된 안내 질문을 바로 보실 수 있습니다."
              : "네트워크 연결 오류로 응답을 받지 못했습니다.",
            retryQuestion: question,
          },
        ]);
      } finally {
        window.clearTimeout(timeoutTimer);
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
            <strong>무엇이 궁금하신가요?</strong>
            <span>
              아래 질문을 고르거나 직접 물어보세요. 확인된 사료 기록은{" "}
              <strong>시대경 Insight</strong>로, 일반적인 시대 배경은{" "}
              <strong>Gemini TMI</strong>로 나누어 안내합니다.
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
              data-mode="saved_qa"
              data-llm-called="false"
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
                <span>검수된 안내</span>
                <button
                  type="button"
                  className="hanji-inline-btn"
                  disabled={loading}
                  onClick={() => onDraftChange(turn.savedQa!.question)}
                >
                  질문 이어가기
                </button>
              </div>
            </div>
          ) : turn.error ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--assistant"
              data-mode="error"
              data-error-kind={turn.errorKind ?? "network"}
            >
              <span className="hanji-stamp hanji-stamp--neutral">
                {turn.errorKind === "timeout"
                  ? "응답 지연"
                  : turn.errorKind === "network"
                    ? "네트워크 오류"
                    : "안내"}
              </span>
              <p>{turn.error}</p>
              <div className="hanji-chat-meta" style={{ borderTop: "none", paddingTop: 0 }}>
                {turn.retryQuestion && (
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
                )}
                {recommendedQa.length > 0 && (
                  <button
                    type="button"
                    className="hanji-inline-btn hanji-inline-btn--accent"
                    disabled={loading}
                    onClick={() => showSavedRecommendedQa(recommendedQa[0])}
                  >
                    검수된 안내 보기
                  </button>
                )}
              </div>
            </div>
          ) : turn.response ? (
            <div
              key={turn.id}
              className="hanji-chat-turn hanji-chat-turn--assistant"
              data-mode={turn.response.mode}
              data-llm-called={String(turn.response.llm_called)}
              data-status-reason={turn.response.status_reason ?? ""}
              data-evidence-basis={turn.response.evidence_basis ?? ""}
              data-approved-chunks-used={String(
                turn.response.approved_chunks_used ?? 0,
              )}
              data-retrieval-scope={turn.response.retrieval_scope ?? "direct"}
              data-rejected-citations={String(
                turn.response.rejected_citations_count,
              )}
              data-excluded-sources={String(
                turn.response.excluded_irrelevant_sources?.length ?? 0,
              )}
            >
              {statusReasonLabel(turn.response.status_reason, turn.response) && (
                <div className="hanji-chat-status">
                  {statusReasonLabel(turn.response.status_reason, turn.response)}
                  {turn.response.retrieval_scope === "era_expanded"
                    ? " · 1926년 경성 전체 사료로 확장"
                    : ""}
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

              {turn.askedQuestion &&
                turn.response.retrieval_scope !== "era_expanded" && (
                  <div className="hanji-chat-meta">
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
                      1926년 경성 전체 사료에서 더 찾아보기 →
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
              관련 사료를 찾아 답변을 정리하는 중… (기다리는 동안 해설·사료
              책갈피를 보실 수 있습니다)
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
            data-qa-kind="saved"
            data-qa-id={qa.qa_id}
            disabled={loading}
            onClick={() => showSavedRecommendedQa(qa)}
          >
            {qa.question}
          </button>
        ))}

        {LIVE_SAMPLE_QUESTIONS.map((qText) => (
          <button
            key={qText}
            type="button"
            className="hanji-suggestion-btn"
            data-qa-kind="live"
            disabled={loading}
            onClick={() => void submitQuestion(qText)}
          >
            {qText}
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
