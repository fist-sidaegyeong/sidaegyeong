# Step 1 검수 보고서: RAW 전수 인벤토리, 3분류 및 9단계 정방향 파이프라인 매핑안

> **기준 지침**: `REFACTORING_DIRECTIVE.md` (공식 9단계 정방향 파이프라인 개정판)
> **스캔 대상**: `/Users/bae/Documents/27-1/해커톤/raw` (총 **399개 파일**, `.DS_Store` 제외)
> **집중 범위**: **단성사 150×150m** 원천 Fact 깊이·추론 정확도·블라인드 평가에 집중 (타 공간 수기 제작 없음, 엔진 코드 도메인 상수 0%로 구조적 범용성 보장)
> **목적**: Step 2 착수 전, **데이터 누수(Data Leakage) 0%** 기준과 **RAW ↔ 온톨로지 ↔ 9단계 정방향 파이프라인** 매핑을 확정하기 위한 1차 검수 게이트.

---

## 1. 핵심 적발 사항: 숨은 정답지(Data Leakage) 4건 추가 분리

지침에서 명시한 `04_정리_문서`(4편) 외에도, 실제 RAW CSV·SQLite 내부를 전수 검사한 결과 **맨파워의 판단 결론이 포함된 테이블·도면 4종**이 1차 사료 폴더에 혼재되어 있음을 확인했습니다.

| 적발 파일 / 테이블 | 규모 | 혼재된 맨파워 판단 컬럼 | 조치 방안 |
|---|---:|---|---|
| `01_표로_보기/11_단성사_배치표.csv` (= `05_DB_원본/원자료/시트_1926배치표.csv`, SQLite `장면배치_1926`) | 27행 | `공간`, `배치할 것`, `보여줄 모습`, `확신 정도` | **정답지(입력 KG 완전 배제)** |
| `01_표로_보기/12_단성사_건물과_관객_자료.csv` (= `05_DB_원본/원자료/단성사_장면후보.csv`, SQLite `단성사_장면후보`) | 31행 | `쓸 곳`(예: `"쓰지 않기"`), `주의`("1934년 새 건물이라 쓰지 말 것") | **정답지(입력 KG 완전 배제)** *(원자료 ID는 `01_서울역사아카이브_사진과지도.csv`에 1차 Fact로 이미 존재)* |
| `03_옛_지도/1927_경성시가도_팀_장소표시.png` | 1장 | 팀이 번호 핀을 찍은 결론 도면 | **정답지/참고용(입력 배제)** *(원본 KOGL-1 고지도 6장만 입력 Fact)* |
| `01_표로_보기/08_팀_사료표.csv` (= `시트_기술문화.csv` 31행 + `시트_연도별사료.csv` 119행) | 150행 | `1926년 경성 있음/없음`, `1929년 경성`, `장면에서 쓸 방법` | **[검수 확인 필요]** 기본안: **입력 전면 배제**하고 1차 원천(`민족문화대백과`, `연표`, `사건_36년사`, `통계`, `NDL`)에서만 도입연도 Fact 추출 |

> [!IMPORTANT]
> `02_기준_사진/`(24장 + `사진_출처.csv`) 역시 팀이 사후 선별한 큐레이션 셋이며 신문 캡처 3건(`1_`, `4_`, `5_`)은 이용조건 미확인 상태입니다. 따라서 입력 KG는 `01_서울역사아카이브_사진과지도.csv` 및 `Skydive_1925-1930_원자료와_열람근거.csv`의 1차 메타 Fact만 사용하고, `02_기준_사진/`은 저장소 제외(참고 전용)로 분리합니다.

---

## 2. RAW 전체 399개 파일 인벤토리 및 3분류 확정표

### 분류 요약
| 분류 코드 | 의미 | 파일 수 | 저장소·KG 처리 정책 |
|---|---|---:|---|
| **`INPUT_FACT`** | 1차 원천 사료·고지도·통계·유물·사진 메타·기상·연표·결호·NDL 전사표 | **57개** (+ 안내문 6개) | Step 2 자동 ETL 파싱 → 1급 RDF Fact KG 편입 |
| **`BLIND_GT`** | 블라인드 평가 정답지 (`04_정리_문서` 4편 + 추가 적발된 배치표/후보표/팀 사료표/핀맵) | **12개** | **입력 KG 완전 배제**, Step 5 블라인드 Recall/Precision 평가 정답지로만 사용 |
| **`EXCLUDED_RAW`** | 원문/OCR/저작권 미확인·비영리 제한·KOGL-4·대용량 바이너리(신문 글·문학·잡지·신문지면·e뮤지엄 이미지·SQLite 원본 등) | **324개** | **저장소·원문 비저장**. 필요 시 라이선스 정책 범위 내 비식별 메타·발행기간·빈도 Fact만 선택 추출 |

### 디렉터리별 전체 파일 분류표 (399개 전수)

