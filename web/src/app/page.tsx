import { Suspense } from "react";
import { LandingMirrorExperience } from "../components/landing/LandingMirrorExperience.tsx";
import "./landing.css";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <main className="sidaegyeong-root" aria-label="시대경 불러오는 중" />
      }
    >
      <LandingMirrorExperience />
    </Suspense>
  );
}
