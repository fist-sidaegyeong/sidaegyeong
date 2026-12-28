import Link from "next/link";
import { DEFAULT_SCENE_DATE } from "../types/sidaegyeong.ts";
import "./landing.css";

export default function HomePage() {
  return (
    <div className="landing-shell">
      <header className="landing-header">
        <span className="landing-date-pill">{DEFAULT_SCENE_DATE} · 경성 단성사 네거리</span>
        <span>시대경 (Sidaegyeong)</span>
      </header>

      <main className="landing-hero">
        <h1 className="landing-title">사료로 걷는 1926년 경성</h1>
        <p className="landing-subtitle">
          1926년 10월 1일 경성 단성사 네거리와 책방의 사물을 3D 공간에서 직접
          클릭해 살펴보고, 검증된 1차 사료·지식그래프와 AI 해설을 명확히 구분해
          탐색하세요.
        </p>

        <div className="landing-actions">
          <Link href="/world" className="landing-cta-primary">
            1926 경성 월드 입장하기 →
          </Link>
          <Link
            href="/world?focus=item_book_nim__i_01"
            className="landing-cta-secondary"
          >
            책방 『님의 침묵』 바로 보기
          </Link>
        </div>

        <section className="landing-badges" aria-label="근거 표시 안내">
          <article className="landing-badge-card">
            <span className="landing-badge-tag insight">시대경 Insight</span>
            <p className="landing-badge-desc">
              박물관·아카이브 1차 사료와 검증된 지식그래프에서 확인된 사실만
              출처·소장처와 함께 제공합니다.
            </p>
          </article>
          <article className="landing-badge-card">
            <span className="landing-badge-tag tmi">Gemini TMI</span>
            <p className="landing-badge-desc">
              직접 기록이 확인되지 않은 질문이나 시대적 배경 설명은 추측과
              사실을 섞지 않고 별도 배지로 안내합니다.
            </p>
          </article>
        </section>
      </main>

      <footer className="landing-footer">
        <span>HUSS 인문데이터 AI 해커톤 · FIST 팀</span>
        <span>Scene ID: seoul_danseongsa_1926_10_01</span>
      </footer>
    </div>
  );
}
