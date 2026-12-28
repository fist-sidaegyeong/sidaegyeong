"use client";

import React, { useEffect, useRef, useState } from "react";
import type {
  ChatAnswerSegment,
  ChatResponse,
  UiBadge,
} from "../../types/sidaegyeong.ts";
import type { SelectedWorldObject } from "../world/world-types.ts";

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  question?: string;
  response?: ChatResponse;
  error?: string;
  retryQuestion?: string;
}

const DEMO_QUESTIONS = [
  { label: "질문 A", text: "이 책은 누가 썼나요?" },
  { label: "질문 B", text: "1926년 이 책방에서 실제로 팔았나요?" },
] as const;

function badgeLabel(badge: UiBadge): string {
  return badge === "sidaegyeong_insight" ? "시대경 Insight" : "Gemini TMI";
}

function SegmentBlock({ segment }: { segment: ChatAnswerSegment }) {
  const isInsight = segment.ui_badge === "sidaegyeong_insight";
  return (
    <div className="chat-segment">
      <div>
        <span className={`badge-pill ${isInsight ? "insight" : "tmi"}`}>
          {badgeLabel(segment.ui_badge)}
        </span>
      </div>
      <p>{segment.text}</p>
      {segment.citations.length > 0 && (
        <div className="citation-list">
          {segment.citations.map((cit) => (
            <div key={cit.source_id} className="citation-item">
              <strong>
                {cit.archive_name}
                {cit.title ? ` · ${cit.title}` : ""}
                {cit.year_label ? ` (${cit.year_label})` : ""}
              </strong>
              <span>{cit.credit_line}</span>
              <span>
                출처 ID: <code>{cit.source_id}</code>
              </span>
              {cit.locator.url && (
                <a
                  href={cit.locator.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="citation-link"
                >
                  원문 아카이브 열기 ↗
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EntityChatDrawer({
  selected,
}: {
  selected: SelectedWorldObject;
}) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, loading]);

  // Cancel in-flight requests and reset stateless drawer history on placement change or unmount
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    requestIdRef.current += 1;
    inFlightRef.current = false;
    setTurns([]);
    setInput("");
    setLoading(false);

    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      requestIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, [selected.placement_id]);

  async function submitQuestion(rawQuestion: string, isRetry = false) {
    const question = rawQuestion.trim();
    if (!question || inFlightRef.current) return;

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
      setTurns((prev) => [...prev, { id: userTurnId, role: "user", question }]);
      setInput("");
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
          history,
        }),
      });

      if (controller.signal.aborted || reqId !== requestIdRef.current) return;

      if (res.ok) {
        const data = (await res.json()) as ChatResponse;
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setTurns((prev) => [
          ...prev,
          { id: `a_${Date.now()}_${reqId}`, role: "assistant", response: data },
        ]);
        return;
      }

      const errData = (await res.json().catch(() => null)) as
        | { detail?: string; error?: string }
        | null;
      if (controller.signal.aborted || reqId !== requestIdRef.current) return;

      const errorText =
        res.status === 403
          ? "승인 대기 중이거나 철회되어 답변할 수 없는 사료입니다."
          : res.status === 503
            ? errData?.detail ??
              "현재 AI 답변 서비스 또는 사료 DB에 연결할 수 없습니다 (HTTP 503). 잠시 후 다시 시도해 주세요."
            : errData?.detail ?? `질문 처리 실패 (HTTP ${res.status})`;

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
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    }
  }

  return (
    <div className="chat-root">
      <div className="chat-messages">
        {turns.length === 0 && (
          <div className="inspector-state-box">
            <strong>{selected.label_ko}</strong>에 대해 궁금한 점을 물어보세요.
            검증된 사료 근거는 <strong>시대경 Insight</strong>로, 직접 기록이
            없거나 일반 시대 배경은 <strong>Gemini TMI</strong>로 분리해
            답변합니다.
          </div>
        )}

        {turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="chat-bubble user">
              {turn.question}
            </div>
          ) : turn.error ? (
            <div key={turn.id} className="chat-bubble assistant">
              <span className="badge-pill neutral">오류</span>
              <p>{turn.error}</p>
              {turn.retryQuestion && (
                <div>
                  <button
                    type="button"
                    className="chat-quick-btn"
                    disabled={loading}
                    onClick={() => void submitQuestion(turn.retryQuestion!, true)}
                  >
                    같은 질문 다시 시도
                  </button>
                </div>
              )}
            </div>
          ) : turn.response ? (
            <div key={turn.id} className="chat-bubble assistant">
              {turn.response.archive_answer.map((seg, i) => (
                <SegmentBlock key={`arc_${i}`} segment={seg} />
              ))}

              {turn.response.general_context.map((seg, i) => (
                <SegmentBlock key={`gen_${i}`} segment={seg} />
              ))}

              <div className="chat-meta-line">
                <span>mode: {turn.response.mode}</span>
                <span>llm: {turn.response.llm_called ? "yes" : "no"}</span>
                {turn.response.excluded_irrelevant_sources &&
                  turn.response.excluded_irrelevant_sources.length > 0 && (
                    <span>
                      무관 출처 제외:{" "}
                      {turn.response.excluded_irrelevant_sources.length}건
                    </span>
                  )}
              </div>
            </div>
          ) : null,
        )}

        {loading && (
          <div className="chat-bubble assistant">
            <span>사료와 지식그래프를 확인하는 중…</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="chat-quick-prompts">
        {DEMO_QUESTIONS.map((q) => (
          <button
            key={q.label}
            type="button"
            className="chat-quick-btn"
            disabled={loading}
            onClick={() => void submitQuestion(q.text)}
          >
            <strong>{q.label}:</strong> {q.text}
          </button>
        ))}
      </div>

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(input);
        }}
      >
        <input
          ref={inputRef}
          type="text"
          className="chat-input"
          placeholder="이 사물에 대해 질문하세요…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") {
              e.stopPropagation();
            }
          }}
          disabled={loading}
          maxLength={1000}
        />
        <button
          type="submit"
          className="chat-send-btn"
          disabled={loading || !input.trim()}
        >
          전송
        </button>
      </form>
    </div>
  );
}
