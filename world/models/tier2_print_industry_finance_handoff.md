# Tier 2 인쇄·제조·염직·금융 6동 GLB 인계서 (`11_shops_print_industry.md`)

- **기준 시점:** 1926년 10월 1일 초가을(`秋晴`) 낮(오후) & 저녁(19:00~20:30) 2개 시간대 전환
- **제작·검수:** 시대경 시각화팀 (이준엽)
- **총 자산:** GLB 6동 (합계 `813.6 KiB` / `0.79 MiB`, Draco L6 + WebP PBR) + 메타데이터 JSON 6건 + 독립 `item_*` 17개
- **구현 범위:** 전원 Tier 2 외관 중심(`enterable: false`, `__spawn` 0건, `__collider`·`__focus`·PR #20 `extras` 완비)

## 포함 건물 및 독립 `item_*` 목록

| Layout ID | 공식 `place_id` | 파일 크기 | 독립 `item_*` 노드 | 낮/저녁 전환 노드 |
|---|---|---:|---|---|
| `#4` | `place_gyeongseong_soap` | 127.7 KiB | `item_soap_crates_barrels`, `item_soap_creek_drying_yard`, `item_soap_sign_chimney` | `__exterior_day`/`__exterior_evening` + `__lamp_evening` |
| `#5` | `place_heungmundang_print` | 134.1 KiB | `item_heungmundang_paper_cart`, `item_heungmundang_press_window`, `item_heungmundang_sign` | `__shutter_day`/`__shutter_evening` + `__lamp_evening` |
| `#8` | `place_gwangmunsa_print` | 100.5 KiB | `item_gwangmunsa_proof_rack`, `item_gwangmunsa_sign` | `__shutter_day`/`__shutter_evening` + `__lamp_evening` |
| `#14` | `place_jongno_credit_union` | 136.0 KiB | `item_credit_union_board`, `item_credit_union_shutter_lamp`, `item_credit_union_sign` | `__shutter_day`/`__shutter_evening` + `__lamp_evening` |
| `#24` | `place_dongyang_dyeing` | 164.2 KiB | `item_dongyang_drying_rack`, `item_dongyang_dye_bolts`, `item_dongyang_gate_sign` | `__exterior_day`/`__exterior_evening` + `__lamp_evening` |
| `#25` | `place_jungang_print` | 151.2 KiB | `item_jungang_paper_bales`, `item_jungang_press_window`, `item_jungang_print_sign` | `__exterior_day`/`__exterior_evening` + `__lamp_evening` |

## 1926-10-01 5대 고증 준수 사항
1. **`#4 경성석감제조소`:** 지도상 흐린 앞 두 자(`京城`)를 억지로 새기지 않고 간판은 `石鹼製造所` 단독 표기, 대형 공장 대신 개천변 소규모 작업장·5.8m 소형 굴뚝으로 구현.
2. **`#8 광문사인쇄소`:** 1907년 대구 광문사·조선광문회와 별개의 1920년대 경성 돈화문로 인쇄소로 구분.
3. **`#14 종로금융조합`:** 1937년 후기 사진(`자료 44808`) 직복사를 피하고 1920년대 중반 절충식 2층 체급으로 절제; 게시판에 **1926년 11월 1일 시행 예정 예금이율 인하 공고 미기재**; 저녁에는 1층 전면 폐문 후 현관 둥근 유리구 외등 1등만 점등.
4. **`#24 동양염직 주식회사`:** 1926년 1월 30일 대화재의 검게 불탄 폐허·그을음은 외관에 넣지 않고 정상 가동 복합 부지(모니터 천창 작업동 2채·염색 천 건조 마당)로 구현, 화재 사료는 정문 간판(`item_dongyang_gate_sign`) 메타데이터에 연계.
5. **`#25 중앙인쇄소`:** 3개 인쇄소 중 최대 장사동 공장형(38×20m)으로 `#8`(소형) < `#5`(대로변 2층) < `#25`(공장형) 3단계 체급 차별화 완료.
