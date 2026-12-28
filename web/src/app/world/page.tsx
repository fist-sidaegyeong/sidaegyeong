import { Suspense } from "react";
import { WorldShell } from "../../components/world/WorldShell.tsx";
import "./world.css";

export default function WorldEntryPage() {
  return (
    <Suspense
      fallback={
        <main className="world-canvas-loading">
          1926 경성 월드를 준비하는 중…
        </main>
      }
    >
      <WorldShell />
    </Suspense>
  );
}
