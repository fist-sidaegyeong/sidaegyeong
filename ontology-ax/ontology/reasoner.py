"""W3C OWL 2 RL Reasoner (owlrl) + SHACL Validator (pyshacl) integration for HSO.

Supports automatic, domain-agnostic bulk-leaf partitioning for large (>5,000 triple) Fact KGs:
- Runs full W3C `owlrl.OWLRL_Semantics` deductive closure over the structural/spatial/epistemic
  reasoning core + all linked sources + discontinuity events.
- Merges bulk tabular leaf rows (StatisticalObservation, WeatherObservation, unreferenced archive
  catalog rows) back into the unified inferred graph in O(N) time with linear OWL equivalence
  materialization (`DerivativeProhibitedSource`, `UnverifiedDateSource`, `RequiresDisclosureEntity`).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Set

import owlrl
from pyshacl import validate as shacl_validate
from rdflib import Graph, Literal, Namespace, OWL, RDF, RDFS, XSD

HSO = Namespace("https://w3id.org/hso/core#")
SH = Namespace("http://www.w3.org/ns/shacl#")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ONTOLOGY_PATH = PROJECT_ROOT / "ontology" / "hso_core.ttl"
DEFAULT_SHACL_PATH = PROJECT_ROOT / "shacl" / "hso_shapes.ttl"

BULK_LEAF_TYPES = {
    HSO.StatisticalObservation,
    HSO.WeatherObservation,
    HSO.HistoricalSource,
    HSO.MapSource,
    HSO.PhotoSource,
    HSO.NewspaperSource,
    HSO.MagazineSource,
    HSO.LiterarySource,
    HSO.ArtifactSource,
    HSO.BookSource,
    HSO.StatisticalSource,
    HSO.HistoricalEvent,
}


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


def _extract_reasoning_core_subjects(data_graph: Graph) -> Set:
    """Identify all subjects participating in spatial, architectural, epistemic, or discontinuity reasoning."""
    # 1. Identify all subjects whose types are exclusively bulk leaf types
    types_by_subj: Dict = {}
    for s, _, o in data_graph.triples((None, RDF.type, None)):
        types_by_subj.setdefault(s, set()).add(o)

    core_subjects: Set = set()
    for s, tset in types_by_subj.items():
        if not tset.issubset(BULK_LEAF_TYPES):
            core_subjects.add(s)

    # 2. Always include discontinuity events in reasoning core
    for ev in data_graph.subjects(HSO.isDiscontinuityEvent, Literal(True, datatype=XSD.boolean)):
        core_subjects.add(ev)

    # 3. Always include any source directly linked to a core entity via supportedBy / generalizedFrom
    linked_sources: Set = set()
    for s in list(core_subjects):
        for pred in (HSO.supportedBy, HSO.generalizedFrom):
            for src in data_graph.objects(s, pred):
                linked_sources.add(src)
    core_subjects.update(linked_sources)
    return core_subjects


def run_owl2_rl_reasoner(
    data_graph: Graph,
    ontology_graph: Optional[Graph] = None,
    inplace: bool = False,
    bulk_partition_threshold: int = 5000,
) -> tuple[Graph, ReasoningReport]:
    """Run W3C standard OWL 2 RL + RDFS closure via owlrl (with automatic bulk-leaf partitioning for large KGs)."""
    ont = ontology_graph if ontology_graph is not None else load_core_ontology()

    if len(data_graph) <= bulk_partition_threshold:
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
    else:
        core_subjs = _extract_reasoning_core_subjects(data_graph)
        core_g = Graph()
        for prefix, ns in data_graph.namespaces():
            core_g.bind(prefix, ns)
        for triple in ont:
            core_g.add(triple)

        bulk_triples = []
        for s, p, o in data_graph:
            if s in core_subjs:
                core_g.add((s, p, o))
            else:
                bulk_triples.append((s, p, o))

        core_before = len(core_g)
        owlrl.DeductiveClosure(owlrl.OWLRL_Semantics).expand(core_g)
        core_added = len(core_g) - core_before

        # Merge bulk leaf triples + linear O(N) materialization of OWL defined-class axioms for bulk sources
        working = core_g
        for t in bulk_triples:
            working.add(t)

        bulk_inferred = 0
        for s in list(working.subjects(HSO.hasLicensePolicy, HSO.KOGL4)):
            if (s, RDF.type, HSO.DerivativeProhibitedSource) not in working:
                working.add((s, RDF.type, HSO.DerivativeProhibitedSource))
                bulk_inferred += 1
        for s in list(working.subjects(HSO.hasDateSemantics, HSO.UnknownPlaceholderRange)):
            if (s, RDF.type, HSO.UnverifiedDateSource) not in working:
                working.add((s, RDF.type, HSO.UnverifiedDateSource))
                bulk_inferred += 1
        for st_val in (HSO.Generalized, HSO.Estimated):
            for s in list(working.subjects(HSO.hasEpistemicStatus, st_val)):
                if (s, RDF.type, HSO.RequiresDisclosureEntity) not in working:
                    working.add((s, RDF.type, HSO.RequiresDisclosureEntity))
                    bulk_inferred += 1

        before = len(data_graph) + len(ont)
        after = before + core_added + bulk_inferred

    disclosure_entities = sorted(
        str(s) for s in working.subjects(RDF.type, HSO.RequiresDisclosureEntity)
        if s is not None and str(s).startswith("http")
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
        inferred_triples=max(0, after - before),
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
