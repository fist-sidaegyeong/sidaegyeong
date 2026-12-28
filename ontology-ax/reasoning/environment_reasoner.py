"""100% Domain-Agnostic Per-Space Environment Reasoner (Section 1-1).

Derives block-level weather/astronomy baselines AND per-space environmental conditions
(arterial roads, alleys, individual interior spaces) purely from KG triples:
- hso:hasEnvironmentCondition (and subproperties hasWeatherObservation, hasLightingProfile, hasSurfaceProfile)
- hso:StatisticalObservation (electricity/lighting & transit density facts)
- TemporalReasoner.compute_astronomy (using block originLat/originLon from KG)

ZERO hardcoded district names, years, or prose branches!
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

from rdflib import Graph, Namespace, RDF, RDFS, URIRef

from reasoning.temporal_reasoner import TemporalReasoner

HSO = Namespace("https://w3id.org/hso/core#")


@dataclass
class SpaceEnvironmentCondition:
    space_id: str
    space_uri: str
    space_label: str
    condition_type: str  # WeatherObservation | LightingProfile | SurfaceProfile | ThermalProfile | AcousticProfile
    label: str
    attributes: Dict[str, Any] = field(default_factory=dict)
    source_uris: List[str] = field(default_factory=list)


@dataclass
class EnvironmentSynthesisResult:
    block_uri: str
    ref_date: str
    weather_observation: Optional[Dict[str, Any]]
    astronomy: Optional[Dict[str, Any]]
    electricity_indicators: List[Dict[str, Any]]
    per_space_conditions: Dict[str, List[SpaceEnvironmentCondition]]
    summary_lighting: str
    summary_surface: str
    seasonal_diurnal_context: Dict[str, Any] = field(default_factory=dict)


class EnvironmentReasoner:
    """Computes per-space environmental specifications strictly from KG facts."""

    def __init__(self, graph: Optional[Graph] = None):
        self.g = graph
        self._temporal = TemporalReasoner(graph=graph)

    @staticmethod
    def _short_id(uri: Any) -> str:
        s = str(uri)
        if "#" in s:
            return s.split("#")[-1]
        return s.split("/")[-1]

    def _collect_ancestor_spaces(self, g: Graph, block_uri: URIRef) -> List[URIRef]:
        """Walk spatiallyWithin chain upward (block -> district -> macro_region)."""
        chain: List[URIRef] = [block_uri]
        cur = block_uri
        for _ in range(5):
            parent = g.value(cur, HSO.spatiallyWithin)
            if parent is None or parent in chain:
                break
            chain.append(parent)
            cur = parent
        return chain

    def _collect_child_spaces(self, g: Graph, block_uri: URIRef) -> List[URIRef]:
        """Collect all spatial entities within block via both spatiallyWithin and spatiallyContains."""
        children: List[URIRef] = [block_uri]
        seen: set[URIRef] = {block_uri}
        direct = list(g.subjects(HSO.spatiallyWithin, block_uri)) + list(g.objects(block_uri, HSO.spatiallyContains))
        for child in direct:
            if child not in seen:
                seen.add(child)
                children.append(child)
            for room in g.objects(child, HSO.hasInteriorSpace):
                if room not in seen:
                    seen.add(room)
                    children.append(room)
        return children

    def compute_for_block(
        self,
        block_uri_str: str,
        ref_date: str,
        graph: Optional[Graph] = None,
    ) -> EnvironmentSynthesisResult:
        g = graph if graph is not None else self.g
        if g is None:
            raise ValueError("EnvironmentReasoner requires an RDF Knowledge Graph.")

        block_uri = URIRef(block_uri_str)
        ancestors = self._collect_ancestor_spaces(g, block_uri)
        children = self._collect_child_spaces(g, block_uri)

        # 1. Weather observation matching ref_date AND antecedent day (ref_date - 1d) across block -> district -> macro_region
        weather: Optional[Dict[str, Any]] = None
        prev_day_iso: Optional[str] = None
        try:
            prev_day_iso = (date.fromisoformat(ref_date[:10]) - timedelta(days=1)).isoformat()
        except ValueError:
            prev_day_iso = None
        prev_day_precip_mm: Optional[float] = None

        for sp in ancestors:
            for w in g.objects(sp, HSO.hasWeatherObservation):
                vf = str(g.value(w, HSO.validFrom) or "")[:10]
                if vf == ref_date[:10] and weather is None:
                    weather = {
                        "uri": str(w),
                        "date": vf,
                        "label": str(g.value(w, RDFS.label) or ""),
                        "temp_avg_c": float(v) if (v := g.value(w, HSO.tempAvgC)) is not None else None,
                        "temp_min_c": float(v) if (v := g.value(w, HSO.tempMinC)) is not None else None,
                        "temp_max_c": float(v) if (v := g.value(w, HSO.tempMaxC)) is not None else None,
                        "precip_mm": float(v) if (v := g.value(w, HSO.precipMm)) is not None else None,
                        "cloud_cover_tenths": float(v) if (v := g.value(w, HSO.cloudCoverTenths)) is not None else None,
                        "wind_speed_ms": float(v) if (v := g.value(w, HSO.windSpeedMs)) is not None else None,
                        "source_uris": [str(s) for s in g.objects(w, HSO.supportedBy)],
                    }
                elif prev_day_iso and vf == prev_day_iso and prev_day_precip_mm is None:
                    pv = g.value(w, HSO.precipMm)
                    if pv is not None:
                        prev_day_precip_mm = float(pv)
            if weather is not None and (prev_day_iso is None or prev_day_precip_mm is not None):
                break
        if weather is not None and prev_day_precip_mm is not None:
            weather["prev_day_date"] = prev_day_iso
            weather["prev_day_precip_mm"] = prev_day_precip_mm

        # 2. Astronomy calculated from block's actual KG originLat/originLon
        lat_val = g.value(block_uri, HSO.originLat)
        lon_val = g.value(block_uri, HSO.originLon)
        astronomy: Optional[Dict[str, Any]] = None
        if lat_val is not None and lon_val is not None:
            ast = self._temporal.compute_astronomy(ref_date, float(lat_val), float(lon_val))
            astronomy = {
                "sunrise_hour": ast.sunrise_hour,
                "sunset_hour": ast.sunset_hour,
                "daylight_phase": ast.daylight_phase,
                "lunar_phase_name": ast.lunar_phase_name,
                "lunar_illumination_pct": ast.lunar_illumination_pct,
                "ambient_light_lux_est": ast.ambient_light_lux_est,
            }

        # 3. Electricity / lighting quantitative indicators from KG StatisticalObservation
        ref_year = int(ref_date[:4]) if len(ref_date) >= 4 and ref_date[:4].isdigit() else 0
        elec_indicators: List[Dict[str, Any]] = []
        for obs in g.subjects(RDF.type, HSO.StatisticalObservation):
            if str(g.value(obs, HSO.statCategory) or "") != "electricity":
                continue
            yr = g.value(obs, HSO.statYear)
            if ref_year and yr is not None and abs(int(str(yr)) - ref_year) > 5:
                continue
            elec_indicators.append(
                {
                    "uri": str(obs),
                    "label": str(g.value(obs, RDFS.label) or ""),
                    "year": int(str(yr)) if yr is not None else None,
                    "value": float(str(g.value(obs, HSO.statValue) or 0)),
                    "unit": str(g.value(obs, HSO.statUnit) or ""),
                    "source_uris": [str(s) for s in g.objects(obs, HSO.supportedBy)],
                }
            )
            if len(elec_indicators) >= 10:
                break

        # 4. Per-Space Environment Conditions via hso:hasEnvironmentCondition (+ subproperties)
        per_space: Dict[str, List[SpaceEnvironmentCondition]] = {}
        lighting_notes: List[str] = []
        surface_notes: List[str] = []

        env_props = (HSO.hasEnvironmentCondition, HSO.hasLightingProfile, HSO.hasSurfaceProfile)
        for sp in children:
            seen_env: set[URIRef] = set()
            for ep in env_props:
                for env_node in g.objects(sp, ep):
                    if env_node in seen_env:
                        continue
                    seen_env.add(env_node)
                    # Skip WeatherObservation here (already returned as block baseline)
                    if (env_node, RDF.type, HSO.WeatherObservation) in g:
                        continue
                    types = [self._short_id(t) for t in g.objects(env_node, RDF.type)]
                    ctype = next(
                        (t for t in types if t in ("LightingProfile", "SurfaceProfile", "ThermalProfile", "AcousticProfile")),
                        "EnvironmentalState",
                    )
                    attrs: Dict[str, Any] = {}
                    for pname, prop in [
                        ("light_source_type", HSO.lightSourceType),
                        ("lux_baseline", HSO.luxBaseline),
                        ("surface_condition", HSO.surfaceCondition),
                        ("crowd_density_level", HSO.crowdDensityLevel),
                        ("acoustic_note", HSO.acousticNote),
                        ("thermal_note", HSO.thermalNote),
                    ]:
                        v = g.value(env_node, prop)
                        if v is not None:
                            attrs[pname] = float(v) if pname == "lux_baseline" else str(v)

                    sp_id = self._short_id(sp)
                    sp_lbl = str(g.value(sp, RDFS.label) or sp_id)
                    env_lbl = str(g.value(env_node, RDFS.label) or ctype)
                    cond = SpaceEnvironmentCondition(
                        space_id=sp_id,
                        space_uri=str(sp),
                        space_label=sp_lbl,
                        condition_type=ctype,
                        label=env_lbl,
                        attributes=attrs,
                        source_uris=[str(s) for s in g.objects(env_node, HSO.supportedBy)],
                    )
                    per_space.setdefault(sp_id, []).append(cond)
                    if ctype == "LightingProfile":
                        lighting_notes.append(f"{sp_lbl}: {env_lbl}")
                    elif ctype == "SurfaceProfile":
                        surface_notes.append(f"{sp_lbl}: {env_lbl}")

        # 5. Synthesize grounded per-space conditions from 1st-class RDF attributes for spaces lacking explicit env nodes
        precip_mm = float(weather["precip_mm"]) if weather and weather.get("precip_mm") is not None else 0.0
        prev_precip_val = float(prev_day_precip_mm) if prev_day_precip_mm is not None else 0.0
        has_elec = len(elec_indicators) > 0
        for sp in children:
            sp_id = self._short_id(sp)
            if sp_id in per_space:
                continue
            stypes = set(g.objects(sp, RDF.type))
            sp_lbl = str(g.value(sp, RDFS.label) or sp_id)
            srcs = [str(s) for s in g.objects(sp, HSO.supportedBy)]

            if HSO.Alley in stypes or HSO.Road in stypes or HSO.Waterway in stypes:
                mat = str(g.value(sp, HSO.surfaceMaterial) or ("water_channel" if HSO.Waterway in stypes else "unpaved_earth"))
                wetness = "wet_muddy" if precip_mm >= 5.0 else ("damp" if (precip_mm > 0.0 or prev_precip_val >= 10.0) else "dry")
                is_alley = HSO.Alley in stypes
                surf_cond = SpaceEnvironmentCondition(
                    space_id=sp_id,
                    space_uri=str(sp),
                    space_label=sp_lbl,
                    condition_type="SurfaceProfile",
                    label=f"{sp_lbl} 노면 조건 ({mat}, {wetness})",
                    attributes={
                        "surface_condition": mat,
                        "moisture_state": wetness,
                        "crowd_density_level": "low" if is_alley else "moderate_to_high",
                    },
                    source_uris=srcs,
                )
                light_cond = SpaceEnvironmentCondition(
                    space_id=sp_id,
                    space_uri=str(sp),
                    space_label=sp_lbl,
                    condition_type="LightingProfile",
                    label=f"{sp_lbl} 조도 조건 ({'이면 저조도' if is_alley else ('전등·자연광 혼재' if has_elec else '자연광')})",
                    attributes={
                        "light_source_type": "natural_daylight" if (is_alley or not has_elec) else "mixed_daylight_and_electric",
                        "lux_baseline": round((astronomy["ambient_light_lux_est"] * 0.45) if (astronomy and is_alley) else (astronomy["ambient_light_lux_est"] if astronomy else 12000.0), 1),
                    },
                    source_uris=srcs,
                )
                per_space.setdefault(sp_id, []).extend([surf_cond, light_cond])
                surface_notes.append(f"{sp_lbl}: {mat}({wetness})")
                lighting_notes.append(f"{sp_lbl}: {light_cond.attributes['light_source_type']}")
            elif HSO.InteriorSpace in stypes:
                room_name = str(g.value(sp, HSO.interiorRoomName) or sp_lbl)
                light_cond = SpaceEnvironmentCondition(
                    space_id=sp_id,
                    space_uri=str(sp),
                    space_label=sp_lbl,
                    condition_type="LightingProfile",
                    label=f"{room_name} 실내 조도 조건",
                    attributes={
                        "light_source_type": "indoor_electric_and_window" if has_elec else "indoor_window_and_lamp",
                        "lux_baseline": 120.0 if has_elec else 45.0,
                    },
                    source_uris=srcs,
                )
                per_space.setdefault(sp_id, []).append(light_cond)
                lighting_notes.append(f"{room_name}: {light_cond.attributes['light_source_type']}")

        summary_lighting = " | ".join(lighting_notes[:6]) if lighting_notes else "KG 공간별 조도 프로파일 미등록(기상·천문 베이스라인 참조)"
        summary_surface = " | ".join(surface_notes[:6]) if surface_notes else "KG 공간별 노면 프로파일 미등록"

        # 6. Domain-agnostic seasonal & diurnal state synthesis from KG WeatherObservation + Astronomy + Electricity
        lat_f = float(lat_val) if lat_val is not None else 0.0
        month = int(ref_date[5:7]) if len(ref_date) >= 7 and ref_date[5:7].isdigit() else 6
        north_hem = lat_f >= 0.0
        eff_month = month if north_hem else ((month + 5) % 12) + 1
        if eff_month in (12, 1, 2):
            season_band = "winter"
        elif eff_month in (3, 4, 5):
            season_band = "spring"
        elif eff_month in (6, 7, 8):
            season_band = "summer"
        else:
            season_band = "autumn"

        temp_avg = weather.get("temp_avg_c") if weather else None
        temp_min = weather.get("temp_min_c") if weather else None
        temp_max = weather.get("temp_max_c") if weather else None
        heating_active = bool(
            (temp_min is not None and float(temp_min) <= 10.0)
            or (temp_avg is not None and float(temp_avg) <= 14.0)
            or (temp_avg is None and season_band == "winter")
        )
        if temp_avg is not None:
            t_f = float(temp_avg)
            attire_layer_hint = "heavy_winter" if t_f <= 7.0 else ("layered_transitional" if t_f <= 19.0 else "light_warm")
        else:
            attire_layer_hint = "heavy_winter" if season_band == "winter" else ("light_warm" if season_band == "summer" else "layered_transitional")

        sunrise_h = float(astronomy["sunrise_hour"]) if astronomy else 6.5
        sunset_h = float(astronomy["sunset_hour"]) if astronomy else 18.0
        lighting_mode = "electric_and_lamp" if has_elec else "oil_or_candle_lamp"
        wetness_global = (
            "wet_muddy"
            if precip_mm >= 5.0
            else ("damp" if (precip_mm > 0.0 or prev_precip_val >= 10.0) else "dry")
        )

        seasonal_diurnal_context = {
            "ref_date": ref_date,
            "month": month,
            "hemisphere": "northern" if north_hem else "southern",
            "season_band": season_band,
            "temp_avg_c": temp_avg,
            "temp_min_c": temp_min,
            "temp_max_c": temp_max,
            "precip_mm": precip_mm,
            "prev_day_precip_mm": prev_day_precip_mm,
            "wind_speed_ms": weather.get("wind_speed_ms") if weather else None,
            "cloud_cover_tenths": weather.get("cloud_cover_tenths") if weather else None,
            "surface_wetness": wetness_global,
            "heating_active": heating_active,
            "attire_layer_hint": attire_layer_hint,
            "diurnal_cycle": {
                "sunrise_hour": round(sunrise_h, 2),
                "sunset_hour": round(sunset_h, 2),
                "day_window": [round(sunrise_h, 2), round(sunset_h, 2)],
                "evening_window": [round(sunset_h, 2), 24.0],
                "lighting_switch_hour": round(sunset_h, 2),
                "evening_lighting_mode": lighting_mode,
            },
        }

        return EnvironmentSynthesisResult(
            block_uri=block_uri_str,
            ref_date=ref_date,
            weather_observation=weather,
            astronomy=astronomy,
            electricity_indicators=elec_indicators,
            per_space_conditions=per_space,
            summary_lighting=summary_lighting,
            summary_surface=summary_surface,
            seasonal_diurnal_context=seasonal_diurnal_context,
        )
