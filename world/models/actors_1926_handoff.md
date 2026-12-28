# 1926-10-01 Jongno Street Crowd NPC Pack (14 Actors) Handoff

## Summary
- **Scope**: 14 historically-grounded 1926-10-01 Jongno / Donhwamun-ro / Danseongsa pedestrian & audience NPCs (`actor_01_elderly_gat` ~ `actor_14_young_girl`).
- **Source Basis**: Derived from the project's 1926 street people historical archive (`1926_거리_사람_사료.pdf`, National Folk Museum / National Museum of Korea archival photograph codes) and 14-character visual reference sheet.
- **Total Payload**: 14 individual Draco-compressed GLBs (`99.2–106.5 KiB` each, **1.41 MiB total**, `1,916–2,398 tris` per actor).
- **Shared Rig & Clips**:
  - 16-bone skeleton: `root`, `pelvis`, `spine`, `chest`, `neck`, `head`, `upper_arm.L/R`, `forearm.L/R`, `thigh.L/R`, `shin.L/R`, `foot.L/R`.
  - 4 looping NLA animations embedded in every GLB: `idle`, `walk`, `browse`, `sit`.
  - Front skirt/durumagi hems are skin-weighted across thigh/shin bones so `sit` drapes cleanly over 0.45 m Danseongsa wooden benches.
- **Loader & Scene Integration**:
  - Registered separately from the 43 building/terrain catalog in `web/src/lib/world-npc-schedule.ts` (`WORLD_ACTOR_ASSETS`) and loaded through `getWorldGlbLoadManager()` with `stage: "deferred"` (`priorityRank: 62..75`) so Stage 0 first-view loading and existing catalog tests remain completely unaffected.
  - Cloned per instance with `SkeletonUtils.clone`, raycasting disabled (`NOOP_RAYCAST`) so NPCs never block interactive building/item clicks, and scheduled by `diurnalPhase` (`"day" | "evening"`) across sidewalks, storefronts, Danseongsa plaza, 1F/2F auditorium benches, and the 1F East police inspection dais.

## Historical Attribution & Estimation Disclosure (`evidence_grade: "curated_or_estimated"`)
Per archival verification limits (1926 monochrome photographs):
1. **Color Reconstruction**: Exact dye hues of durumagi, hanbok skirts/jeogori, modern dresses, and police winter/autumn dark uniforms are curated/estimated reconstructions based on monochrome tone values and 1920s textile records.
2. **Rare & Contextual Constraints**:
   - `actor_10_modern_woman` (`양장 여성`, `entity_id: actor_modern_woman`) is capped at **≤ 1 active instance per diurnal phase** to reflect the rarity of Western-dressed Korean women on 1926 Jongno streets.
   - `actor_06_jige_carrier` (`지게꾼`) and `actor_07_rickshaw_puller` (`인력거꾼`) have `allow_indoor_seat: false` and are restricted to outdoor streets, lumber/night-market corridors, and theater/dining-house curb drop-offs.
   - `actor_13_police_officer` (`순사`, `entity_id: actor_japanese_minority`) occupies the SE/NW police box posts, street patrols, and the elevated 1F East Danseongsa police inspection seat (`item_danseong_police_seat`).
   - `actor_09_gisaeng` (`기생`) is scheduled around Myeongwolgwan / Gugilgwan / Yeolbinru primarily in `evening`.

## Actor Inventory
| # | Asset ID | Korean Label | Entity ID | Height (m) | Indoor Seat | Source Refs |
|---:|---|---|---|---:|:---:|---|
| 1 | `actor_01_elderly_gat` | 갓 쓴 노인 | `actor_korean_general` | 1.66 | Yes | 42529, 42324 |
| 2 | `actor_02_fedora_durumagi` | 중절모와 두루마기 | `actor_korean_general` | 1.70 | Yes | 42529, 42528 |
| 3 | `actor_03_dark_durumagi` | 검은 두루마기 | `actor_korean_general` | 1.71 | Yes | 42529, 36496 |
| 4 | `actor_04_suit_man` | 양복 | `actor_korean_general` | 1.72 | Yes | 241061, 241059 |
| 5 | `actor_05_topknot_laborer` | 상투 튼 노동자 | `actor_korean_general` | 1.68 | Yes | 42329, 41776 |
| 6 | `actor_06_jige_carrier` | 지게꾼 | `actor_korean_general` | 1.68 | No | 40609, 42387 |
| 7 | `actor_07_rickshaw_puller` | 인력거꾼 | `actor_korean_general` | 1.69 | No | 42373 |
| 8 | `actor_08_hanbok_woman` | 치마저고리 여성 | `actor_korean_general` | 1.56 | Yes | 42347, 37307 |
| 9 | `actor_09_gisaeng` | 기생 | `actor_korean_general` | 1.57 | Yes | 42990, 42715 |
| 10 | `actor_10_modern_woman` | 양장 여성 | `actor_modern_woman` | 1.58 | Yes (≤1/phase) | 240998, 47090 |
| 11 | `actor_11_female_student` | 여학생 | `actor_korean_general` | 1.54 | Yes | 43419, 43450 |
| 12 | `actor_12_male_student` | 남학생 | `actor_korean_general` | 1.66 | Yes | 42528, 28999, 43450, 47775 |
| 13 | `actor_13_police_officer` | 순사 | `actor_japanese_minority` | 1.73 | Yes (Police Seat) | 42854 |
| 14 | `actor_14_young_girl` | 여자아이 | `actor_korean_general` | 1.16 | Yes | 42331, 42781 |