| # | RAW 상대 경로 | 파일 수 | 규모 (행/크기) | 분류 | 라이선스 / 유의사항 | KG 활용 방식 |
|---|---|---:|---|---|---|---|
| 1 | `1925년과 1927년 신문 글/1925년/*.csv` (12개월) | 12 | 108,119행 (~109MB) | `EXCLUDED_RAW` | CC BY-NC · 네이버 재배포 금지 | 원문 저장소 제외. 필요 시 비식별 키워드·연도별 언급 통계만 선택 집계 |
| 2 | `1925년과 1927년 신문 글/1927년/*.csv` (12개월) | 12 | 101,291행 (~107MB) | `EXCLUDED_RAW` | CC BY-NC · 네이버 재배포 금지 | 상동 (1925↔1927 변화 추이 비식별 통계만 선택 가능) |
| 3 | `1925년과 1927년 신문 글/읽어 주세요.txt` | 1 | 4줄 | `META_NOTE` | 안내문 | 출처·라이선스 정책 문서화 |
| 4 | `1926년 원본 자료/1_출처만 밝히면 되는 것/서울 날씨.csv` | 1 | 365행 (71KB) | **`INPUT_FACT`** | 기상청 · KOGL-1 | `WeatherObservation` 1급 RDF 변환 (Node N03 환경 계산 핵심) |
| 5 | `1926년 원본 자료/1_출처만 밝히면 되는 것/통계.csv` + `통계표 목록.csv` | 2 | 14,611행 + 62표 | **`INPUT_FACT`** | KOSIS · 출처표시 | `StatisticalObservation` (경성 인구·물가·임금·학교·경찰·전력·상업) |
| 6 | `1926년 원본 자료/1_출처만 밝히면 되는 것/사건_36년사.csv` | 1 | 2,679행 (2.0MB) | **`INPUT_FACT`** | 국편 · KOGL-1 | `HistoricalEvent` / `RegulatoryRule` (경성·종로·단성사·검열/제도 필터링) |
| 7 | `1926년 원본 자료/1_출처만 밝히면 되는 것/연표.csv` | 1 | 3,929행 (1.5MB) | **`INPUT_FACT`** | 국편 · KOGL-1 | `HistoricalEvent` (36년사와 중복 건수 합산 금지, URI 병합) |
| 8 | `1926년 원본 자료/1_출처만 밝히면 되는 것/문서.csv` | 1 | 1,966행 (4.1MB) | **`INPUT_FACT`** | 국편 · KOGL-1 | `HistoricalSource` / `RegulatoryRule` (경성지방법원·행정 문서 메타) |
| 9 | `1926년 원본 자료/1_출처만 밝히면 되는 것/사진 설명.csv` | 1 | 232행 (118KB) | **`INPUT_FACT`** | 서울역사아카이브 · KOGL-1 | `PhotoSource` / `MapSource` (장소·수록 도서 기반 `PublicationDate` 구분) |
| 10 | `1926년 원본 자료/1_출처만 밝히면 되는 것/신문 제목.csv` | 1 | 269,612행 (30MB) | **`INPUT_FACT`** | 국중도 · KOGL-1 (제목 메타만) | `NewspaperSource` (종로·단성사·명월관·개벽·전차·설렁탕·야시장 등 사건/간행물 Fact 색인) |
| 11 | `1926년 원본 자료/2_상업 이용 안 되는 것/신문 글 01~12월.csv` | 12 | 91,385행 (~95MB) | `EXCLUDED_RAW` | CC BY-NC · 재배포 금지 | 원문 저장소 제외 (메타·사건 존재는 10번 `신문 제목.csv` KOGL-1 우선 사용) |
| 12 | `1926년 원본 자료/2_상업 이용 안 되는 것/문학 작품.csv` + `문학 작품 긴 글/*.txt` | 8 | ~5.6MB | `EXCLUDED_RAW` | 비영리 제한 | 원문 저장소 제외 (작품명·작가·발행연도 서지 Fact만 선택 색인) |
| 13 | `1926년 원본 자료/2_상업 이용 안 되는 것/잡지 글.csv` | 1 | 497행 (5.6MB) | `EXCLUDED_RAW` | 비영리 학술연구용 | 본문 저장소 제외 |
| 14 | `1926년 원본 자료/2_상업 이용 안 되는 것/유물.csv` | 1 | 256행 (250KB) | **`INPUT_FACT`** *(메타 한정)* | 비영리(`CC_BY_NC_Internal`) | `ArtifactSource` / `MaterialObject` (박물관 유물 명칭·소장처·연도 메타만 편입, `commercial_allowed=false` 태깅) |
| 15 | `1926년 원본 자료/3_상업 이용과 고치기 안 되는 것/*.csv` (`문서(법령...)`, `설명글`, `순종실록부록`, `주요 사건 56`) | 4 | 468행 (582KB) | `EXCLUDED_RAW` *(메타 참조만)* | KOGL-4 (비영리·변경금지) | 원문 가공/재배포 제외. 법령 시행일·사건일시·식별자 메타 Fact만 `KOGL4` 태깅해 참조 가능 |
| 16 | `1926년 원본 자료/읽어 주세요.txt` | 1 | 38줄 | `META_NOTE` | 안내문 | 라이선스 매핑 기준 |
| 17 | `7_시대경 원자료 (1925–1930)/일본국회도서관/전사_*.csv` (5종) | 5 | 72행 (6.4KB) | **`INPUT_FACT`** | NDL 보호기간 만료(`PublicDomain`) | **`Road` 도로폭(23개 도로 m 실측)**, **`MovementPattern` 전차 승하차(20지점)**, **차량수(1920-25)**, **흥행장 수(1921-25)**, **경성전기 전차운수(1920-28)** |
| 18 | `7_시대경 원자료 (1925–1930)/일본국회도서관/*.jpg` (9장) + `출처_안내.txt` | 10 | ~15MB | `EXCLUDED_RAW` *(바이너리)* | NDL 보호기간 만료 | 전사표 CSV(17번)로 구조화 완료 → 이미지는 원문 증빙 링크로만 관리 |
| 19 | `7_시대경 원자료 (1925–1930)/통계_KOSIS/*.csv` (8종) + `1920~1924년/통계_KOSIS/*.csv` (7종) + 안내 2 | 17 | 674행 (~125KB) | **`INPUT_FACT`** | KOSIS 출처표시 | `StatisticalObservation` (1920–1930 경성 인구·주택, 직업별 임금, 정미시세, 경찰관리 영업소, 영업정지, 도서관 열람, 사설궤도, 일본유학생) |
| 20 | `7_시대경 원자료 (1925–1930)/Skydive_*.csv` (4종) + `1920~1924년/Skydive_*.csv` (2종) | 6 | 72행 (45KB) | **`INPUT_FACT`** | 원자료 열람·검증 메타 | `HistoricalSource` (`DateSemantics`, `LicensePolicy`, 지도 판권·광고 좌표, 연도별 공백·중복사진 매핑 `H-TRNS-75529-807`↔`74680-804`) |
| 21 | `7_시대경 원자료 (1925–1930)/1920~1924년/신문별_상태와_결호_1920-1924.csv` | 1 | 54행 (16KB) | **`INPUT_FACT`** | 아카이브 결호/압수 현황 | **`EvidenceGap` 1급 RDF 인스턴스** (미수집·결호·정간 기간을 역사적 부재와 구분) |
| 22 | `7_시대경 원자료 (1925–1930)/원문확인_목록.csv` + `원문확인_목록_1920-1924.csv` | 2 | 293행 (303KB) | **`INPUT_FACT`** | 열람 완료 원문 서지 | `NewspaperSource` / `Publication` / `PhotoSource` (1920–1930 1차 지면·주보 확인 목록) |
| 23 | `7_시대경 원자료 (1925–1930)/신문색인_국립중앙도서관_7주제_*.csv` (2종) + 안내 | 3 | 33,609행 (9.0MB) | **`INPUT_FACT`** | 국중도 공개 색인 | `NewspaperSource` (1920–1930 7주제 기사 색인 — 시대 변화·불연속 사건 추적) |
| 24 | `7_시대경 원자료 (1925–1930)/1922~1930_H-TRNS-*.jpg` (11장) + `1930_NDL-8311162.pdf` + `0_출처 목록.xlsx` | 13 | ~95MB | `EXCLUDED_RAW` *(바이너리)* | KOGL-1 / NDL | `0_출처 목록.xlsx` 메타만 Fact 참조, 대용량 원본 이미지/PDF는 저장소 제외 |
| 25 | `7_시대경 원자료 (1925–1930)/e뮤지엄_신문·잡지·극장주보_105장/` (105장 + 안내) | 106 | ~430MB | `EXCLUDED_RAW` *(바이너리)* | **KOGL-1 53장 / KOGL-4 52장 + 아동 PII 1장** | 파일명·`원문확인_목록.csv`에서 `단성주보`·`별건곤`·`어린이`·`삼천리` 등 **`Publication` 발행일·호수·라이선스·PII Fact**만 추출 (바이너리 저장소 제외) |
| 26 | `7_시대경 원자료 (1925–1930)/국립중앙도서관_신문지면/` (65+1) + `1920~1924년/국립중앙도서관_신문지면/` (44+1) | 111 | ~730MB | `EXCLUDED_RAW` *(바이너리)* | 저작권 만료 (실명/사진 PII 주의) | 바이너리 저장소 제외, `원문확인_목록*.csv`(22번)로 서지·사건 Fact만 편입 |
| 27 | `시대경_사료모음/00_먼저_읽어주세요.txt` | 1 | 22줄 | `META_NOTE` | 안내문 | `DateSemantics`(`미상` 1910–1945 경고, 수록 도서 발행일 경고) 규칙 근거 |
| 28 | `시대경_사료모음/01_표로_보기/01_서울역사아카이브_사진과지도.csv` | 1 | 5,820행 (5.2MB) | **`INPUT_FACT`** | 서울역사아카이브 (주로 KOGL-1) | `PhotoSource` / `MapSource` (단성사·종로·묘동·봉익동·돈의동·수은동·관수동·장사동 스코프) |
| 29 | `시대경_사료모음/01_표로_보기/02_서울역사박물관_유물.csv` | 1 | 1,862행 (2.0MB) | **`INPUT_FACT`** | 서울역사박물관 | `ArtifactSource` / `MaterialObject` (생활유물·식기·가구·간행물 실물 Fact) |
| 30 | `시대경_사료모음/01_표로_보기/03_국립중앙박물관_유리건판.csv` | 1 | 38,170행 (14MB) | **`INPUT_FACT`** | 국중박 · KOGL-1 | `PhotoSource` (경성·종로·건축·복식·풍속 유리건판 메타) |
| 31 | `시대경_사료모음/01_표로_보기/04_국립중앙도서관_책목록.csv` | 1 | 137,776행 (41MB) | **`INPUT_FACT`** | 국중도 | `Publication` (1920년대 경성 출판 서적·연도별 실존 도서 카탈로그 Fact) |
| 32 | `시대경_사료모음/01_표로_보기/05_잡지_기사목록.csv` (= `05_DB_원본/원자료/근현대잡지_기사목록.csv`) | 2 | 53,628행 (25MB) | `EXCLUDED_RAW` *(집계 Fact만)* | 국편 비영리 학술연구용 | 기사 원문·목록 재배포 제외. **잡지별 실제 발행 시작/종료월(`개벽` 마지막 발행호 등) 구조화 메타 Fact**만 `CC_BY_NC_Internal`로 추출 |
| 33 | `시대경_사료모음/01_표로_보기/06_국가유산청.csv` (= `05_DB_원본/원자료/국가유산청.json`) | 2 | 1,359건 (3.5MB) | **`INPUT_FACT`** | 국가유산청 | `BuiltStructure` / `ArtifactSource` (서울 문화유산 메타) |
| 34 | `시대경_사료모음/01_표로_보기/07_민족문화대백과_목록.csv` (= `05_DB_원본/원자료/민족문화대백과_일제강점기_목록.csv`) | 2 | 2,247행 (1.1MB) | **`INPUT_FACT`** *(목록 메타)* | 표제어·정의·URL 메타 | `HistoricalSource` / 제도·건축·문화 개체 연도·정의 Fact |
| 35 | `시대경_사료모음/01_표로_보기/08_팀_사료표.csv` (= `시트_기술문화.csv` + `시트_연도별사료.csv`) | 3 | 150행 | **`BLIND_GT`** *(검수 확인)* | 팀 편집 시트 | `1926년 있음/없음`, `장면에서 쓸 방법` 판단 컬럼 포함 → **Strict Zero-Leakage 기본안: 입력 배제** |
| 36 | `시대경_사료모음/01_표로_보기/09_1926년_신문기사_전체.csv` + `10_1926년_10월1일_앞뒤_신문.csv` + `신문기사_1926.csv.gz` | 3 | 269,612행 | **`INPUT_FACT`** *(10번 중복)* | 국중도 KOGL-1 | 10번 `신문 제목.csv`와 동일 원천 — 중복 파싱 방지 위해 단일 소스(`신문 제목.csv`)로 통합 파싱 |
| 37 | `시대경_사료모음/01_표로_보기/11_단성사_배치표.csv` (= `시트_1926배치표.csv`) | 2 | 27행 | **`BLIND_GT`** | 팀 배치 결론 | **입력 KG 완전 배제** → Step 5 블라인드 평가 보조 정답지 |
| 38 | `시대경_사료모음/01_표로_보기/12_단성사_건물과_관객_자료.csv` (= `단성사_장면후보.csv`) | 2 | 31행 | **`BLIND_GT`** | 팀 선정·배제 결론 | **입력 KG 완전 배제** → Step 5 블라인드 평가(배제 정확도 등) 정답지 |
| 39 | `시대경_사료모음/02_기준_사진/*` (24장 + `사진_출처.csv`) | 25 | ~3.4MB | `EXCLUDED_RAW` | 팀 선별 + 신문사진 3건 저작권 미확인 | 저장소·입력 제외 (KOGL-1 원천 메타는 28번/20번에서 직접 수집) |
| 40 | `시대경_사료모음/03_옛_지도/` 중 **고지도 원본 6장** (`1917_경성지형도`, `1920년대초_네거리`, `1920년대초_도심`, `1927_종로일대`, `1930년무렵`, `1936_대경성정도`) | 6 | 2.8MB | **`INPUT_FACT`** | 서울역사박물관 · **KOGL-1** | `MapSource` + GCP 위경도 정합 기준 레이어 (1917/1920s/1927 정합, 1930/1936은 시대 변화 비교용) |
| 41 | `시대경_사료모음/03_옛_지도/1927_경성시가도_팀_장소표시.png` | 1 | 1.8MB | **`BLIND_GT`** | 팀 넘버링 도면 | **입력 완전 배제** |
| 42 | `시대경_사료모음/04_정리_문서/*` (4편: `1926_단성사_네거리_고증_기준.docx`, `1926_들어갈_공간과_내부_요소.docx`, `4_회의_정리.docx`, `다섯_집_물건_60가지.pdf`) | 4 | 249KB | **`BLIND_GT`** | 맨파워 최종 정리 결론 | **입력 KG 100% 배제 · Step 5 블라인드 평가 공식 정답지** |
| 43 | `시대경_사료모음-2/05_DB_원본/사료DB.sqlite` + `README.md` + `원자료/` 잔여 (`민족문화대백과_본문*.csv`, `서울역사아카이브.json`, `유리건판.json`, `국립중앙도서관_도서.json.gz`, `직접추가.csv`) | 9 | ~246MB | `EXCLUDED_RAW` *(SQLite/본문)* | 대용량 바이너리 + 대백과 본문 이용조건 미확인 | `민족문화대백과_본문*.csv` 및 `사료DB.sqlite` 바이너리 저장소 제외. 구조화 JSON(`서울역사아카이브.json`, `유리건판.json`, `도서.json.gz`)은 28~31번 CSV와 동일 원천이므로 CSV 단일 파이프라인으로 중복 없이 파싱 |

