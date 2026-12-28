import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "시대경 · 1926년 10월 1일 단성사 네거리",
  description:
    "1926년 10월 1일 경성 단성사 네거리와 책방을 3D와 검증된 사료·지식그래프로 탐색하는 시대경 웹 애플리케이션",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
