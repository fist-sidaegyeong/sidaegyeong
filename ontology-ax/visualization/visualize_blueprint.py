"""Generate interactive standalone 2D 150x150m Blueprint Map HTML from compiled SpatialBlueprint JSONs."""
from __future__ import annotations

import json
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUTPUTS_DIR = PROJECT_ROOT / "outputs"


def build_compact_dataset() -> dict:
    files = {
        "danseongsa_1920s_mid": OUTPUTS_DIR / "danseongsa_generalized_blueprint.json",
        "bonjeong_1920s_mid": OUTPUTS_DIR / "bonjeong_blueprint.json",
        "yukuijeon_late_joseon": OUTPUTS_DIR / "yukuijeon_blueprint.json",
    }
    models = {}
    for key, fp in files.items():
        if fp.exists():
            models[key] = json.loads(fp.read_text(encoding="utf-8"))
    scorecard = {}
    sc_path = OUTPUTS_DIR / "danseongsa_scorecard.json"
    if sc_path.exists():
        scorecard = json.loads(sc_path.read_text(encoding="utf-8"))
    generality = {}
    gen_path = OUTPUTS_DIR / "generality_report.json"
    if gen_path.exists():
        generality = json.loads(gen_path.read_text(encoding="utf-8"))
    return {"models": models, "scorecard": scorecard, "generality": generality}


if __name__ == "__main__":
    ds = build_compact_dataset()
    out_json = OUTPUTS_DIR / "blueprint_viewer_bundle.json"
    out_json.write_text(json.dumps(ds, ensure_ascii=False), encoding="utf-8")
    print(f"Bundled {len(ds['models'])} spatial blueprint models -> {out_json} ({out_json.stat().st_size:,} bytes)")