> [!NOTE]
> **외부 구조화 파일 확인 필요 (`world/layout/shops_1924.json` · `TEAM.md`)**:
> 지침에 언급된 팀 저장소(`sidaegyeong`)의 `world/layout/shops_1924.json`(1924 실존 가게 31곳)과 `TEAM.md`(`place_id`/`item_id`, `+z=남쪽` 좌표 규약)은 `/Users/bae/Documents/27-1/해커톤/raw` 내부에 포함되어 있지 않습니다(로컬 형제 폴더에는 `backend_handoff/`만 존재). Step 2 진입 전 해당 파일 경로 또는 저장소 연결 여부를 확인해 주시면 정식 `INPUT_FACT` 및 어댑터 규격으로 즉시 연동합니다.

---

## 3. RAW ↔ 온톨로지(1급 RDF) ↔ 9단계 정방향 파이프라인 매핑표

기존 `facadeSpecJson` / `interiorSpecJson` / `costumeSpecJson` / `behaviorSpecJson` / `varianceSpecJson` JSON 블롭과 Python 도메인 상수를 **1급 RDF 트리플**로 승격하고, **단성사 150×150m** 원천 Fact를 공식 9단계 파이프라인의 각 단계로 직접 매핑합니다.

| RAW 입력 Fact 소스 (단성사·종로·경성 1차 사료) | 대상 HSO 온톨로지 클래스 (1급 RDF) | 신규/정규화 핵심 속성 (JSON 블롭·하드코딩 대체) | 1차 추출/적재 단계 | 추론·합성·검증 소비 단계 |
|---|---|---|---|---|
| `03_옛_지도` (KOGL-1 원본 6장) + `NDL 전사_주요도로폭_20-42번.csv` | `hso:TargetBlock`, `hso:MapSource`, `hso:Road`, `hso:Alley`, `hso:Waterway`, `hso:Bridge`, `hso:TransitTrack` | `hso:wgs84Lat/Lon`, `geo:asWKT`, `hso:roadBearingDeg`, `hso:roadWidthM`, `hso:sidewalkWidthM`, `hso:intersectsWith`, `hso:spansWaterway`, `hso:carriesTrack` | **Stage 2** (로컬 파서) → **Stage 3** (RDF 구축) | **Stage 4** (포함·인접 추론) → **Stage 5** (보행/원경 분리) → **Stage 7a** (지형·도로·수로) → **Stage 8** (SAT 침범 검증) |
| `01_서울역사아카이브_사진과지도` + `03_유리건판` + `06_국가유산청` + `Skydive_*.csv` + *(외부 `shops_1924.json`)* | `hso:Building`, `hso:EnterableBuilding`, `hso:ExteriorOnlyBuilding`, `hso:HorizonLandmark`, `hso:Roof`, `hso:Wall`, `hso:Window`, `hso:Entrance`, `hso:Signboard`, `hso:InteriorSpace` | `hso:hasPart` (1급 부재 연결), `hso:storyCount`, `hso:roofType`, `hso:wallMaterial`, `hso:signboardScript`, `hso:buildingRole`, `hso:replacesStructure` *(신규)* | **Stage 2** (`virtual_llm` 확장점 / 초기 로컬 파서) → **Stage 3** | **Stage 4** (불연속·추정표기의무) → **Stage 5** (후보집합) → **Stage 6** (동시대 SPARQL 통계 일반화) → **Stage 7b** (건축 배치·외관·내부) |
| `02_서울역사박물관_유물` + `유물.csv` + `04_국립중앙도서관_책목록` + `05_잡지_기사목록`(발행기간 집계) + `e뮤지엄` 서지 | `hso:MaterialObject` (`Furniture`, `Publication`, `FoodAndUtensil`, `EverydayItem`, `Equipment`, `Vehicle`), `hso:AbsentObjectSlot` | `hso:publicationStatus` (`Published`/`Suspended`/`Confiscated`/`Discontinued` — *신규*), `hso:validFrom`/`validTo`, `hso:allowedInBuildingRole`, `hso:priceValueKRW` | **Stage 2** → **Stage 3** | **Stage 5** (시공간 유효 필터) → **Stage 6** (공백·폐간 추론) → **Stage 7c** (객체 배치) → **Stage 7d** (객체 ID 기준 7종 Function 바인딩) |
| `서울 날씨.csv` (365일) + `KOSIS 통계`(인구·주택·임금·물가·영업소·영업정지·도서관·전력) + `NDL 전차승하차·차량·흥행장` | `hso:WeatherObservation`, `hso:LightingProfile`, `hso:SurfaceProfile`, `hso:StatisticalObservation`, `hso:DemographicGroup`, `hso:CostumeNorm`, `hso:MovementPattern` | `hso:tempAvgC`, `hso:precipMm`, `hso:cloudCoverTenths`, `hso:luxBaseline`, `hso:surfaceCondition`, `hso:statCategory/Year/Value/Unit`, `hso:populationRatio`, `hso:transitBoardingCount` | **Stage 2** → **Stage 3** | **Stage 6** (동시대 업종·인구 통계 집계) → **Stage 7c** (인물·행동/이동·환경 배치) → **Stage 7d** (`compare` 계층·시기 비교 카드) |
| `사건_36년사` + `연표` + `신문 제목` + `신문색인 7주제` + `원문확인_목록` + `문서.csv` + `신문별_상태와_결호` | `hso:HistoricalEvent`, `hso:RegulatoryRule`, `hso:ExclusionConstraint`, `hso:EvidenceGap` | `hso:isDiscontinuityEvent` (1급 RDF 활성화), `hso:discontinuityDomain` *(신규)*, `hso:gapCause` (`confiscated`/`missing_archive`/`suspended`) | **Stage 2** → **Stage 3** | **Stage 4** (불연속·포함 전파) → **Stage 5** (배제규칙·결호 구분) → **Stage 7d** (`trigger_event` 사건 호출) → **Stage 8** (SHACL 시대착오 차단) |
| 모든 사료 공통 (`Skydive_*`, `사진 설명`, `출처_안내`, `민족문화대백과 목록`) | `hso:HistoricalSource` 하위 6종, `hso:DateSemantics`, `hso:LicensePolicy`, `hso:InteractionFunctionType` *(신규 7종)* | `CaptureOrEventDate` *(어휘 버그 수정)*, `PublicationDate`, `RevisionPrintDate`, `UnknownPlaceholderRange`, `KOGL1`/`KOGL4`/`PublicDomain`/`CC_BY_NC_Internal`, `publishOk`, `exposesRealPersonPII` | **Stage 3** (출처·라이선스·PII 부착) | **Stage 4** (`UnverifiedDateSource`/`DerivativeProhibitedSource` 자동 분류) → **Stage 7d** (`open_source` 게이트) → **Stage 8** (저작권·PII 차단) |

