"""Mode-aware corridor classification, fog-crawl disambiguation, and timeouts."""

from __future__ import annotations

import math
import os
from typing import Any

from backend.shelters import haversine_m

# Demo corridor waypoints: IIT Ropar (Rupnagar) -> Morinda -> Bassi Pathana -> Sirhind -> Patiala
CORRIDOR_WAYPOINTS: list[tuple[float, float]] = [
    (30.9686, 76.4733),  # IIT Ropar / Rupnagar
    (30.9552, 76.5184),  # Rupnagar Bypass NH-205
    (30.7931, 76.4956),  # Morinda
    (30.6924, 76.4041),  # Bassi Pathana
    (30.6350, 76.3840),  # Sirhind
    (30.3398, 76.4017),  # Patiala ISBT
]

MODE_CONFIG: dict[str, dict[str, Any]] = {
    "two_wheeler": {
        "live_timeout_s": 600,
        "off_route_m": 600.0,
        "fog_crawl_max_kmh": 28.0,
        "stop_speed_kmh": 3.0,
    },
    "bus": {
        "live_timeout_s": 900,
        "off_route_m": 900.0,
        "fog_crawl_max_kmh": 30.0,
        "stop_speed_kmh": 2.0,
    },
    "train": {
        "live_timeout_s": 1500,
        "off_route_m": 1500.0,
        "fog_crawl_max_kmh": 35.0,
        "stop_speed_kmh": 2.0,
    },
}


def get_timeout_seconds(mode: str, demo_preset: str | None = None) -> int:
    """Return Step Functions WaitForHeartbeat timeout in seconds."""
    if os.environ.get("TEST_MODE", "").strip().lower() in {"1", "true", "yes"}:
        return 20
    if demo_preset:
        return 120
    cfg = MODE_CONFIG.get(mode, MODE_CONFIG["two_wheeler"])
    return int(cfg["live_timeout_s"])


def _point_to_segment_distance_m(
    lat: float,
    lon: float,
    a_lat: float,
    a_lon: float,
    b_lat: float,
    b_lon: float,
) -> float:
    """Approximate planar projection in local meters for short highway segments."""
    ref_lat = math.radians((a_lat + b_lat) / 2.0)
    m_per_deg_lat = 111320.0
    m_per_deg_lon = 111320.0 * math.cos(ref_lat)

    px, py = (lon - a_lon) * m_per_deg_lon, (lat - a_lat) * m_per_deg_lat
    bx, by = (b_lon - a_lon) * m_per_deg_lon, (b_lat - a_lat) * m_per_deg_lat

    seg_len_sq = bx * bx + by * by
    if seg_len_sq <= 1e-6:
        return haversine_m(lat, lon, a_lat, a_lon)

    t = max(0.0, min(1.0, (px * bx + py * by) / seg_len_sq))
    proj_lon = a_lon + t * (b_lon - a_lon)
    proj_lat = a_lat + t * (b_lat - a_lat)
    return haversine_m(lat, lon, proj_lat, proj_lon)


def corridor_deviation_m(
    lat: float,
    lon: float,
    waypoints: list[tuple[float, float]] | None = None,
) -> float:
    """Return minimum distance in meters from (lat, lon) to the corridor polyline."""
    pts = waypoints or CORRIDOR_WAYPOINTS
    if len(pts) < 2:
        return 0.0
    best = float("inf")
    for idx in range(len(pts) - 1):
        d = _point_to_segment_distance_m(
            lat, lon, pts[idx][0], pts[idx][1], pts[idx + 1][0], pts[idx + 1][1]
        )
        if d < best:
            best = d
    return round(best, 1)


def compute_battery_drop_rate(
    prev_pct: float | None,
    curr_pct: float | None,
    prev_ts: float | None,
    curr_ts: float | None,
) -> float:
    """Return battery drop rate in %/min (positive means draining)."""
    if prev_pct is None or curr_pct is None or prev_ts is None or curr_ts is None:
        return 0.0
    elapsed_min = (curr_ts - prev_ts) / 60.0
    if elapsed_min <= 0.05:
        return 0.0
    drop = float(prev_pct) - float(curr_pct)
    return round(max(0.0, drop / elapsed_min), 2)


