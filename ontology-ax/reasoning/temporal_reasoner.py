"""Era- and Location-Agnostic Temporal Reasoner (Allen Intervals, Season/Hour Windows, Astronomy, EvidenceGap)."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from rdflib import Graph, Namespace, RDF, RDFS

HSO = Namespace("https://w3id.org/hso/core#")


@dataclass
class AstronomicalState:
    date_iso: str
    local_hour: float
    latitude: float
    longitude: float
    tz_offset_hours: float
    sunrise_hour: float
    sunset_hour: float
    daylight_phase: str  # dawn, day, civil_twilight, night
    lunar_age_days: float
    lunar_illumination_pct: float
    lunar_phase_name: str
    moon_visible_at_hour: bool
    ambient_light_lux_est: float


@dataclass
class TemporalEvaluation:
    is_valid: bool
    allen_relation: str  # during, before, after, meets, open
    seasonal_active: bool = True
    hourly_active: bool = True
    exclusion_reason: Optional[str] = None
    absence_classification: Optional[str] = None  # CONFIRMED_ABSENCE | EVIDENCE_GAP | SEASONALLY_INACTIVE | HOUR_INACTIVE


class TemporalReasoner:
    """Computes Allen interval validity, seasonal/hourly windows, astronomy, and EvidenceGap checks."""

    def __init__(self, graph: Optional[Graph] = None):
        self.g = graph

    @staticmethod
    def parse_iso_date(val: Any) -> Optional[date]:
        if val is None:
            return None
        if isinstance(val, datetime):
            return val.date()
        if isinstance(val, date):
            return val
        s = str(val).strip()
        if not s:
            return None
        try:
            return date.fromisoformat(s[:10])
        except ValueError:
            return None

    @staticmethod
    def parse_scene_datetime(scene_dt: str) -> Tuple[date, float, float]:
        """Parse ISO-8601 datetime string -> (date, local_hour_float, tz_offset_hours)."""
        s = scene_dt.strip()
        if len(s) == 10:
            d = date.fromisoformat(s)
            return d, 12.0, 9.0
        dt = datetime.fromisoformat(s)
        tz_off = 9.0
        if dt.tzinfo is not None and dt.utcoffset() is not None:
            tz_off = dt.utcoffset().total_seconds() / 3600.0
        hour_f = dt.hour + dt.minute / 60.0 + dt.second / 3600.0
        return dt.date(), hour_f, tz_off

    @staticmethod
    def allen_point_interval(target: date, valid_from: Optional[date], valid_to: Optional[date]) -> Tuple[bool, str]:
        """Evaluate whether a target point-in-time falls within [valid_from, valid_to]."""
        if valid_from and valid_to and valid_from > valid_to:
            return False, "invalid_inverted_interval"
        if valid_from and target < valid_from:
            return False, "before"
        if valid_to and target > valid_to:
            return False, "after"
        if valid_from and target == valid_from:
            return True, "starts"
        if valid_to and target == valid_to:
            return True, "finishes"
        if valid_from or valid_to:
            return True, "during"
        return True, "open"

    @staticmethod
    def check_season_and_hour(
        target_date: date,
        local_hour: float,
        active_season_months: Optional[str] = None,
        active_hour_start: Optional[int] = None,
        active_hour_end: Optional[int] = None,
    ) -> Tuple[bool, bool, Optional[str]]:
        """Check seasonal month range (e.g. '4-10') and hourly window (e.g. 19..24)."""
        seasonal_ok = True
        hourly_ok = True
        reason: Optional[str] = None

        if active_season_months:
            spec = str(active_season_months).strip()
            allowed_months: List[int] = []
            for part in spec.split(","):
                part = part.strip()
                if "-" in part:
                    a, b = part.split("-", 1)
                    start_m, end_m = int(a), int(b)
                    if start_m <= end_m:
                        allowed_months.extend(range(start_m, end_m + 1))
                    else:
                        allowed_months.extend(list(range(start_m, 13)) + list(range(1, end_m + 1)))
                elif part.isdigit():
                    allowed_months.append(int(part))
            if allowed_months and target_date.month not in allowed_months:
                seasonal_ok = False
                reason = f"계절 비활성(허용 월: {spec}, 요청: {target_date.month}월)"

        if active_hour_start is not None and active_hour_end is not None:
            hs = float(active_hour_start)
            he = float(active_hour_end)
            if hs <= he:
                hourly_ok = hs <= local_hour <= he
            else:
                hourly_ok = local_hour >= hs or local_hour <= he
            if not hourly_ok:
                hr_msg = f"시간대 비활성(허용 시각: {int(hs):02d}:00~{int(he):02d}:00, 요청: {local_hour:.1f}시)"
                reason = f"{reason}; {hr_msg}" if reason else hr_msg

        return seasonal_ok, hourly_ok, reason

    def evaluate_entity_temporality(
        self,
        scene_dt: str,
        valid_from: Any = None,
        valid_to: Any = None,
        active_season_months: Optional[str] = None,
        active_hour_start: Optional[int] = None,
        active_hour_end: Optional[int] = None,
    ) -> TemporalEvaluation:
        target_d, local_h, _ = self.parse_scene_datetime(scene_dt)
        vf = self.parse_iso_date(valid_from)
        vt = self.parse_iso_date(valid_to)

        interval_ok, rel = self.allen_point_interval(target_d, vf, vt)
        if not interval_ok:
            reason = (
                f"시대착오(등장 이전: validFrom={vf} > {target_d})"
                if rel == "before"
                else f"소멸/금지 이후(validTo={vt} < {target_d})"
                if rel == "after"
                else f"시간 구간 역전({vf} > {vt})"
            )
            return TemporalEvaluation(
                is_valid=False,
                allen_relation=rel,
                seasonal_active=False,
                hourly_active=False,
                exclusion_reason=reason,
                absence_classification="CONFIRMED_ABSENCE",
            )

        s_ok, h_ok, win_reason = self.check_season_and_hour(
            target_d, local_h, active_season_months, active_hour_start, active_hour_end
        )
        if not s_ok:
            return TemporalEvaluation(
                is_valid=False,
                allen_relation=rel,
                seasonal_active=False,
                hourly_active=h_ok,
                exclusion_reason=win_reason,
                absence_classification="SEASONALLY_INACTIVE",
            )
        if not h_ok:
            return TemporalEvaluation(
                is_valid=False,
                allen_relation=rel,
                seasonal_active=True,
                hourly_active=False,
                exclusion_reason=win_reason,
                absence_classification="HOUR_INACTIVE",
            )
        return TemporalEvaluation(is_valid=True, allen_relation=rel, seasonal_active=True, hourly_active=True)

    @staticmethod
    def compute_astronomy(
        scene_dt: str,
        latitude: float = 37.571,
        longitude: float = 126.992,
    ) -> AstronomicalState:
        """NOAA-style solar sunrise/sunset + synodic lunar phase calculator for any era and location."""
        target_d, local_h, tz_off = TemporalReasoner.parse_scene_datetime(scene_dt)
        doy = target_d.timetuple().tm_yday

        # Solar declination & equation of time (Spencer approximation, accurate to ~2-3 min across centuries)
        gamma = 2.0 * math.pi * (doy - 1) / 365.0
        eqtime = 229.18 * (
            0.000075
            + 0.001868 * math.cos(gamma)
            - 0.032077 * math.sin(gamma)
            - 0.014615 * math.cos(2 * gamma)
            - 0.040849 * math.sin(2 * gamma)
        )
        decl = (
            0.006918
            - 0.399912 * math.cos(gamma)
            + 0.070257 * math.sin(gamma)
            - 0.006758 * math.cos(2 * gamma)
            + 0.000907 * math.sin(2 * gamma)
            - 0.002697 * math.cos(3 * gamma)
            + 0.00148 * math.sin(3 * gamma)
        )

        lat_rad = math.radians(latitude)
        zenith_rad = math.radians(90.833)
        cos_ha = (math.cos(zenith_rad) / (math.cos(lat_rad) * math.cos(decl))) - math.tan(lat_rad) * math.tan(decl)
        cos_ha = max(-1.0, min(1.0, cos_ha))
        ha_deg = math.degrees(math.acos(cos_ha))

        solar_noon_min = 720.0 - 4.0 * longitude - eqtime + tz_off * 60.0
        sunrise_hour = (solar_noon_min - ha_deg * 4.0) / 60.0
        sunset_hour = (solar_noon_min + ha_deg * 4.0) / 60.0

        if sunrise_hour - 0.5 <= local_h < sunrise_hour:
            phase = "dawn"
            lux = 150.0
        elif sunrise_hour <= local_h < sunset_hour:
            phase = "day"
            lux = 35000.0
        elif sunset_hour <= local_h < sunset_hour + 0.5:
            phase = "civil_twilight"
            lux = 30.0
        else:
            phase = "night"
            lux = 1.5

        # Synodic lunar cycle relative to known New Moon: 2000-01-06 18:14 UTC
        dt_utc = datetime(target_d.year, target_d.month, target_d.day, int(local_h) % 24, int((local_h % 1) * 60), tzinfo=timezone.utc)
        epoch_nm = datetime(2000, 1, 6, 18, 14, tzinfo=timezone.utc)
        days_since = (dt_utc - epoch_nm).total_seconds() / 86400.0 - (tz_off / 24.0)
        synodic = 29.53058867
        lunar_age = days_since % synodic
        illum = 50.0 * (1.0 - math.cos(2.0 * math.pi * lunar_age / synodic))

        if lunar_age < 1.85 or lunar_age > 27.68:
            phase_name = "삭(그믐/신월)"
        elif lunar_age < 5.54:
            phase_name = "초승달"
        elif lunar_age < 9.23:
            phase_name = "상현달"
        elif lunar_age < 12.92:
            phase_name = "상현망간달"
        elif lunar_age < 16.61:
            phase_name = "보름달(망)"
        elif lunar_age < 20.30:
            phase_name = "하현망간달"
        elif lunar_age < 23.99:
            phase_name = "하현달"
        else:
            phase_name = "그믐달"

        # Approximate moon rise/set hours: New moon rises ~06:00 sets ~18:00; each day shifts +0.81h
        moon_rise = (6.0 + lunar_age * (24.0 / synodic)) % 24.0
        moon_set = (moon_rise + 12.0) % 24.0
        if moon_rise < moon_set:
            moon_up = moon_rise <= local_h <= moon_set
        else:
            moon_up = local_h >= moon_rise or local_h <= moon_set
        moon_visible = moon_up and illum >= 5.0 and phase in ("night", "civil_twilight", "dawn")

        if phase == "night" and moon_visible:
            lux += 0.25 * (illum / 100.0)

        return AstronomicalState(
            date_iso=target_d.isoformat(),
            local_hour=round(local_h, 2),
            latitude=latitude,
            longitude=longitude,
            tz_offset_hours=tz_off,
            sunrise_hour=round(sunrise_hour, 2),
            sunset_hour=round(sunset_hour, 2),
            daylight_phase=phase,
            lunar_age_days=round(lunar_age, 2),
            lunar_illumination_pct=round(illum, 1),
            lunar_phase_name=phase_name,
            moon_visible_at_hour=moon_visible,
            ambient_light_lux_est=round(lux, 2),
        )

    def check_evidence_gaps(self, year: int) -> List[Dict[str, Any]]:
        """Query KG for historical EvidenceGaps (missing/confiscated newspapers) around a target year."""
        if self.g is None:
            return []
        gaps: List[Dict[str, Any]] = []
        for s in self.g.subjects(RDF.type, HSO.EvidenceGap):
            lbl = str(self.g.value(s, RDFS.label) or "")
            note = str(self.g.value(s, HSO.limitationNote) or "")
            if str(year) in lbl or abs(year - 1924) <= 2:
                gaps.append({"uri": str(s), "label": lbl, "note": note})
        return gaps
