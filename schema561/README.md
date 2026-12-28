# 시대경 | 심사용 데이터 구조

1920~1930년 자료를 다룬다. 심사위원은 이 문서와 두 SQL만으로 구조를 확인할 수 있다. 아래 값은 모두 합성 예시다. 실제 사료나 고증 결과는 포함하지 않았다.

## 한 물건의 근거를 따라가기

1926-10-01 저녁, 단성사 앞에서 책방 뒤로 이동한다. 두 곳은 별도 장소다. 책방 뒤의 책 한 권(item_book_nim)에 자료 두 건을 연결해 본다.

|자료 ID|기관·번호|연도·판본|책과의 관계|처리|
|---|---|---|---|---|
|src_031|가상기관 7|1926 v1|inferred 추정|공개 보류|
|src_032|가상기관 7|1927 v1|hold 미확인|공개 보류|

번호가 같아도 두 기록을 남긴다. 1927년 자료만으로 1926년 장면의 사실을 확정할 수 없다. 이 예시에서는 관람 DB에 아무 행도 넣지 않는다. 별도의 승인 완료 상황이라면 책 설명 아래 지정 링크 두 개를 position 1, 2 순서로 보여 준다.

## 팀 자료실 · sidaegyeong-archive

그림에서 1 → N은 왼쪽 한 행에 오른쪽 여러 행이 연결된다는 뜻이다.

    place 1 → N item 1 → N evidence N ← 1 source
                                          ├ 1 → N region
                                          └ 1 → N batch_source

|표|열과 의미|
|---|---|
|place|place_id 장소 키, label 이름, scene 장면 시각|
|item|item_id 물건 키, place_id 장소, label 물건명|
|source|source_id 자료 키, institution 기관, native_id 원천 번호, year 연도, edition 판본, sha256 원본 파일 해시|
|source 검수·권리 열|review 검수 상태, cloud 클라우드 저장, team 팀 조회, publish 공개, model 모델 전송, rights_basis 허락 근거|
|region|source_id, page 쪽, zone 영역 좌표 또는 all이 복합 키다. original 대조 원문, ocr 인식문, interpretation 해석을 구분한다.|
|batch_source|batch_id 작업 회차와 source_id 조합은 한 번만 기록한다.|
|evidence|item_id와 source_id 조합마다 relation을 hold, inferred, confirmed(확인) 중 하나로 기록한다.|

기관·번호·연도·판본·해시가 모두 같으면 기존 ID를 재사용한다. 해시나 시기가 다르면 덮어쓰지 않고 차이를 검토한다. DB 원본과 보기용 ZIP의 목록에는 같은 source_id를 쓴다. ZIP 자체 해시로 ID를 바꾸지 않는다.

## 관람 전시 · sidaegyeong-public

    place 1 → N item 1 → N item_source N ← 1 source

|표|열과 의미|
|---|---|
|place|place_id 장소 키, label 공개 장소명|
|item|item_id 물건 키, place_id 장소, description 승인 설명|
|source|source_id 자료 키, url 승인된 공개 사료 주소|
|item_source|item_id와 source_id가 복합 키다. position은 물건 안에서 중복 없는 양의 표시 순서다.|

## 누가 무엇을 볼 수 있나

서준만 쓴다. 검수 기본값은 hold이고 네 권리는 각각 0(보류)이다. 1은 해당 목적만 허용하며 근거가 필요하다. 클라우드 적재 전 로컬에서 cloud=1과 review=approved를 확인한다. 외부 OCR·모델 전송은 별도 허락을 확인한다. 로그인한 팀원은 team=1인 검수 완료 자료만 조회한다. 공개하려면 publish=1, 검수 완료, 관계 confirmed, 전시 문구와 링크의 별도 승인이 모두 필요하다. 관람객에게는 선택한 물건에 연결된 링크만 순서대로 제공한다. 전체 목록과 검색은 제공하지 않는다.

이 경계는 운영 조건이다. DDL은 로그인, 권한 판정, 두 DB 간 승인 확인을 수행하지 않는다. 접근 제어를 검증하기 전에는 DB를 열지 않는다. 심사위원에게 접근키를 주지 않는다.

이 세 파일은 기존에 적용된 561 구조를 심사 때 확인하는 자료다. 원격에서 SQL을 다시 실행하지 않는다. 검수 대기 자료용 확장은 별도 작업이다. 저장이 허용된 본문과 확인한 물건 관계부터 적재하고 대량 색인은 이후에 진행한다.