def build_trip_route_config(
    trip: dict[str, Any],
) -> tuple[list[tuple[float, float]] | None, float | None, bool]:
    """Return (waypoints, off_route_threshold_m, skip_corridor_check) for a trip."""
    mode = str(trip.get("mode") or "two_wheeler")
    cfg = MODE_CONFIG.get(mode, MODE_CONFIG["two_wheeler"])
    demo_off_route = trip.get("demo_off_route_m")
    base_threshold = float(demo_off_route) if demo_off_route is not None else float(cfg["off_route_m"])

    if trip.get("demo_preset"):
        return (CORRIDOR_WAYPOINTS, base_threshold, False)

    s_lat = trip.get("start_lat")
    s_lon = trip.get("start_lon")
    d_lat = trip.get("dest_lat")
    d_lon = trip.get("dest_lon")

    if s_lat is not None and s_lon is not None and d_lat is not None and d_lon is not None:
        s_lat_f, s_lon_f = float(s_lat), float(s_lon)
        d_lat_f, d_lon_f = float(d_lat), float(d_lon)
        total_dist_m = haversine_m(s_lat_f, s_lon_f, d_lat_f, d_lon_f)
        if demo_off_route is not None:
            dynamic_threshold = base_threshold
        else:
            # Allow realistic road curvature (20% of trip length, capped at 3 km) on custom routes.
            dynamic_threshold = max(base_threshold, min(3000.0, total_dist_m * 0.20))
        return ([(s_lat_f, s_lon_f), (d_lat_f, d_lon_f)], round(dynamic_threshold, 1), False)

    # Custom trip without destination coordinates: skip corridor check to avoid false alarms.
    return (None, base_threshold, True)


def classify_heartbeat(
    *,
    mode: str = "two_wheeler",
    lat: float,
    lon: float,
    speed_kmh: float,
    visibility_m: float,
    is_post_dusk: bool,
    battery_pct: float,
    silent_escalation: bool = False,
    off_route_threshold_m: float | None = None,
    route_waypoints: list[tuple[float, float]] | None = None,
    skip_corridor_check: bool = False,
) -> tuple[str, str, str, float]:
    """Classify a heartbeat into (status, callback_event, reason, deviation_m)."""
    cfg = MODE_CONFIG.get(mode, MODE_CONFIG["two_wheeler"])
    deviation_m = 0.0 if skip_corridor_check else corridor_deviation_m(lat, lon, waypoints=route_waypoints)
    max_deviation = float(off_route_threshold_m or cfg["off_route_m"])
    is_off_route = (not skip_corridor_check) and (deviation_m > max_deviation)
    is_dense_fog = visibility_m < 200.0

    if silent_escalation:
        return (
            "ESCALATED",
            "SILENT_ESCALATION",
            "Traveler triggered 3-second silent escalation",
            deviation_m,
        )

    if is_post_dusk and battery_pct < 15.0:
        return (
            "LOW_BATTERY_ALERT",
            "LOW_BATTERY",
            f"Post-dusk battery dropped to {int(round(battery_pct))}% (<15%)",
            deviation_m,
        )

    if is_off_route and (is_dense_fog or speed_kmh <= cfg["stop_speed_kmh"]):
        return (
            "CHECK_IN_ARMED",
            "HEARTBEAT",
            f"Off-route by {int(round(deviation_m))}m in low visibility ({int(round(visibility_m))}m)",
            deviation_m,
        )

    if is_dense_fog and not is_off_route and speed_kmh <= cfg["fog_crawl_max_kmh"]:
        return (
            "FOG_DELAY",
            "HEARTBEAT",
            f"Slow on-route travel ({speed_kmh:.1f} km/h) in {int(round(visibility_m))}m fog",
            deviation_m,
        )

    return ("ACTIVE", "HEARTBEAT", "On route", deviation_m)