---

## 4. 공식 9단계 정방향 추론 파이프라인 상세 설계안 (Stage 1–9)

초안 13개에 국한하지 않고, `REFACTORING_DIRECTIVE.md` Section 1의 **9단계 인과적 정방향 파이프라인**을 공식 연산 경계로 채택합니다. 각 단계·서브모듈은 `BaseNodeExecutor`를 상속해 **최소 선행 산출물만으로 단건 독립 실행·부분 재연산**이 가능합니다.

```mermaid
flowchart TD
    S1["Stage 1 · 사료 (RAW 1차 원천 데이터)<br/>단성사 150m 관련 KOGL-1 고지도·NDL·KOSIS·기상·유물·신문색인·결호"]
    S2["Stage 2 · 개체 / 속성 / 관계 추출<br/>[virtual_llm 슬롯 | 초기: 로컬 결정론 파서]"]
    S3["Stage 3 · 지식그래프 구축 (RDF Fact KG)<br/>[local_symbolic 고정: 1급 RDF 정규화 · 동일개체 식별 · 출처/라이선스 부착]"]
    S4["Stage 4 · 온톨로지 기반 관계 추론 (OWL 2 RL)<br/>[local_symbolic 고정: 포함·인접·불연속·추정표기의무·라이선스 자동 추론]"]
    S5["Stage 5 · 공간 제약 및 후보 도출<br/>[local_symbolic 고정: 시공간 필터 · 배제규칙 · 보행/원경 분리 · 허용 후보집합]"]
    S6["Stage 6 · 일반화 및 공백 추론<br/>[virtual_llm 슬롯 | 초기: KG 동시대 사례 SPARQL 통계 집계]"]

    subgraph S7["Stage 7 · 배치 결정 (공간 계층별 합성 서브모듈) [virtual_llm 슬롯 | 초기: 로컬 결정론 합성]"]
        S7a["7a. 지형·도로·수로·교량"]
        S7b["7b. 건축물 배치·외관·내부 구획 (1급 RDF 부재)"]
        S7c["7c. 객체·인물·행동/이동·환경 배치"]
        S7d["7d. Function 바인딩 (확정 객체 ID 기준 7종 기능 부여)"]
        S7a --> S7b --> S7c --> S7d
    end

    S8["Stage 8 · 고증 검증 (W3C SHACL + 공간/통합 정합성 가드레일)<br/>[local_symbolic 강제 고정: 시대착오·저작권·PII·도로/수로 침범 차단]"]
    S9["Stage 9 · 블루프린트 출력 (렌더링 공정용 IR)<br/>[local_symbolic 고정: SpatialBlueprint IR + GeoJSON + 팀 world/ 어댑터]"]

    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7a
    S7d --> S8
    S8 -. "위반 발생 시 사유 피드백 재연산" .-> S6
    S8 -. "배치/객체/기능 위반 시 피드백 재연산" .-> S7b
    S8 -- "검증 통과" --> S9
```

