"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  CitationRecord,
  EntityCardResponse,
  PublicMediaRecord,
} from "../../types/sidaegyeong.ts";
import type { SelectedWorldObject } from "../world/world-types.ts";
import { EntityChatDrawer } from "./EntityChatDrawer.tsx";
import "./inspector.css";

interface EntityInspectorPanelProps {
  selected: SelectedWorldObject | null;
  onClose: () => void;
}

function formatRelationPredicate(predicate: string): string {
  switch (predicate) {
    case "authored_by":
      return "저자";
    case "published_by":
      return "발행처";
    case "located_in":
      return "소재지";
    case "related_to":
      return "관련";
    default:
      return predicate;
  }
}

export function EntityInspectorPanel({
  selected,
  onClose,
}: EntityInspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<"card" | "chat">("card");
  const [card, setCard] = useState<EntityCardResponse | null>(null);
  const [status, setStatus] = useState<
    "idle" | "loading" | "live" | "not_found" | "forbidden" | "error"
  >("idle");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [lightboxMedia, setLightboxMedia] = useState<PublicMediaRecord | null>(
    null,
  );
  const [failedMediaIds, setFailedMediaIds] = useState<Record<string, boolean>>(
    {},
  );
  const [openQaId, setOpenQaId] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState("");

  const requestIdRef = useRef(0);

  // Escape closes lightbox first, then panel.
  useEffect(() => {
    if (!selected) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (lightboxMedia) {
        e.stopPropagation();
        setLightboxMedia(null);
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selected, lightboxMedia]);

  useEffect(() => {
    if (!selected) {
      requestIdRef.current += 1;
      setCard(null);
      setStatus("idle");
      setErrorDetail(null);
      setLightboxMedia(null);
      setFailedMediaIds({});
      setOpenQaId(null);
      setChatDraft("");
      return;
    }

    const controller = new AbortController();
    const reqId = ++requestIdRef.current;

    setActiveTab("card");
    setCard(null);
    setStatus("loading");
    setErrorDetail(null);
    setLightboxMedia(null);
    setFailedMediaIds({});
    setOpenQaId(null);
    setChatDraft("");

    async function loadCard(target: SelectedWorldObject) {
      const qs = new URLSearchParams();
      if (target.placement_id) qs.set("placement_id", target.placement_id);
      if (target.place_id) qs.set("place_id", target.place_id);
      if (target.scene_date) qs.set("scene_date", target.scene_date);

      try {
        const res = await fetch(
          `/api/entities/${encodeURIComponent(target.entity_id)}?${qs.toString()}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;

        if (res.ok) {
          const data = (await res.json()) as EntityCardResponse;
          if (controller.signal.aborted || reqId !== requestIdRef.current) return;
          setCard(data);
          setStatus("live");
          return;
        }

        if (res.status === 403) {
          setCard(null);
          setStatus("forbidden");
          return;
        }

        if (res.status === 404) {
          setCard(null);
          setStatus("not_found");
          return;
        }

        const errData = (await res.json().catch(() => null)) as
          | { detail?: string }
          | null;
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setCard(null);
        setErrorDetail(
          errData?.detail ??
            (res.status === 503
              ? "사료 DB에 연결할 수 없어 카드를 불러오지 못했습니다 (HTTP 503)."
              : `카드 로드 실패 (HTTP ${res.status})`),
        );
        setStatus("error");
      } catch {
        if (controller.signal.aborted || reqId !== requestIdRef.current) return;
        setCard(null);
        setErrorDetail("네트워크 오류로 사료 카드를 불러오지 못했습니다.");
        setStatus("error");
      }
    }

    void loadCard(selected);
    return () => {
      controller.abort();
    };
  }, [selected, retryNonce]);

  const allCitations = useMemo<CitationRecord[]>(() => {
    if (!card) return [];
    const seen = new Set<string>();
    const list: CitationRecord[] = [];
    for (const fact of card.facts) {
      for (const cit of fact.citations) {
        if (!seen.has(cit.source_id)) {
          seen.add(cit.source_id);
          list.push(cit);
        }
      }
    }
    return list;
  }, [card]);

  if (!selected) {
    return null;
  }

  const imageMedia = (card?.media ?? []).filter(
    (m) => m.media_type === "photo" || m.media_type === "map",
  );
  const firstArchiveUrl = allCitations.find((c) => c.locator.url)?.locator.url;
  const chatDisabled =
    status === "forbidden" || status === "not_found" || status === "loading";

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
            aria-label="모달 닫기"
          >
            ✕
          </button>
        </div>

        <div className="inspector-submeta">
          <span>
            <code>{selected.entity_id}</code>
          </span>
          <span>
            배치: <code>{selected.placement_id}</code>
          </span>
          <span>
            클릭 노드: <code>{selected.clicked_node_name}</code>
          </span>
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
            disabled={chatDisabled}
            onClick={() => setActiveTab("chat")}
          >
            AI 질문하기
          </button>
        </div>
      </div>

      {/* Keep ChatDrawer mounted while live so tab switches preserve draft & turns,
          while keying on placement_id guarantees clean reset on item switch. */}
      {status === "live" && card && (
        <div
          className={`inspector-tab-pane ${activeTab === "chat" ? "is-active" : "is-hidden"}`}
          aria-hidden={activeTab !== "chat"}
        >
          <EntityChatDrawer
            key={`${selected.entity_id}::${selected.placement_id}`}
            selected={selected}
            card={card}
            draft={chatDraft}
            onDraftChange={setChatDraft}
          />
        </div>
      )}

      <div
        className={`inspector-body ${activeTab === "card" || status !== "live" ? "is-active" : "is-hidden"}`}
        aria-hidden={activeTab !== "card" && status === "live"}
      >
        {status === "loading" && (
          <div className="inspector-state-box">
            저장된 사료 카드와 출처를 불러오는 중…
          </div>
        )}

        {status === "forbidden" && (
          <div className="inspector-state-box">
            승인 대기 중이거나 철회(revoked)되어 공개할 수 없는 사료입니다.
          </div>
        )}

        {status === "not_found" && (
          <div className="inspector-state-box">
            <strong>사료 미연결 사물 (서비스 DB 미등록)</strong>
            <p style={{ marginTop: "0.4rem" }}>
              이 3D 사물(<code>{selected.entity_id}</code> / 배치{" "}
              <code>{selected.placement_id}</code>)은 1926년 경성 장면에
              배치되어 있으나, 서비스 DB에 검수·승인된 사료 카드가 아직
              연결되지 않았습니다.
            </p>
            <p style={{ marginTop: "0.35rem", fontSize: "0.78rem" }}>
              모형 이름이 비슷하다는 이유만으로 다른 사료를 자동 연결하지
              않습니다.
            </p>
          </div>
        )}

        {status === "error" && (
          <div
            className="inspector-state-box"
            style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}
          >
            <span>{errorDetail ?? "사료 카드를 불러오지 못했습니다."}</span>
            <div>
              <button
                type="button"
                className="chat-quick-btn"
                onClick={() => setRetryNonce((n) => n + 1)}
              >
                다시 시도
              </button>
            </div>
          </div>
        )}

        {status === "live" && card && (
          <>
            {/* Section 1: Basic Info & Real Photo */}
            <section className="inspector-section">
              <h3 className="inspector-section-title">
                ① 실물 사진 · 기본 정보
              </h3>

              <div className="meta-grid">
                <div className="meta-cell">
                  <span className="meta-label">검수 상태</span>
                  <span className="meta-value">{card.mapping_status}</span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">시대 유효 구간</span>
                  <span className="meta-value">
                    {card.era_valid_from || card.era_valid_to
                      ? `${card.era_valid_from ?? "?"} ~ ${card.era_valid_to ?? "계속"}`
                      : "DB 미기재"}
                  </span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">배치 장소</span>
                  <span className="meta-value">
                    {card.place_id ?? "public_street"}
                  </span>
                </div>
                <div className="meta-cell">
                  <span className="meta-label">카드 모드</span>
                  <span className="meta-value">저장 카드 (LLM 0회)</span>
                </div>
              </div>

              {imageMedia.length > 0 ? (
                <div className="media-gallery">
                  {imageMedia.map((m) => (
                    <figure key={m.media_id} className="media-card">
                      {failedMediaIds[m.media_id] ? (
                        <div className="media-error-box">
                          이미지를 불러오지 못했습니다.
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="media-thumb-btn"
                          onClick={() => setLightboxMedia(m)}
                          aria-label={`${m.caption ?? card.label_ko} 크게 보기`}
                        >
                          <img
                            src={m.url}
                            alt={m.caption ?? card.label_ko}
                            className="media-thumb-img"
                            loading="lazy"
                            onError={() =>
                              setFailedMediaIds((prev) => ({
                                ...prev,
                                [m.media_id]: true,
                              }))
                            }
                          />
                        </button>
                      )}
                      <figcaption className="media-caption">
                        {m.caption && <strong>{m.caption}</strong>}
                        <span>{m.credit_line}</span>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <div className="inspector-state-box">
                  현재 등록된 승인 사료 사진이 없습니다.
                  {firstArchiveUrl && (
                    <>
                      {" "}
                      <a
                        href={firstArchiveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="citation-link"
                      >
                        공식 아카이브에서 소장품 사진 보기 ↗
                      </a>
                    </>
                  )}
                </div>
              )}
            </section>

            {/* Section 2: Historical Meaning & Verified Archive Facts */}
            <section className="inspector-section">
              <h3 className="inspector-section-title">
                ② 역사적 의미 · 검증된 사료 사실
              </h3>
              {card.summary_ko && (
                <p className="summary-lead">{card.summary_ko}</p>
              )}
              {card.facts.length === 0 ? (
                <div className="inspector-state-box">
                  등록된 1차 사료 사실이 아직 없습니다.
                </div>
              ) : (
                card.facts.map((fact) => (
                  <article key={fact.claim_id} className="fact-card">
                    <div className="fact-badge-row">
                      <span className="badge-pill insight">시대경 Insight</span>
                      <span className="badge-pill neutral">{fact.claim_type}</span>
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
                          {cit.excerpt_public && (
                            <blockquote className="citation-excerpt">
                              “{cit.excerpt_public}”
                            </blockquote>
                          )}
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

            {/* Section 3: Exhibition / Placement Reason */}
            <section className="inspector-section">
              <h3 className="inspector-section-title">
                ③ 이 장소에 배치한 연출 이유
              </h3>
              {card.curated_notes.length > 0 ? (
                card.curated_notes.map((note, idx) => (
                  <article key={idx} className="note-card">
                    <div>
                      <span className="badge-pill curated">
                        전시 연출 · 사료 기록 아님
                      </span>
                    </div>
                    <p className="fact-statement">{note.statement_ko}</p>
                  </article>
                ))
              ) : (
                <div className="inspector-state-box">
                  이 배치에 별도로 기록된 전시 연출 해설이 없습니다.
                </div>
              )}
            </section>

            {/* Section 4: Related People & Events */}
            <section className="inspector-section">
              <h3 className="inspector-section-title">
                ④ 관련 인물과 사건
              </h3>
              {card.relations && card.relations.length > 0 ? (
                <ul className="relation-list">
                  {card.relations.map((rel) => (
                    <li key={rel.relation_id} className="relation-item">
                      <span className="badge-pill neutral">
                        {formatRelationPredicate(rel.predicate)}
                      </span>
                      <strong>{rel.related_label_ko}</strong>
                      <code>{rel.related_entity_id}</code>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="inspector-state-box">
                  서비스 DB에 연결된 관련 인물·사건 관계가 아직 적재되지
                  않았습니다.
                </div>
              )}
            </section>

            {/* Section 5: Consolidated Evidence Excerpts, Institution & Links */}
            <section className="inspector-section">
              <h3 className="inspector-section-title">
                ⑤ 근거 구절 · 소장처 · 원문 링크
              </h3>
              {allCitations.length > 0 ? (
                <div className="evidence-table-list">
                  {allCitations.map((cit) => (
                    <div key={cit.source_id} className="evidence-row">
                      <div className="evidence-row-head">
                        <strong>
                          {cit.archive_name}
                          {cit.title ? ` — ${cit.title}` : ""}
                          {cit.year_label ? ` (${cit.year_label})` : ""}
                        </strong>
                        <code>{cit.source_id}</code>
                      </div>
                      {cit.excerpt_public && (
                        <blockquote className="citation-excerpt">
                          “{cit.excerpt_public}”
                        </blockquote>
                      )}
                      <div className="evidence-row-foot">
                        <span>{cit.credit_line}</span>
                        {cit.locator.url && (
                          <a
                            href={cit.locator.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="citation-link"
                          >
                            원문 아카이브 확인 ↗
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="inspector-state-box">
                  연결된 공개 출처가 없습니다.
                </div>
              )}
            </section>

            {/* Pre-generated Recommended Q&A (0 LLM calls on click) */}
            {card.recommended_qa && card.recommended_qa.length > 0 && (
              <section className="inspector-section">
                <h3 className="inspector-section-title">
                  추천 질문 (저장된 검수 답변 · Gemini 호출 0회)
                </h3>
                <div className="curated-qa-list">
                  {card.recommended_qa.map((qa) => {
                    const isOpen = openQaId === qa.qa_id;
                    return (
                      <div key={qa.qa_id} className="curated-qa-card">
                        <button
                          type="button"
                          className="curated-qa-trigger"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setOpenQaId(isOpen ? null : qa.qa_id)
                          }
                        >
                          <span>{qa.question}</span>
                          <span className="curated-qa-tag">
                            {isOpen ? "접기" : "검수 답변 보기 (0 LLM)"}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="curated-qa-body">
                            <div className="fact-badge-row">
                              <span className="badge-pill insight">
                                시대경 Insight
                              </span>
                              <span className="badge-pill neutral">
                                저장 검수 답변 · LLM 0회
                              </span>
                            </div>
                            <p className="fact-statement">{qa.answer_ko}</p>
                            {qa.citations.length > 0 && (
                              <div className="citation-list">
                                {qa.citations.map((cit) => (
                                  <div
                                    key={cit.source_id}
                                    className="citation-item"
                                  >
                                    <strong>
                                      {cit.archive_name}
                                      {cit.title ? ` · ${cit.title}` : ""}
                                    </strong>
                                    {cit.excerpt_public && (
                                      <blockquote className="citation-excerpt">
                                        “{cit.excerpt_public}”
                                      </blockquote>
                                    )}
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
                            <div className="curated-qa-actions">
                              <button
                                type="button"
                                className="chat-quick-btn"
                                onClick={() => {
                                  setChatDraft(qa.question);
                                  setActiveTab("chat");
                                }}
                              >
                                질문 수정해서 AI에게 이어 묻기 →
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <button
              type="button"
              className="inspector-cta-chat"
              onClick={() => setActiveTab("chat")}
            >
              직접 질문 입력해서 실시간 AI 검색하기 →
            </button>
          </>
        )}
      </div>

      {lightboxMedia && (
        <div
          className="media-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="media-lightbox-content"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="media-lightbox-header">
              <span>{lightboxMedia.caption ?? card?.label_ko}</span>
              <button
                type="button"
                className="world-close-btn"
                onClick={() => setLightboxMedia(null)}
              >
                닫기 ✕
              </button>
            </div>
            <img
              src={lightboxMedia.url}
              alt={lightboxMedia.caption ?? card?.label_ko ?? ""}
              className="media-lightbox-img"
            />
            <p className="media-lightbox-credit">{lightboxMedia.credit_line}</p>
          </div>
        </div>
      )}
    </div>
  );
}
