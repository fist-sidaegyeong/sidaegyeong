"""W3C OWL 2 RL Reasoner (owlrl) + SHACL Validator (pyshacl) integration for HSO."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Dict, Any, Optional

from rdflib import Graph, Namespace, RDF, RDFS, OWL
import owlrl
from pyshacl import validate as shacl_validate

HSO = Namespace("https://w3id.org/hso/core#")
SH = Namespace("http://www.w3.org/ns/shacl#")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ONTOLOGY_PATH = PROJECT_ROOT / "ontology" / "hso_core.ttl"
DEFAULT_SHACL_PATH = PROJECT_ROOT / "shacl" / "hso_shapes.ttl"


@dataclass
class ReasoningReport:
    triples_before: int
    triples_after: int
    inferred_triples: int
    inferred_disclosure_entities: List[str] = field(default_factory=list)
    inferred_unverified_sources: List[str] = field(default_factory=list)
    inferred_nd_sources: List[str] = field(default_factory=list)
    transitive_containment_pairs: int = 0


@dataclass
class ShaclReport:
    conforms: bool
    violations: List[Dict[str, str]] = field(default_factory=list)
    warnings: List[Dict[str, str]] = field(default_factory=list)
    report_text: str = ""


def load_core_ontology(path: Optional[Path] = None) -> Graph:
    g = Graph()
    g.parse(str(path or DEFAULT_ONTOLOGY_PATH), format="turtle")
    return g


def load_shacl_shapes(path: Optional[Path] = None) -> Graph:
    g = Graph()
    g.parse(str(path or DEFAULT_SHACL_PATH), format="turtle")
    return g


def run_owl2_rl_reasoner(
    data_graph: Graph,
    ontology_graph: Optional[Graph] = None,
    inplace: bool = False,
) -> tuple[Graph, ReasoningReport]:
    """Run W3C standard OWL 2 RL + RDFS closure via owlrl."""
    ont = ontology_graph if ontology_graph is not None else load_core_ontology()
    working = data_graph if inplace else Graph()
    if not inplace:
        for prefix, ns in data_graph.namespaces():
            working.bind(prefix, ns)
        for triple in data_graph:
            working.add(triple)
    for triple in ont:
        working.add(triple)

    before = len(working)
    owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(working)
    after = len(working)

    disclosure_entities = sorted(
        str(s) for s in working.subjects(RDF.type, HSO.RequiresDisclosureEntity)
        if not isinstance(s, type(None)) and str(s).startswith("http")
    )
    unverified_sources = sorted(
        str(s) for s in working.subjects(RDF.type, HSO.UnverifiedDateSource)
        if str(s).startswith("http")
    )
    nd_sources = sorted(
        str(s) for s in working.subjects(RDF.type, HSO.DerivativeProhibitedSource)
        if str(s).startswith("http")
    )
    containment_pairs = sum(1 for _ in working.triples((None, HSO.spatiallyContains, None)))

    report = ReasoningReport(
        triples_before=before,
        triples_after=after,
        inferred_triples=after - before,
        inferred_disclosure_entities=disclosure_entities,
        inferred_unverified_sources=unverified_sources,
        inferred_nd_sources=nd_sources,
        transitive_containment_pairs=containment_pairs,
    )
    return working, report


def run_shacl_validation(
    data_graph: Graph,
    ontology_graph: Optional[Graph] = None,
    shapes_graph: Optional[Graph] = None,
    use_owlrl_inference: bool = True,
) -> ShaclReport:
    """Validate an RDF graph against HSO W3C SHACL shapes (with optional OWL-RL inference)."""
    ont = ontology_graph if ontology_graph is not None else load_core_ontology()
    shapes = shapes_graph if shapes_graph is not None else load_shacl_shapes()

    conforms, results_graph, results_text = shacl_validate(
        data_graph,
        shacl_graph=shapes,
        ont_graph=ont,
        inference="owlrl" if use_owlrl_inference else "none",
        abort_on_first=False,
        allow_infos=True,
        allow_warnings=True,
        meta_shacl=False,
        advanced=True,
    )

    violations: List[Dict[str, str]] = []
    warnings: List[Dict[str, str]] = []
    for res in results_graph.subjects(RDF.type, SH.ValidationResult):
        severity = results_graph.value(res, SH.resultSeverity)
        focus = results_graph.value(res, SH.focusNode)
        msg = results_graph.value(res, SH.resultMessage)
        shape = results_graph.value(res, SH.sourceShape)
        entry = {
            "focus_node": str(focus) if focus else "",
            "message": str(msg) if msg else "",
            "shape": str(shape) if shape else "",
            "severity": str(severity).split("#")[-1] if severity else "Violation",
        }
        if severity == SH.Warning:
            warnings.append(entry)
        else:
            violations.append(entry)

    return ShaclReport(
        conforms=bool(conforms),
        violations=violations,
        warnings=warnings,
        report_text=results_text,
    )


if __name__ == "__main__":
    ont = load_core_ontology()
    inferred, r = run_owl2_rl_reasoner(Graph(), ont)
    print(f"Core ontology loaded: {r.triples_before} triples -> OWL 2 RL closure: {r.triples_after} (+{r.inferred_triples} inferred)")
    s_rep = run_shacl_validation(Graph(), ont)
    print(f"Empty ABox SHACL conforms: {s_rep.conforms}")