### 9단계별 실행 모드 · 독립 실행 입출력 · 기존 초안 13개 매핑표

| 공식 단계 | 모듈 / 서브모듈 | 실행 모드 | 독립 실행 입력 (선행 최소 의존) | 핵심 연산 및 탈하드코딩 설계 | 기존 13개 초안 흡수 관계 |
|---|---|---|---|---|---|
| **Stage 1** | RAW Fact Registry | 데이터 레이어 | `raw/` 57개 `INPUT_FACT` 파일 | `BLIND_GT`(정답지)·`EXCLUDED_RAW`(원문) 자동 차단 매니페스트 | *(신설 — Data Leakage 원천 차단)* |
| **Stage 2** | Fact Extractor | **`virtual_llm` 슬롯** *(초기: 로컬 파서)* | Stage 1 파일 스트림 | 정형 CSV/JSON 파싱 + 추후 비정형 기사/설명문에서 개체·속성·관계 추출을 위한 `VirtualLLMClient` 슬롯 제공 | *(신설 — 비정형 추출 확장점)* |
| **Stage 3** | RDF Fact KG Builder | `local_symbolic` **(고정)** | Stage 2 추출 레코드 | JSON 블롭 해체 → 1급 RDF 트리플 생성, 중복 사진/사건 동일개체(`owl:sameAs`/URI 병합), `DateSemantics`·`LicensePolicy`·`publishOk` 부착, `archive_evidence_kg` 정식 통합 | *(기존 `build_kg.py` 수기 900줄 대체)* |
| **Stage 4** | OWL 2 RL Reasoner | `local_symbolic` **(고정)** | Stage 3 RDF Graph + `hso_core.ttl` | `spatiallyContains` 전이, `locatedIn` 체인, `RequiresDisclosureEntity`, `UnverifiedDateSource`, `DerivativeProhibitedSource`, `replacesStructure`/`isDiscontinuityEvent` 관계 추론 | *(기존 파이프라인 초기화 내장 → 명시 단계 승격)* |
| **Stage 5** | Constraint & Candidate Resolver | `local_symbolic` **(고정)** | Stage 4 추론 KG + `(space_id, target_date/era, user_overrides)` | Allen 구간 시공간 필터, `ExclusionConstraint` 상속, `EvidenceGap`(결호) vs `Confirmed Absence` 분리, 보행(150m)/원경(`horizon_only`) 분리, 역할별 허용 객체 후보집합 산출 | *(기존 Node 1·2·6에 흩어진 필터링 로직 통합)* |
| **Stage 6** | Generalization & Gap Reasoner | **`virtual_llm` 슬롯** *(초기: SPARQL 통계 집계)* | Stage 4 KG + Stage 5 후보/공백 목록 | Python 업종 템플릿·불연속 상수 **전면 삭제**. 동시대·동일 권역 실제 사례(`shops_1924`, KOSIS 영업소, NDL 흥행장 등) SPARQL 집계로 최빈 유형·`[min, typical, max]` 변이 범위 산출 + `isDiscontinuityEvent` 장벽 초과 유추 차단 | 기존 Node 3 (구조물 일반화) 전면 개편 |
| **Stage 7a** | Placement: Terrain & Infra | `local_symbolic` *(선택 `virtual_llm`)* | Stage 5 공간 후보 + KOGL-1 고지도 GCP | 1927/1920s 고지도 GCP 정합 + NDL 도로폭 실측 기반 도로·골목·수로(북영천)·교량(파자교)·전차궤도 WGS84/로컬 좌표 확정 | 기존 Node 1 (지리·지형) |
| **Stage 7b** | Placement: Buildings, Exterior & Interior | **`virtual_llm` 슬롯** *(초기: 로컬 결정론)* | Stage 5 + Stage 6 + Stage 7a + 사용자 오버라이드 | 확정 건물 + 공백 일반화 필지(`custom_map_lots` 포함) 배치, 1급 RDF 부재(`Roof`/`Wall`/`Window`/`Entrance`/`Signboard`) 외관 합성, **출입 가능(`enterable`) 지정 건물 한정** 내부 구획·동선·허용 객체 스코프 확정 | 기존 Node 2 (배치) + Node 4 (외관) + Node 5 (내부) 계층 통합 |
| **Stage 7c** | Placement: Objects, Actors, Behaviors & Environment | **`virtual_llm` 슬롯** *(초기: 로컬 결정론)* | Stage 5 + Stage 6 + Stage 7a + Stage 7b | ① 건물 세팅 허용 범위 내 유물·요리·서적·`AbsentObjectSlot` 배치 ② KOSIS 인구/임금·NDL 전차통계 기반 인물·복식·이동동선·규칙 도출 ③ `서울 날씨.csv`+천문+전력/노면 Fact 기반 `LightingProfile`/`SurfaceProfile` 계산 *(하드코딩 `if "bukchon"` 삭제)* | 기존 Node 6 (객체) + Node 7 (인물) + Node 8 (행동) + Node 10 (환경) 통합 |
| **Stage 7d** | Placement: Function Binding *(7종 표준 기능)* | **`virtual_llm` 슬롯** *(초기: 로컬 결정론)* | **Stage 7b(내부 공간) + Stage 7c(확정 객체 ID)** + Stage 4 KG | **내부 공간과 객체 생성 완료 후 확정된 `객체 ID` 기준**으로 `hso:InteractionFunctionType` 7종 기능 유형 자동 바인딩 (아래 상세표 참조) | 기존 Node 9 (Function API) 규격화 |
| **Stage 8** | Historical & Spatial Verification Guardrail | `local_symbolic` **(강제 고정)** | Stage 4 + Stage 5 + Stage 7a–7d | **추후 `live_llm` 환각 차단용 결정론 가드레일**: W3C SHACL(시대착오·불연속·미상연도 Confirmed·추정표기 누락·KOGL4 3D 파생·PII 노출) + 2D SAT OBB 도로/수로 침범·방위 편차·객체 스코프 검증. 위반 시 사유와 함께 **Stage 6 또는 7로 피드백 재연산** | 기존 Node 11 (고증 검증) + Node 12 (통합 검증) 통합 가드레일 |
| **Stage 9** | Blueprint Compiler & World Adapter | `local_symbolic` **(고정)** | Stage 7a–7d + Stage 8 검증 인증서 | `SpatialBlueprint IR` + `RFC 7946 GeoJSON (EPSG:4326)` + `PromptEnvelope` 감사 로그 + **팀 `sidaegyeong` `world/` 어댑터(`+z=남쪽` 변환, `place_id`/`item_id` 매핑)** 출력 | 기존 Node 13 (블루프린트 생성) + 팀 월드 어댑터 신설 |

