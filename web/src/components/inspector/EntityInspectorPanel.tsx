"use client";

import React, { useEffect, useState } from "react";
import { PILOT_BOOK_CARD_FIXTURE } from "../../fixtures/item-book-nim.ts";
import type { EntityCardResponse } from "../../types/sidaegyeong.ts";
import type { SelectedWorldObject } from "../world/world-types.ts";
import { EntityChatDrawer } from "./EntityChatDrawer.tsx";
import "./inspector.css";

interface EntityInspectorPanelProps {
  selected: SelectedWorldObject | null;
  onClose: () => void;
}

export function EntityInspectorPanel({
  selected,
  onClose,
}: EntityInspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<"card" | "chat">("card");
  const [card, setCard] = useState<EntityCardResponse | null>(null);
  const [status, setStatus] = useState<
    "idle" | "loading" | "live" | "preview" | "forbidden" | "error"
  >("idle");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  useEffect(() => {
    if (!selected) {
      setCard(null);
      setStatus("idle");
      return;
    }

    let cancelled = false;
    setActiveTab("card");
    setStatus("loading");
    setErrorDetail(null);

    async function loadCard(target: SelectedWorldObject) {
      const qs = new URLSearchParams();
      if (target.placement_id) qs.set("placement_id", target.placement_id);
      if (target.place_id) qs.set("place_id", target.place_id);
      if (target.scene_date) qs.set("scene_date", target.scene_date);

      try {
        const res = await fetch(
          `/api/entities/${encodeURIComponent(target.entity_id)}?${qs.toString()}`,
          { cache: "no-store" },
        );
        if (cancelled) return;

        if (res.ok) {
          const data = (await res.json()) as EntityCardResponse;
          setCard(data);
          setStatus("live");
          return;
        }

        if (res.status === 403) {
          setCard(null);
          setStatus("forbidden");
          return;
        }

        if (res.status === 503 && target.entity_id === "item_book_nim") {
          setCard(PILOT_BOOK_CARD_FIXTURE);
          setStatus("preview");
          return;
        }

        const errData = (await res.json().catch(() => null)) as
          | { detail?: string }
          | null;
        setCard(null);
        setErrorDetail(errData?.detail ?? `카드 로드 실패 (HTTP ${res.status})`);
        setStatus("error");
      } catch {
        if (cancelled) return;
        if (target.entity_id === "item_book_nim") {
          setCard(PILOT_BOOK_CARD_FIXTURE);
          setStatus("preview");
        } else {
          setErrorDetail("네트워크 오류로 사료 카드를 불러오지 못했습니다.");
          setStatus("error");
        }
      }
    }

    void loadCard(selected);
    return () => {
      cancelled = true;
    };
  }, [selected]);

  if (!selected) {
    return (
      <div className="world-empty-panel">
        <h2>사물을 클릭해 탐색하세요</h2>
        <p>
          3D 공간의 책(표지·책등·페이지 어느 부분이든)을 클릭하면{" "}
          <strong>AI 호출 없이</strong> 저장된 사료 카드와 1차 사료 출처를 먼저
          불러옵니다.
        </p>
      </div>
    );
  }

  return (
    <div className="inspector-root">
      <div className="inspector-header">
        <div className="inspector-header-top">
          <div>
            <span className="world-tag">
              {selected.place_id ?? "public_street"} · {selected.scene_date}
            </span>
            <h2 className="inspector-title">
              {card?.label_ko ?? selected.label_ko}
            </h2>
          </div>
          <button
            type="button"
            className="world-close-btn"
            onClick={onClose}
            aria-label="패널 닫기"
          >
            ✕
          </button>
        </div>

        <div className="inspector-submeta">
          <span>
            <code>{selected.entity_id}</code>
          </span>
          <span>
            클릭 노드: <code>{selected.clicked_node_name}</code>
          </span>
          {status === "preview" && (
            <span className="badge-pill neutral">오프라인 파일럿 카드</span>
          )}
        </div>

        <div className="inspector-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "card"}
            className={`inspector-tab ${activeTab === "card" ? "active" : ""}`}
            onClick={() => setActiveTab("card")}
          >
            사료 카드 (0 LLM)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "chat"}
            className={`inspector-tab ${activeTab === "chat" ? "active" : ""}`}
            onClick={() => setActiveTab("chat")}
          >
            AI 질문하기
          </button>
        </div>
      </div>

      {activeTab === "chat" ? (
        <EntityChatDrawer selected={selected} />
      ) : (
        <div className="inspector-body">
          {status === "loading" && (
            <div className="inspector-state-box">
              저장된 사료 카드와 출처를 불러오는 중…
            </div>
          )}

          {status === "forbidden" && (
            <div className="inspector-state-box">
              승인 대기 중이거나 회수(revoked)되어 공개할 수 없는 사료입니다.
            </div>
          )}

          {status === "error" && (
            <div className="inspector-state-box">
              {errorDetail ?? "사료 카드를 불러오지 못했습니다."}
            </div>
          )}

          {(status === "live" || status === "preview") && card && (
            <>
              <section className="inspector-section">
                <h3 className="inspector-section-title">검증된 사료 사실</h3>
                {card.facts.length === 0 ? (
                  <div className="inspector-state-box">
                    등록된 1차 사료 사실이 아직 없습니다.
                  </div>
                ) : (
                  card.facts.map((fact) => (
                    <article key={fact.claim_id} className="fact-card">
                      <div>
                        <span className="badge-pill insight">시대경 Insight</span>
                      </div>
                      <p className="fact-statement">{fact.statement_ko}</p>
                      <div className="citation-list">
                        {fact.citations.map((cit) => (
                          <div key={cit.source_id} className="citation-item">
                            <strong>
                              {cit.archive_name}
                              {cit.title ? ` · ${cit.title}` : ""}
                              {cit.year_label ? ` (${cit.year_label})` : ""}
                            </strong>
                            <span>{cit.credit_line}</span>
                            <span>
                              출처 ID: <code>{cit.source_id}</code>
                              {cit.locator.field ? ` · 항목: ${cit.locator.field}` : ""}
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
                    </article>
                  ))
                )}
              </section>

              {card.curated_notes.length > 0 && (
                <section className="inspector-section">
                  <h3 className="inspector-section-title">전시 연출 · 해설 메모</h3>
                  {card.curated_notes.map((note, idx) => (
                    <article key={idx} className="note-card">
                      <div>
                        <span className="badge-pill insight">
                          시대경 Insight · 전시 맥락
                        </span>
                      </div>
                      <p className="fact-statement">{note.statement_ko}</p>
                    </article>
                  ))}
                </section>
              )}

              <button
                type="button"
                className="inspector-cta-chat"
                onClick={() => setActiveTab("chat")}
              >
                이 사물에 대해 AI에게 질문하기 →
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
