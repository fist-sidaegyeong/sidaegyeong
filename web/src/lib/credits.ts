/**
 * Verified photo credit records matching `web/public/CREDITS.md` (6 approved images only).
 * Excluded/held items (`1962`, `1930년대 초 추정`, `단성사`) are intentionally omitted.
 */

export interface PhotoCreditEntry {
  key: "2026" | "2008" | "1998" | "1984" | "1952" | "1926";
  dateLabel: string;
  title: string;
  creatorAndArchive: string;
  sourceUrl: string;
  licenseLabel: string;
  licenseUrl: string;
  priorProcessing: string;
  serviceProcessing: string;
  imagePath: string;
}

export const PHOTO_CREDITS: readonly PhotoCreditEntry[] = [
  {
    key: "2026",
    dateLabel: "2026년 9월 29일",
    title: "Seoul view North West 20260929",
    creatorAndArchive:
      "4hv494ra8 (Wikimedia Commons 사용자, 본인 촬영) · Wikimedia Commons",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Seoul_view_North_West_20260929.jpg",
    licenseLabel: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    priorProcessing: "D 가공 — 전체 4080×2296, 3200×1801로 줄임 / 줄임",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/2026.webp",
    imagePath: "/images/2026.webp",
  },
  {
    key: "2008",
    dateLabel: "2008년 12월 30일",
    title: "Yongsandong 2(i)-ga, Yongsan-gu, Seoul, South Korea - panoramio (1)",
    creatorAndArchive:
      "Fumihiko Ueno · Panoramio 69952981 (웹 보관본 https://web.archive.org/web/20161020224405/http://www.panoramio.com/photo/69952981)",
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Yongsandong_2(i)-ga,_Yongsan-gu,_Seoul,_South_Korea_-_panoramio_(1).jpg",
    licenseLabel: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    priorProcessing:
      "D 가공 — 원본 3072×2304 가운데 가로 1161~3072, 세로 87~2096, 1815×1909로 줄임 / 자름, 줄임",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/2008.webp",
    imagePath: "/images/2008.webp",
  },
  {
    key: "1998",
    dateLabel: "1998년 10월 5일",
    title: "Namsan Tower",
    creatorAndArchive:
      "SrA Nicole Thurston (미 공군) · 유엔사·연합사·주한미군 공식 Flickr",
    sourceUrl: "https://www.flickr.com/photos/unc-cfc-usfk/3287218760/",
    licenseLabel: "CC BY 2.0",
    licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
    priorProcessing:
      "D 가공 — 원본 2940×1910 가운데 가로 1814~2940, 세로 237~1492 / 자름",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/1998.webp",
    imagePath: "/images/1998.webp",
  },
  {
    key: "1984",
    dateLabel: "1984년 4월 20일",
    title: "남산에서 내려다 본 서울전경",
    creatorAndArchive:
      "서울시 시정사진 (촬영자 이름 없음) · 서울역사박물관 H-TRNS-101553-773",
    sourceUrl:
      "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY772&type=B&upperNodeId=CTGRY773&fileSn=300&fileId=H-TRNS-101553-773",
    licenseLabel: "공공누리 제1유형 (출처 표시)",
    licenseUrl: "https://www.kogl.or.kr/info/licenseType1.do",
    priorProcessing:
      "D 가공 — 원본 7734×4060 가운데 가로 3086~5486, 세로 1218~3603, 1920×1908로 줄임 / 자름, 줄임, 색 잡음과 채도를 줄임(밝기 성분은 그대로)",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/1984.webp",
    imagePath: "/images/1984.webp",
  },
  {
    key: "1952",
    dateLabel: "1952년 10월",
    title: "Seoul, oktober 1952",
    creatorAndArchive: "David Ketel · Rijksmuseum NG-2009-136-19 (컬러 슬라이드)",
    sourceUrl:
      "https://www.rijksmuseum.nl/nl/collectie/object/Seoul-oktober-1952--fe5317ee34ac7aac782e5186c39f985f",
    licenseLabel: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    priorProcessing:
      "D 가공 — 원본 6684×4515 가운데 가로 682~5735, 세로 70~4350, 1920×1626로 줄임 / 자름, 줄임",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/1952.webp",
    imagePath: "/images/1952.webp",
  },
  {
    key: "1926",
    dateLabel: "1926년경",
    title: "1926년경의 경성 전경",
    creatorAndArchive:
      "기록에 없음 · 서울역사박물관 H-TRNS-74679-812, 유물번호 서14405, 「1926년경의 경성 전경」",
    sourceUrl:
      "https://museum.seoul.go.kr/archive/archiveNew/NR_archiveView.do?ctgryId=CTGRY812&type=D&upperNodeId=CTGRY812&fileSn=300&fileId=H-TRNS-74679-812",
    licenseLabel: "공공누리 제1유형",
    licenseUrl: "https://www.kogl.or.kr/info/licenseType1.do",
    priorProcessing:
      "D 가공 — 전체 3357×1254 / 파일은 그대로, 화면에서 크기만 맞춤. 세로 접힌 자국은 원본 책의 것",
    serviceProcessing:
      "중앙 맞춤·가장자리 잘림·암부 그라데이션, 장면 간 혼합 · /images/1926.webp",
    imagePath: "/images/1926.webp",
  },
] as const;