### Stage 7d — Function API 7종 표준 기능 유형 (`hso:InteractionFunctionType`) 바인딩 규칙

`hso_core.ttl`에 7종 `owl:NamedIndividual`로 정의하고, **Stage 7c에서 확정된 객체 ID**와 KG 근거를 기준으로 1개 이상의 기능을 자동 부여합니다.

| 표준 기능 ID | 기능명 | KG 자동 바인딩 조건 (도메인 무관 일반 규칙) | 거버넌스 / 가드레일 연동 |
|---|---|---|---|
| `show_info` | 관련 정보 표시 | 모든 배치된 `MaterialObject`, `EnterableBuilding`, `HorizonLandmark`, `AbsentObjectSlot` 기본 부여 | `epistemic_tier`·`disclosure_badge` 필수 포함 |
| `open_source` | 사료 원문 열람 | `hso:supportedBy` / `hso:generalizedFrom` 사료에 유효한 `hso:sourceUrl` 존재 시 부여 | **`publishOk`·`LicensePolicy` 게이트**: 비공개/CC BY-NC 재배포 금지 원문은 본문 직접 노출 차단, 허용 범위 내 링크·서지만 제공 |
| `inspect_object` | 객체 상세 관찰 | `hso:MaterialObject` 중 박물관 유물(`ArtifactSource`)·세부 형태/재질 메타 보유 객체에 부여 | `KOGL4` 출처의 3D 텍스처 가공 금지 경고 병기 |
| `change_state` | 객체 상태·외형 변경 | 가변 상태 속성(`hso:hasStateVariant` 또는 `Equipment`/`LightingProfile` 연동 개체, 예: 점등/소등, 개폐, 조리 전/후) 보유 시 부여 | 상태 변경 전후 모두 시대 유효성 검증 |
| `show_process` | 제조·조리 과정 표시 | `hso:FoodAndUtensil` 또는 제작 공정 메타(`hso:productionProcessNote`) 연결 객체에 부여 | 공정 근거 사료·추정 표기 분리 |
| `compare` | 계층별·시기별 차이 비교 | 동일 `category` 또는 `replacesStructure` / 복수 `priceValueKRW`·`wageDailySen`·`DemographicGroup` 대비 관계 존재 시 부여 (예: 당대 임금 대비 가격 비교, 건물 신축 전후, 주거 계층 대비) | 비교 대상 양측의 `DateSemantics` 명시 |
| `trigger_event` | 특정 사건·상황 호출 | `hso:HistoricalEvent` 또는 `hso:RegulatoryRule`와 연결된 객체·장소(예: 개봉 기사, 전단 압수, 폐간 빈자리, 법령 공포)에 부여 | 사건 발생일(`validFrom`)과 현재 장면 시점 일치 여부 검증 |

