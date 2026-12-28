"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CitationRecord,
  EntityCardResponse,
  PublicMediaRecord,
} from "../../types/sidaegyeong.ts";
import type { SelectedWorldObject } from "../world/world-types.ts";
import { EntityChatDrawer } from "./EntityChatDrawer.tsx";
import "./inspector.css";

type BookTabId = "overview" | "sources" | "relations" | "chat";

const BOOK_TABS: readonly { id: BookTabId; label: string }[] = [
  { id: "overview", label: "해설" },
  { id: "sources", label: "사료" },
  { id: "relations", label: "관계" },
  { id: "chat", label: "질문" },
] as const;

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

function formatPlaceLabel(placeId: string | null): string {
  switch (placeId) {
    case "place_bookstore":
      return "경성 책방";
    case "place_danseongsa":
      return "단성사";
    case "place_seolleongtang":
      return "설렁탕집";
    case "place_tavern":
      return "선술집";
    case "place_nightmarket":
      return "야시장";
    case "place_pawnshop":
      return "전당포";
    case "place_myeongwolgwan":
      return "명월관";
    case null:
      return "종로 거리";
    default:
      return placeId;
  }
}

function RelationGraphIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="5.5" r="2.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5.5" cy="18" r="2.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="18.5" cy="18" r="2.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.7 7.8L6.8 15.6M13.3 7.8L17.2 15.6" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function ArchiveBookIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 6.2C3.5 5.6 4 5.2 4.6 5.3C7.2 5.7 9.9 6.5 12 7.8C14.1 6.5 16.8 5.7 19.4 5.3C20 5.2 20.5 5.6 20.5 6.2V17.6C20.5 18.1 20.1 18.5 19.6 18.6C16.9 19 14.2 19.7 12 20.9C9.8 19.7 7.1 19 4.4 18.6C3.9 18.5 3.5 18.1 3.5 17.6V6.2Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M12 7.8V20.6" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function CloseHairlineIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M4 4L16 16M16 4L4 16"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function EntityInspectorPanel({
  selected,
  onClose,
}: EntityInspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<BookTabId>("overview");
  const [turnDirection, setTurnDirection] = useState<
    "forward" | "backward" | null
  >(null);
  const [turnSeq, setTurnSeq] = useState(0);

  const [card, setCard] = useState<EntityCardResponse | null>(null);
  const [status, setStatus] = useState<
    "idle" | "loading" | "live" | "not_found" | "forbidden" | "error"
  >("idle");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [lightboxMedia, setLightboxMedia] = useState<PublicMediaRecord | null>(
    null,
  );
  const [failedMediaIds, setFailedMediaIds] = useState<Record<string, boolean>>(
    {},
  );
  const [openQaId, setOpenQaId] = useState<string | null>(null);

  const [chatDraft, setChatDraft] = useState("");
  const [pendingSubmission, setPendingSubmission] = useState<{
    id: number;
    question: string;
  } | null>(null);
  const [highlightedSourceId, setHighlightedSourceId] = useState<string | null>(
    null,
  );
  const [extraCitations, setExtraCitations] = useState<CitationRecord[]>([]);
  const [returnToChatAvailable, setReturnToChatAvailable] = useState(false);

  const requestIdRef = useRef(0);
  const submitSeqRef = useRef(0);
  const overviewComposingRef = useRef(false);
  const chatScrollTopRef = useRef<number | null>(null);
  const sourceItemRefs = useRef<Record<string, HTMLElement | null>>({});

  // Directional page-turn tab switch (rapid clicks settle cleanly on latest tab)
  const switchTab = useCallback(
    (nextTab: BookTabId, options?: { fromChatCitation?: boolean }) => {
      setActiveTab((prev) => {
        if (prev === nextTab) return prev;
        const prevIdx = BOOK_TABS.findIndex((t) => t.id === prev);
        const nextIdx = BOOK_TABS.findIndex((t) => t.id === nextTab);
        setTurnDirection(nextIdx > prevIdx ? "forward" : "backward");
        setTurnSeq((n) => n + 1);
        return nextTab;
      });
      if (!options?.fromChatCitation && nextTab !== "sources") {
        setReturnToChatAvailable(false);
      }
    },
    [],
  );

  // Escape closes lightbox first, then lets WorldShell close the book.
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

  // Load real entity card from GET /api/entities/[id] whenever selection changes
  useEffect(() => {
    if (!selected) {
      requestIdRef.current += 1;
      setCard(null);
      setStatus("idle");
      setErrorDetail(null);
      setLightboxMedia(null);
      setFailedMediaIds({});
      setActiveMediaIndex(0);
      setOpenQaId(null);
      setChatDraft("");
      setPendingSubmission(null);
      setHighlightedSourceId(null);
      setExtraCitations([]);
      setReturnToChatAvailable(false);
      chatScrollTopRef.current = null;
      return;
    }

    const controller = new AbortController();
    const reqId = ++requestIdRef.current;

    setActiveTab("overview");
    setTurnDirection(null);
    setCard(null);
    setStatus("loading");
    setErrorDetail(null);
    setLightboxMedia(null);
    setFailedMediaIds({});
    setActiveMediaIndex(0);
    setOpenQaId(null);
    setChatDraft("");
    setPendingSubmission(null);
    setHighlightedSourceId(null);
    setExtraCitations([]);
    setReturnToChatAvailable(false);
    chatScrollTopRef.current = null;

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
          if (controller.signal.aborted || reqId !== requestIdRef.current)
            return;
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

        const errData = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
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
    for (const qa of card.recommended_qa ?? []) {
      for (const cit of qa.citations) {
        if (!seen.has(cit.source_id)) {
          seen.add(cit.source_id);
          list.push(cit);
        }
      }
    }
    for (const cit of extraCitations) {
      if (!seen.has(cit.source_id)) {
        seen.add(cit.source_id);
        list.push(cit);
      }
    }
    return list;
  }, [card, extraCitations]);

  // Scroll highlighted citation into view when jumping from chat to Sources
  useEffect(() => {
    if (activeTab !== "sources" || !highlightedSourceId) return;
    const node = sourceItemRefs.current[highlightedSourceId];
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeTab, highlightedSourceId]);

  const handleJumpToCitation = useCallback(
    (citation: CitationRecord) => {
      setExtraCitations((prev) =>
        prev.some((c) => c.source_id === citation.source_id)
          ? prev
          : [...prev, citation],
      );
      setHighlightedSourceId(citation.source_id);
      setReturnToChatAvailable(true);
      switchTab("sources", { fromChatCitation: true });
    },
    [switchTab],
  );

  const handleReturnToChat = useCallback(() => {
    setReturnToChatAvailable(false);
    switchTab("chat");
  }, [switchTab]);

  const handleOverviewAskSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (overviewComposingRef.current) return;
      const trimmed = chatDraft.trim();
      if (!trimmed || status !== "live") return;
      const nextId = ++submitSeqRef.current;
      setPendingSubmission({ id: nextId, question: trimmed });
      switchTab("chat");
    },
    [chatDraft, status, switchTab],
  );

  const handlePendingSubmissionConsumed = useCallback(() => {
    setPendingSubmission(null);
  }, []);

  if (!selected) {
    return null;
  }

  const imageMedia = (card?.media ?? []).filter(
    (m) => m.media_type === "photo" || m.media_type === "map",
  );
  const currentMedia = imageMedia[activeMediaIndex] ?? imageMedia[0] ?? null;
  const firstArchiveUrl = allCitations.find((c) => c.locator.url)?.locator.url;
  const sceneYear = selected.scene_date.slice(0, 4) || "1926";
  const placeNameKo = formatPlaceLabel(card?.place_id ?? selected.place_id);
  const relationCount = card?.relations?.length ?? 0;
  const citationCount = allCitations.length;
  const isTabDisabled = (id: BookTabId) =>
    id !== "overview" && status !== "live";

  return (
    <div className="hanji-book-shell" data-active-tab={activeTab}>
      <div className="hanji-book">
        <div className="hanji-spine" aria-hidden="true" />

        {/* LEFT PAGE: Fixed Real Archive Photo / Plate (persistent across all right tabs) */}
        <aside className="hanji-page-left" aria-label="실물 도판">
          <div className="hanji-plate-eyebrow">
            <span className="hanji-plate-place">
              {placeNameKo} · {selected.scene_date}
            </span>
            <span className="hanji-plate-kind">
              {currentMedia
                ? currentMedia.media_type === "map"
                  ? "고지도"
                  : "실물 사진"
                : "도판 미등록"}
            </span>
          </div>

          <div className="hanji-plate-frame">
            {currentMedia && !failedMediaIds[currentMedia.media_id] ? (
              <>
                <button
                  type="button"
                  className="hanji-plate-btn"
                  onClick={() => setLightboxMedia(currentMedia)}
                  aria-label={`${currentMedia.caption ?? card?.label_ko ?? selected.label_ko} 크게 보기`}
                >
                  <img
                    src={currentMedia.url}
                    alt={currentMedia.caption ?? card?.label_ko ?? selected.label_ko}
                    className="hanji-plate-img"
                    onError={() =>
                      setFailedMediaIds((prev) => ({
                        ...prev,
                        [currentMedia.media_id]: true,
                      }))
                    }
                  />
                </button>
                <button
                  type="button"
                  className="hanji-plate-zoom-chip"
                  onClick={() => setLightboxMedia(currentMedia)}
                >
                  크게 보기
                </button>
              </>
            ) : (
              <div className="hanji-plate-empty">
                <strong>
                  {status === "loading"
                    ? "실물 도판을 불러오는 중…"
                    : "실물 사진 미등록"}
                </strong>
                <span>
                  {status === "not_found"
                    ? "서비스 DB에 연결된 승인 사료 사진이 아직 없습니다."
                    : "근거 없는 대체 이미지를 표시하지 않습니다."}
                </span>
                {firstArchiveUrl && (
                  <a
                    href={firstArchiveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hanji-archive-link"
                  >
                    공식 아카이브에서 소장품 보기 ↗
                  </a>
                )}
              </div>
            )}
          </div>

          {imageMedia.length > 1 && (
            <div className="hanji-plate-thumbs" aria-label="도판 선택">
              {imageMedia.map((m, idx) => (
                <button
                  key={m.media_id}
                  type="button"
                  className={`hanji-plate-thumb ${idx === activeMediaIndex ? "is-active" : ""}`}
                  onClick={() => setActiveMediaIndex(idx)}
                  aria-label={`${idx + 1}번 도판 보기`}
                >
                  <img src={m.url} alt="" />
                </button>
              ))}
            </div>
          )}

          <div className="hanji-plate-caption">
            <strong>
              {currentMedia?.caption ?? card?.label_ko ?? selected.label_ko}
            </strong>
            <span>
              {currentMedia?.credit_line ??
                (allCitations[0]?.credit_line || "승인 소장처 정보 미등록")}
            </span>
            <div className="hanji-plate-meta-row">
              <span>
                배치: <code className="hanji-code-inline">{selected.placement_id}</code>
              </span>
              <span>
                물건: <code className="hanji-code-inline">{selected.entity_id}</code>
              </span>
            </div>
          </div>
        </aside>

        {/* RIGHT PAGE: Persistent Masthead + 4-Spread Page-Turning Content */}
        <section className="hanji-page-right" aria-label="사물 기록 본문">
          <header className="hanji-masthead">
            <div className="hanji-masthead-left">
              <span className="hanji-seal-square" aria-hidden="true" />
              <span>사물 기록</span>
              <span className="hanji-masthead-sep" aria-hidden="true">
                /
              </span>
              <span>{sceneYear}</span>
            </div>
            <button
              type="button"
              className="hanji-close-btn"
              onClick={onClose}
              aria-label="사물 기록 닫기"
            >
              <CloseHairlineIcon />
            </button>
          </header>

          <div
            key={turnSeq}
            className={`hanji-spread-stage ${
              turnDirection === "forward"
                ? "turn-forward"
                : turnDirection === "backward"
                  ? "turn-backward"
                  : ""
            }`}
          >
            {/* TAB 4: CHAT (`질문`) — stays mounted while live so waiting for Gemini never blocks reading `해설`/`사료` */}
            {status === "live" && card && (
              <div
                className={`hanji-tab-pane ${activeTab === "chat" ? "" : "is-hidden"}`}
                aria-hidden={activeTab !== "chat"}
              >
                <EntityChatDrawer
                  key={`${selected.entity_id}::${selected.placement_id}`}
                  selected={selected}
                  card={card}
                  draft={chatDraft}
                  onDraftChange={setChatDraft}
                  isActiveTab={activeTab === "chat"}
                  pendingSubmission={pendingSubmission}
                  onPendingSubmissionConsumed={handlePendingSubmissionConsumed}
                  onJumpToCitation={handleJumpToCitation}
                  savedScrollTopRef={chatScrollTopRef}
                />
              </div>
            )}

            {/* TAB 1: OVERVIEW (`해설`) */}
            <div
              className={`hanji-tab-pane ${activeTab === "overview" || status !== "live" ? "" : "is-hidden"}`}
              aria-hidden={activeTab !== "overview" && status === "live"}
            >
              <div className="hanji-scroll-body">
                <div className="hanji-title-block">
                  <div className="hanji-title-row">
                    <h2 className="hanji-title">
                      {card?.label_ko ?? selected.label_ko}
                    </h2>
                  </div>
                  <div className="hanji-subtitle-meta">
                    <span>{placeNameKo}</span>
                    {card && (
                      <>
                        <span>·</span>
                        <span>
                          {card.era_valid_from || card.era_valid_to
                            ? `${card.era_valid_from ?? "?"} ~ ${card.era_valid_to ?? "계속"}`
                            : "시기 미기재"}
                        </span>
                        <span>·</span>
                        <span>저장 카드 (LLM 0회)</span>
                      </>
                    )}
                  </div>
                </div>

                {status === "loading" && (
                  <div className="hanji-state-note">
                    저장된 사료 기록과 출처를 불러오는 중…
                  </div>
                )}

                {status === "forbidden" && (
                  <div className="hanji-state-note">
                    <strong>공개 불가 사료</strong>
                    <span>
                      승인 대기 중이거나 철회(revoked)되어 열람할 수 없는
                      사료입니다.
                    </span>
                  </div>
                )}

                {status === "not_found" && (
                  <div className="hanji-state-note">
                    <strong>사료 미연결 사물 (서비스 DB 미등록)</strong>
                    <span>
                      이 3D 사물(
                      <code className="hanji-code-inline">{selected.entity_id}</code>{" "}
                      / 배치{" "}
                      <code className="hanji-code-inline">
                        {selected.placement_id}
                      </code>
                      )은 1926년 경성 장면에 배치되어 있으나, 검수·승인된 사료
                      카드가 아직 연결되지 않았습니다.
                    </span>
                    <span>
                      모형 이름이 비슷하다는 이유만으로 다른 사료를 자동 연결하지
                      않습니다.
                    </span>
                  </div>
                )}

                {status === "error" && (
                  <div className="hanji-state-note">
                    <strong>사료 카드 로드 실패</strong>
                    <span>
                      {errorDetail ?? "사료 카드를 불러오지 못했습니다."}
                    </span>
                    <div>
                      <button
                        type="button"
                        className="hanji-inline-btn"
                        onClick={() => setRetryNonce((n) => n + 1)}
                      >
                        다시 시도
                      </button>
                    </div>
                  </div>
                )}

                {status === "live" && card && (
                  <>
                    {/* Verified Summary & Historical Facts */}
                    <div className="hanji-editorial-block">
                      {card.summary_ko && (
                        <p className="hanji-lead-copy">{card.summary_ko}</p>
                      )}
                      {card.facts.length > 0 ? (
                        card.facts.map((fact) => (
                          <div key={fact.claim_id} className="hanji-fact-row">
                            <div className="hanji-section-eyebrow">
                              <span className="hanji-stamp hanji-stamp--insight">
                                시대경 Insight
                              </span>
                              <span>{fact.claim_type}</span>
                            </div>
                            <p className="hanji-lead-copy">
                              {fact.statement_ko}
                            </p>
                          </div>
                        ))
                      ) : (
                        <div className="hanji-state-note">
                          등록된 1차 사료 사실이 아직 없습니다.
                        </div>
                      )}
                    </div>

                    {/* Exhibition / Placement Reason (distinct from historical record) */}
                    {card.curated_notes.length > 0 && (
                      <div className="hanji-curated-strip">
                        <div>
                          <span className="hanji-stamp hanji-stamp--curated">
                            전시 연출 · 사료 기록 아님
                          </span>
                        </div>
                        {card.curated_notes.map((note, idx) => (
                          <p key={idx} className="hanji-curated-copy">
                            {note.statement_ko}
                          </p>
                        ))}
                      </div>
                    )}

                    {/* Full-width Thin-Rule Navigation Rows matching 04_SIKDOWON.jpg */}
                    <nav className="hanji-link-rows" aria-label="세부 기록 이동">
                      <button
                        type="button"
                        className="hanji-link-row"
                        onClick={() => switchTab("relations")}
                      >
                        <span className="hanji-link-row-left">
                          <RelationGraphIcon />
                          <span>관련 인물</span>
                        </span>
                        <span className="hanji-link-row-right">
                          <span>{relationCount}건</span>
                          <span className="hanji-link-arrow" aria-hidden="true">
                            →
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        className="hanji-link-row"
                        onClick={() => {
                          setHighlightedSourceId(null);
                          switchTab("sources");
                        }}
                      >
                        <span className="hanji-link-row-left">
                          <ArchiveBookIcon />
                          <span>사료 보기</span>
                        </span>
                        <span className="hanji-link-row-right">
                          <span>{citationCount}건</span>
                          <span className="hanji-link-arrow" aria-hidden="true">
                            →
                          </span>
                        </span>
                      </button>
                    </nav>

                    {/* Curated Recommended Q&A (0 LLM calls on expand) */}
                    {card.recommended_qa && card.recommended_qa.length > 0 && (
                      <div className="hanji-editorial-block">
                        <div className="hanji-section-eyebrow">
                          <span>추천 질문 (검수 저장 · LLM 0회)</span>
                        </div>
                        <div className="hanji-qa-list">
                          {card.recommended_qa.map((qa) => {
                            const isOpen = openQaId === qa.qa_id;
                            return (
                              <div key={qa.qa_id} className="hanji-qa-item">
                                <button
                                  type="button"
                                  className="hanji-qa-trigger"
                                  aria-expanded={isOpen}
                                  onClick={() =>
                                    setOpenQaId(isOpen ? null : qa.qa_id)
                                  }
                                >
                                  <span>{qa.question}</span>
                                  <span className="hanji-qa-tag">
                                    {isOpen ? "접기" : "답변 보기"}
                                  </span>
                                </button>
                                {isOpen && (
                                  <div className="hanji-qa-answer">
                                    <p>{qa.answer_ko}</p>
                                    <div>
                                      <button
                                        type="button"
                                        className="hanji-inline-btn"
                                        onClick={() => {
                                          setChatDraft(qa.question);
                                          switchTab("chat");
                                        }}
                                      >
                                        문장 수정해 질문하기 →
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Pinned bottom direct-question input right on `해설` (shares draft with `질문`) */}
              {status === "live" && card && (
                <div className="hanji-quick-ask">
                  <span className="hanji-quick-ask-label">
                    직접 질문 (Enter 또는 보내기 시 질문 면으로 전환해 실시간 검색)
                  </span>
                  <form
                    className="hanji-ask-form"
                    onSubmit={handleOverviewAskSubmit}
                  >
                    <input
                      type="text"
                      className="hanji-ask-input"
                      placeholder="이 사물에 대해 궁금한 점을 입력하세요…"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      onCompositionStart={() => {
                        overviewComposingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        overviewComposingRef.current = false;
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Escape") {
                          e.stopPropagation();
                        }
                        if (
                          e.key === "Enter" &&
                          (overviewComposingRef.current ||
                            e.nativeEvent.isComposing ||
                            e.keyCode === 229)
                        ) {
                          e.preventDefault();
                        }
                      }}
                      maxLength={1000}
                    />
                    <button
                      type="submit"
                      className="hanji-ask-submit"
                      disabled={!chatDraft.trim()}
                    >
                      보내기
                    </button>
                  </form>
                </div>
              )}
            </div>

            {/* TAB 2: SOURCES (`사료`) */}
            {status === "live" && card && (
              <div
                className={`hanji-tab-pane ${activeTab === "sources" ? "" : "is-hidden"}`}
                aria-hidden={activeTab !== "sources"}
              >
                <div className="hanji-scroll-body">
                  {returnToChatAvailable && (
                    <div className="hanji-back-banner">
                      <span>질문 답변에서 인용한 출처를 보고 있습니다.</span>
                      <button
                        type="button"
                        className="hanji-inline-btn hanji-inline-btn--accent"
                        onClick={handleReturnToChat}
                      >
                        ← 대화 위치로 돌아가기
                      </button>
                    </div>
                  )}

                  <div className="hanji-title-block">
                    <h2 className="hanji-title" style={{ fontSize: "clamp(24px, 2.3vw, 32px)" }}>
                      근거 사료 · 소장처
                    </h2>
                    <div className="hanji-subtitle-meta">
                      <span>{card.label_ko}</span>
                      <span>·</span>
                      <span>승인 출처 {allCitations.length}건</span>
                    </div>
                  </div>

                  {allCitations.length > 0 ? (
                    <div>
                      {allCitations.map((cit, index) => {
                        const isHighlighted =
                          highlightedSourceId === cit.source_id;
                        return (
                          <article
                            key={cit.source_id}
                            ref={(el) => {
                              sourceItemRefs.current[cit.source_id] = el;
                            }}
                            className={`hanji-citation-entry ${isHighlighted ? "is-highlighted" : ""}`}
                          >
                            <div className="hanji-citation-head">
                              <strong>
                                [{index + 1}] {cit.archive_name}
                                {cit.title ? ` — ${cit.title}` : ""}
                                {cit.year_label ? ` (${cit.year_label})` : ""}
                              </strong>
                              <code className="hanji-code-inline">
                                {cit.source_id}
                              </code>
                            </div>
                            {cit.excerpt_public && (
                              <blockquote className="hanji-quote">
                                “{cit.excerpt_public}”
                              </blockquote>
                            )}
                            <div className="hanji-citation-meta">
                              <span>
                                {cit.credit_line}
                                {cit.locator.field
                                  ? ` · 항목: ${cit.locator.field}`
                                  : ""}
                              </span>
                              {cit.locator.url && (
                                <a
                                  href={cit.locator.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="hanji-archive-link"
                                >
                                  원문 아카이브 열기 ↗
                                </a>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="hanji-state-note">
                      연결된 공개 출처가 아직 없습니다.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: RELATIONS (`관계`) */}
            {status === "live" && card && (
              <div
                className={`hanji-tab-pane ${activeTab === "relations" ? "" : "is-hidden"}`}
                aria-hidden={activeTab !== "relations"}
              >
                <div className="hanji-scroll-body">
                  <div className="hanji-title-block">
                    <h2 className="hanji-title" style={{ fontSize: "clamp(24px, 2.3vw, 32px)" }}>
                      관련 인물과 사건
                    </h2>
                    <div className="hanji-subtitle-meta">
                      <span>{card.label_ko}</span>
                      <span>·</span>
                      <span>연결 관계 {relationCount}건</span>
                    </div>
                  </div>

                  {card.relations && card.relations.length > 0 ? (
                    <ul className="hanji-relation-list">
                      {card.relations.map((rel) => (
                        <li key={rel.relation_id} className="hanji-relation-row">
                          <span className="hanji-stamp hanji-stamp--neutral">
                            {formatRelationPredicate(rel.predicate)}
                          </span>
                          <strong>{rel.related_label_ko}</strong>
                          <code className="hanji-code-inline">
                            {rel.related_entity_id}
                          </code>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="hanji-state-note">
                      <strong>관련 인물·사건 관계 미적재</strong>
                      <span>
                        서비스 DB에 승인된 관련 인물·사건 관계가 아직 연결되지
                        않았습니다. 확인되지 않은 관계를 임의로 생성하지
                        않습니다.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* RIGHT-EDGE ALWAYS-VISIBLE VERTICAL BOOKMARKS */}
      <div
        className="hanji-bookmarks"
        role="tablist"
        aria-label="한지책 장 전환 책갈피"
      >
        {BOOK_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              disabled={isTabDisabled(tab.id)}
              className={`hanji-bookmark ${isActive ? "is-active" : ""}`}
              onClick={() => switchTab(tab.id)}
            >
              {isActive && (
                <span className="hanji-bookmark-seal" aria-hidden="true" />
              )}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {lightboxMedia && (
        <div
          className="media-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="실물 사진 확대 보기"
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
                className="hanji-inline-btn"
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
