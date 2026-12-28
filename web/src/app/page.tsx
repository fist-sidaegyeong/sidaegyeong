import Link from "next/link";

export default function HomePage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "1.25rem",
        padding: "2rem",
        textAlign: "center",
      }}
    >
      <p style={{ color: "var(--muted)", fontSize: "0.9rem" }}>
        1926년 10월 1일 · 경성 단성사 네거리
      </p>
      <h1 style={{ fontSize: "2.25rem", fontWeight: 700 }}>시대경 (Sidaegyeong)</h1>
      <p style={{ color: "var(--muted)", maxWidth: "36rem", lineHeight: 1.6 }}>
        랜딩 디자인은 별도 트랙(PR 6)에서 연결됩니다. 현재는 3D 월드 진입 경로를
        고정해 두고 책방 파일럿(<code>item_book_nim</code>) 검증을 진행합니다.
      </p>
      <Link
        href="/world"
        style={{
          padding: "0.75rem 1.5rem",
          borderRadius: "9999px",
          background: "var(--accent)",
          color: "#11100e",
          fontWeight: 600,
        }}
      >
        1926 월드 바로 들어가기 →
      </Link>
    </main>
  );
}