---

## 5. Step 2 착수 전 사용자 검수 확인 사항 (3건)

1. **`08_팀_사료표.csv` (`시트_기술문화` + `시트_연도별사료`) 처리 정책**
   - **(권장 · Strict Zero-Leakage)**: 판단 컬럼(`1926년 있음/없음`, `장면에서 쓸 방법`) 누수를 원천 봉쇄하기 위해 **입력 KG에서 전면 배제**하고, 1차 원천(`민족문화대백과 목록`, `연표`, `사건_36년사`, `통계`, `NDL`)에서만 도입연도·불연속 Fact 추출 — 이대로 진행할까요?
2. **외부 팀 구조화 파일 (`world/layout/shops_1924.json`, `TEAM.md`) 경로**
   - 현재 `/Users/bae/Documents/27-1/해커톤/raw` 내부에 없어 확인이 필요합니다. 로컬 경로를 알려주시거나, 없으면 Step 2는 현재 `raw/` 내 KOGL-1 고지도 + NDL + KOSIS + 아카이브 1차 Fact만으로 구축하고 Step 5 월드 어댑터는 `backend_handoff/` 규약 + `+z=남쪽` 변환 인터페이스 기준으로 구현해도 될까요?
3. **공식 9단계 정방향 파이프라인(`Stage 1`–`9`, `Stage 7a`–`7d` + Function 7종 표준 기능) 매핑안 승인 여부**
   - 위 매핑안을 기준으로 Step 2(원천 Fact ETL 재구축 + `archive_evidence_kg` 통합 + 1급 RDF 정규화)에 진입해도 될지 확정해 주세요.
