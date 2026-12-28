"""Generate interactive standalone HTML & Mermaid visualizations for HSO OWL 2 ontology and KG."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Set

from rdflib import Graph, Namespace, RDF, RDFS, OWL

HSO = Namespace("https://w3id.org/hso/core#")
PROJECT_ROOT = Path(__file__).resolve().parent.parent


def short_name(uri) -> str:
    s = str(uri)
    if "#" in s:
        return s.split("#")[-1]
    return s.rstrip("/").split("/")[-1]


def extract_tbox_graph(ont_path: Path) -> Dict:
    g = Graph()
    g.parse(str(ont_path), format="turtle")

    classes: Dict[str, Dict] = {}
    for cls in g.subjects(RDF.type, OWL.Class):
        if not str(cls).startswith(str(HSO)):
            continue
        cid = short_name(cls)
        ko = next((str(l) for l in g.objects(cls, RDFS.label) if getattr(l, "language", None) == "ko"), cid)
        en = next((str(l) for l in g.objects(cls, RDFS.label) if getattr(l, "language", None) == "en"), cid)
        is_inferred = (cls, OWL.equivalentClass, None) in g
        classes[cid] = {
            "id": cid,
            "label_ko": ko,
            "label_en": en,
            "inferred": is_inferred,
            "group": _classify_group(cid, g, cls),
        }

    edges: List[Dict] = []
    # subClassOf edges
    for cls in g.subjects(RDF.type, OWL.Class):
        if not str(cls).startswith(str(HSO)):
            continue
        cid = short_name(cls)
        for parent in g.objects(cls, RDFS.subClassOf):
            if str(parent).startswith(str(HSO)):
                pid = short_name(parent)
                if pid in classes:
                    edges.append({"source": cid, "target": pid, "label": "subClassOf", "kind": "subclass"})

    # ObjectProperty edges
    for prop in g.subjects(RDF.type, OWL.ObjectProperty):
        if not str(prop).startswith(str(HSO)):
            continue
        pid = short_name(prop)
        domains = [short_name(d) for d in g.objects(prop, RDFS.domain) if str(d).startswith(str(HSO))]
        ranges = [short_name(r) for r in g.objects(prop, RDFS.range) if str(r).startswith(str(HSO))]
        traits = []
        if (prop, RDF.type, OWL.TransitiveProperty) in g:
            traits.append("T")
        if (prop, RDF.type, OWL.SymmetricProperty) in g:
            traits.append("S")
        if (prop, RDF.type, OWL.FunctionalProperty) in g:
            traits.append("F")
        lbl = f"{pid} [{','.join(traits)}]" if traits else pid
        for d in domains:
            for r in ranges:
                if d in classes and r in classes:
                    edges.append({"source": d, "target": r, "label": lbl, "kind": "objprop"})

    return {"nodes": list(classes.values()), "edges": edges}


def _classify_group(cid: str, g: Graph, cls) -> str:
    spatial = {"SpatialEntity", "MacroRegion", "District", "TargetBlock", "HorizonLandmark",
               "NaturalFeature", "Waterway", "BuiltStructure", "Road", "Alley", "Bridge",
               "TransitTrack", "UtilityPole", "Building", "EnterableBuilding", "ExteriorOnlyBuilding",
               "OpenAirZone", "InteriorSpace", "WalkableElement"}
    arch = {"ArchitecturalPart", "Roof", "Wall", "Window", "Entrance", "Signboard",
            "StructuralFrame", "InteriorFixture", "ArchitecturalArchetype"}
    obj = {"MaterialObject", "Furniture", "Publication", "FoodAndUtensil", "EverydayItem",
           "Vehicle", "AbsentObjectSlot", "InteractionFunction"}
    actor = {"SocialActor", "DemographicGroup", "CharacterRole", "CostumeNorm",
             "ActivityOrEvent", "HistoricalEvent", "DailyBehavior", "MovementPattern", "RegulatoryRule"}
    env = {"EnvironmentalState", "WeatherObservation", "LightingProfile", "SurfaceProfile"}
    meta = {"HistoricalSource", "MapSource", "PhotoSource", "NewspaperSource", "StatisticalSource",
            "LiterarySource", "ArtifactSource", "CuratedRuleSource", "EvidenceClaim",
            "ExclusionConstraint", "EvidenceGap", "GeneralizationRule", "SceneContext",
            "EpistemicStatus", "DateSemantics", "LicensePolicy",
            "RequiresDisclosureEntity", "UnverifiedDateSource", "DerivativeProhibitedSource"}
    if cid in spatial:
        return "spatial"
    if cid in arch:
        return "arch"
    if cid in obj:
        return "object"
    if cid in actor:
        return "actor"
    if cid in env:
        return "env"
    if cid in meta:
        return "meta"
    return "core"


def generate_mermaid(tbox: Dict) -> str:
    lines = ["classDiagram"]
    for n in tbox["nodes"]:
        tag = " <<inferred>>" if n["inferred"] else ""
        lines.append(f'    class {n["id"]}["{n["id"]} ({n["label_ko"]}){tag}"]')
    for e in tbox["edges"]:
        if e["kind"] == "subclass":
            lines.append(f'    {e["target"]} <|-- {e["source"]}')
        else:
            lines.append(f'    {e["source"]} --> {e["target"]} : {e["label"]}')
    return "\n".join(lines)


def generate_html_viewer(tbox: Dict, out_html: Path, abox_summary: Dict | None = None) -> None:
    payload = json.dumps({"tbox": tbox, "abox": abox_summary or {}}, ensure_ascii=False)
    html = f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<title>HSO OWL 2 Ontology & Knowledge Graph Visualizer</title>
<style>
  * {{ box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif; }}
  body {{ margin: 0; background: #0f172a; color: #e2e8f0; display: flex; height: 100vh; overflow: hidden; }}
  #sidebar {{ width: 320px; background: #1e293b; border-right: 1px solid #334155; padding: 18px; overflow-y: auto; }}
  h1 {{ font-size: 16px; margin: 0 0 8px; color: #38bdf8; }}
  .sub {{ font-size: 12px; color: #94a3b8; margin-bottom: 14px; }}
  .legend {{ display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }}
  .chip {{ font-size: 11px; padding: 4px 8px; border-radius: 999px; cursor: pointer; border: 1px solid transparent; }}
  .chip.active {{ border-color: #fff; }}
  #search {{ width: 100%; padding: 8px; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; margin-bottom: 12px; }}
  #details {{ background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 12px; font-size: 12px; line-height: 1.5; }}
  #canvas-wrap {{ flex: 1; position: relative; }}
  svg {{ width: 100%; height: 100%; cursor: grab; }}
  .stat {{ display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; }}
  .card {{ background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 10px; }}
  .card b {{ font-size: 18px; color: #38bdf8; display: block; }}
  .card span {{ font-size: 11px; color: #94a3b8; }}
</style>
</head>
<body>
<div id="sidebar">
  <h1>HSO OWL 2 온톨로지 시각화</h1>
  <div class="sub">Historical Space Ontology Core (W3C OWL 2 RL + SHACL + GeoSPARQL + PROV-O)</div>
  <div class="stat">
    <div class="card"><b id="n-cnt">0</b><span>OWL Classes</span></div>
    <div class="card"><b id="e-cnt">0</b><span>Relations / Axioms</span></div>
  </div>
  <input id="search" type="text" placeholder="클래스/속성 검색 (예: Building, Source)..." />
  <div class="legend" id="legend"></div>
  <div id="details">노드를 클릭하면 클래스 정의, 상위/하위 관계 및 연결된 ObjectProperty 공리가 표시됩니다.</div>
</div>
<div id="canvas-wrap"><svg id="svg"></svg></div>
<script>
const DATA = {payload};
const COLORS = {{
  core: '#94a3b8', spatial: '#38bdf8', arch: '#fb923c',
  object: '#a78bfa', actor: '#34d399', env: '#facc15', meta: '#f472b6'
}};
const GROUP_LABELS = {{
  core: '코어', spatial: '공간·지리', arch: '건축요소',
  object: '객체·기능', actor: '인물·행위', env: '환경', meta: '사료·고증·제약'
}};
const nodes = DATA.tbox.nodes;
const edges = DATA.tbox.edges;
document.getElementById('n-cnt').textContent = nodes.length;
document.getElementById('e-cnt').textContent = edges.length;

// Group radial layout
const groups = Object.keys(GROUP_LABELS);
const byGroup = {{}};
groups.forEach(g => byGroup[g] = []);
nodes.forEach(n => (byGroup[n.group] || byGroup.core).push(n));

const cx = 620, cy = 420;
const pos = {{}};
groups.forEach((g, gi) => {{
  const arr = byGroup[g];
  const angleBase = (gi / groups.length) * Math.PI * 2 - Math.PI / 2;
  const ringR = g === 'core' ? 0 : 280;
  const gcx = cx + Math.cos(angleBase) * ringR;
  const gcy = cy + Math.sin(angleBase) * ringR;
  arr.forEach((n, i) => {{
    const a = (i / Math.max(arr.length, 1)) * Math.PI * 2;
    const r = arr.length === 1 ? 0 : 55 + Math.min(arr.length * 6, 85);
    pos[n.id] = {{ x: gcx + Math.cos(a) * r, y: gcy + Math.sin(a) * r }};
  }});
}});

const svg = document.getElementById('svg');
let activeGroup = null;
let selectedId = null;

function render() {{
  const q = document.getElementById('search').value.trim().toLowerCase();
  const visible = new Set(nodes.filter(n => {{
    if (activeGroup && n.group !== activeGroup) return false;
    if (q && !(n.id.toLowerCase().includes(q) || n.label_ko.toLowerCase().includes(q))) return false;
    return true;
  }}).map(n => n.id));

  let html = '<defs><marker id="arr" viewBox="0 0 10 10" refX="18" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/></marker></defs>';
  edges.forEach(e => {{
    if (!visible.has(e.source) || !visible.has(e.target)) return;
    const p1 = pos[e.source], p2 = pos[e.target];
    const hi = selectedId && (e.source === selectedId || e.target === selectedId);
    const stroke = e.kind === 'subclass' ? (hi ? '#38bdf8' : '#334155') : (hi ? '#f472b6' : '#475569');
    const dash = e.kind === 'objprop' ? 'stroke-dasharray="4,3"' : '';
    html += `<line x1="${{p1.x}}" y1="${{p1.y}}" x2="${{p2.x}}" y2="${{p2.y}}" stroke="${{stroke}}" stroke-width="${{hi ? 2 : 1}}" ${{dash}} marker-end="url(#arr)" />`;
    if (hi && e.kind === 'objprop') {{
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      html += `<text x="${{mx}}" y="${{my}}" fill="#f9a8d4" font-size="10" text-anchor="middle">${{e.label}}</text>`;
    }}
  }});
  nodes.forEach(n => {{
    if (!visible.has(n.id)) return;
    const p = pos[n.id];
    const col = COLORS[n.group] || '#94a3b8';
    const isSel = selectedId === n.id;
    const r = n.inferred ? 13 : 10;
    const stroke = isSel ? '#ffffff' : (n.inferred ? '#facc15' : '#0f172a');
    html += `<g data-id="${{n.id}}" style="cursor:pointer">
      <circle cx="${{p.x}}" cy="${{p.y}}" r="${{r}}" fill="${{col}}" stroke="${{stroke}}" stroke-width="${{isSel ? 3 : 1.5}}" />
      <text x="${{p.x}}" y="${{p.y + r + 12}}" fill="#e2e8f0" font-size="10" text-anchor="middle">${{n.id}}</text>
    </g>`;
  }});
  svg.innerHTML = html;
  svg.querySelectorAll('g[data-id]').forEach(el => {{
    el.addEventListener('click', () => selectNode(el.getAttribute('data-id')));
  }});
}}

function selectNode(id) {{
  selectedId = id;
  const n = nodes.find(x => x.id === id);
  const parents = edges.filter(e => e.kind === 'subclass' && e.source === id).map(e => e.target);
  const children = edges.filter(e => e.kind === 'subclass' && e.target === id).map(e => e.source);
  const outProps = edges.filter(e => e.kind === 'objprop' && e.source === id).map(e => `${{e.label}} → ${{e.target}}`);
  const inProps = edges.filter(e => e.kind === 'objprop' && e.target === id).map(e => `${{e.source}} → ${{e.label}}`);
  document.getElementById('details').innerHTML = `
    <div style="color:${{COLORS[n.group]}};font-weight:700;font-size:14px">${{n.id}}</div>
    <div style="color:#94a3b8;margin-bottom:8px">${{n.label_ko}} / ${{n.label_en}} ${{n.inferred ? '⭐ OWL 2 추론 클래스' : ''}}</div>
    <b>상위 클래스:</b> ${{parents.join(', ') || 'Top/External'}}<br/>
    <b>하위 클래스:</b> ${{children.join(', ') || '없음'}}<br/>
    <b>발신 관계:</b><br/>${{outProps.map(x => '• ' + x).join('<br/>') || '없음'}}<br/>
    <b>수신 관계:</b><br/>${{inProps.map(x => '• ' + x).join('<br/>') || '없음'}}
  `;
  render();
}}

const legend = document.getElementById('legend');
groups.forEach(g => {{
  const btn = document.createElement('span');
  btn.className = 'chip';
  btn.style.background = COLORS[g] + '33';
  btn.style.color = COLORS[g];
  btn.textContent = GROUP_LABELS[g] + ' (' + byGroup[g].length + ')';
  btn.onclick = () => {{
    activeGroup = activeGroup === g ? null : g;
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    if (activeGroup) btn.classList.add('active');
    render();
  }};
  legend.appendChild(btn);
}});
document.getElementById('search').addEventListener('input', render);
render();
</script>
</body>
</html>"""
    out_html.write_text(html, encoding="utf-8")


if __name__ == "__main__":
    tbox = extract_tbox_graph(PROJECT_ROOT / "ontology" / "hso_core.ttl")
    out_dir = PROJECT_ROOT / "outputs"
    out_dir.mkdir(exist_ok=True)
    (out_dir / "hso_ontology_diagram.mmd").write_text(generate_mermaid(tbox), encoding="utf-8")
    generate_html_viewer(tbox, out_dir / "hso_ontology_viewer.html")
    print(f"Visualized {len(tbox['nodes'])} OWL classes and {len(tbox['edges'])} TBox edges.")
