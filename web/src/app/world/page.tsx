import { Suspense } from "react";
import { WorldExperience } from "../../components/world/WorldExperience.tsx";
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
      <WorldExperience />
    </Suspense>
  );
}
