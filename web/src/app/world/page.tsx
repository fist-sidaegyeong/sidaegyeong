export default function WorldEntryPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.75rem",
        padding: "2rem",
        textAlign: "center",
      }}
    >
      <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
        SCENE_DATE: 1926-10-01 · PLACE: place_bookstore
      </p>
      <h1 style={{ fontSize: "1.75rem", fontWeight: 700 }}>
        3D 월드 껍데기 진입 지점 (/world)
      </h1>
      <p style={{ color: "var(--muted)", maxWidth: "36rem", lineHeight: 1.6 }}>
        PR 7에서 R3F 캔버스와 <code>item_book_nim.glb</code> 클릭 로더가 이 경로에
        연결됩니다.
      </p>
    </main>
  );
}
