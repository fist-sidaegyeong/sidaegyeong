import type { Metadata } from "next";
import { Cinzel, Cormorant_Garamond, Noto_Serif_KR } from "next/font/google";
import "./globals.css";

const cinzel = Cinzel({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-brand-latin",
  display: "swap",
});

const notoSerifKr = Noto_Serif_KR({
  subsets: ["latin"],
  weight: ["200", "300", "400", "500"],
  variable: "--font-serif-kr",
  display: "swap",
});

const cormorantGaramond = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["300", "400", "500"],
  variable: "--font-serif-num",
  display: "swap",
});

export const metadata: Metadata = {
  title: "시대경 (時代鏡) · 서울에서 경성으로",
  description:
    "오늘의 서울에서 1926년 경성 종로로 시간을 거슬러 올라가, 3D 공간과 검증된 사료·지식그래프를 탐색하는 시대경 웹 애플리케이션",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ko"
      className={`${cinzel.variable} ${notoSerifKr.variable} ${cormorantGaramond.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
