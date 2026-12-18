"""Safe shelter lookup via Geoapify Places API with local JSON fallback."""

from __future__ import annotations

import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

IST = timezone(timedelta(hours=5, minutes=30))
EMERGENCY_PHONE_BY_CATEGORY = {
    "police": "112",
    "hospital": "108",
    "fire_station": "101",
}

GEOAPIFY_PLACES_URL = "https://api.geoapify.com/v2/places"
DEFAULT_CATEGORIES = (
    "service.police,healthcare.hospital,healthcare.pharmacy,service.vehicle.fuel,"
    "commercial.convenience,commercial.supermarket,catering.restaurant,catering.cafe,"
    "accommodation.hotel,public_transport,service.fire_station"
)
FALLBACK_DATA_PATH = Path(__file__).resolve().parent / "data" / "shelters_ropar_patiala.json"


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in meters between two WGS84 coordinates."""
    radius_m = 6371000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    return 2.0 * radius_m * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def build_google_maps_walking_url(lat: float, lon: float) -> str:
    """Build a keyless Google Maps walking directions deep link."""
    return (
        f"https://www.google.com/maps/dir/?api=1"
        f"&destination={lat:.6f},{lon:.6f}&travelmode=walking"
    )


def _normalize_category(raw_categories: list[str] | str | None) -> str:
    if isinstance(raw_categories, str):
        joined = raw_categories.lower()
    elif isinstance(raw_categories, list):
        joined = " ".join(str(c).lower() for c in raw_categories)
    else:
        return "safe_haven"

    if "police" in joined or "fire_station" in joined:
        return "police" if "police" in joined else "fire_station"
    if "pharmacy" in joined:
        return "pharmacy"
    if "health" in joined or "hospital" in joined:
        return "hospital"
    if "fuel" in joined:
        return "fuel"
    if "hotel" in joined or "accommodation" in joined:
        return "hotel"
    if "commercial" in joined or "supermarket" in joined or "convenience" in joined:
        return "shop"
    if "catering" in joined or "restaurant" in joined or "cafe" in joined:
        return "cafe"
    if "public_transport" in joined or "transit" in joined or "bus" in joined or "rail" in joined or "train" in joined:
        return "transit"
    return "safe_haven"


def _load_fallback_shelters() -> list[dict[str, Any]]:
    with FALLBACK_DATA_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _resolve_hours_label(category: str, raw_hours: str) -> tuple[str, bool]:
    hours = raw_hours.strip()
    if hours:
        return (hours, hours == "24/7")
    if category in {"police", "hospital", "fire_station"}:
        return ("24/7 Emergency", True)
    if category in {"fuel", "transit"}:
        return ("Likely 24/7", True)
    hour_ist = datetime.now(IST).hour
    if 7 <= hour_ist < 22:
        return ("Open daytime (confirm on Maps)", False)
    return ("Late-night hours unverified", False)


def _format_shelter(
    item_id: str,
    name: str,
    category: str,
    address: str,
    lat: float,
    lon: float,
    origin_lat: float,
    origin_lon: float,
    source: str,
    phone: str = "",
    opening_hours: str = "",
) -> dict[str, Any]:
    dist_m = round(haversine_m(origin_lat, origin_lon, lat, lon))
    hours_label, is_24_7 = _resolve_hours_label(category, opening_hours)
    emergency_phone = EMERGENCY_PHONE_BY_CATEGORY.get(category, "")
    return {
        "id": item_id,
        "name": name,
        "category": category,
        "address": address,
        "phone": phone,
        "emergency_phone": emergency_phone,
        "opening_hours": hours_label,
        "is_24_7": is_24_7,
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "distance_m": dist_m,
        "distance_km": round(dist_m / 1000.0, 2),
        "maps_url": build_google_maps_walking_url(lat, lon),
        "source": source,
    }


def _query_geoapify(
    lat: float,
    lon: float,
    api_key: str,
    radius_m: int = 3000,
    limit: int = 10,
    timeout: float = 4.0,
) -> list[dict[str, Any]]:
    # Geoapify requires longitude FIRST in both filter=circle and bias=proximity.
    params = urllib.parse.urlencode(
        {
            "categories": DEFAULT_CATEGORIES,
            "filter": f"circle:{lon},{lat},{radius_m}",
            "bias": f"proximity:{lon},{lat}",
            "limit": limit,
            "apiKey": api_key,
        }
    )
    url = f"{GEOAPIFY_PLACES_URL}?{params}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    features = payload.get("features") or []
    results: list[dict[str, Any]] = []
    for idx, feat in enumerate(features):
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        place_lon, place_lat = float(coords[0]), float(coords[1])
        name = props.get("name") or props.get("address_line1") or "24/7 Safe Haven"
        address = (
            props.get("formatted")
            or props.get("address_line2")
            or f"{place_lat:.4f}, {place_lon:.4f}"
        )
        category = _normalize_category(props.get("categories"))
        place_id = str(props.get("place_id") or f"geoapify-{idx}")
        contact = props.get("contact") or {}
        raw_ds = (props.get("datasource") or {}).get("raw") or {}
        phone = str(
            contact.get("phone")
            or contact.get("mobile")
            or raw_ds.get("phone")
            or raw_ds.get("contact:phone")
            or raw_ds.get("contact:mobile")
            or raw_ds.get("mobile")
            or ""
        ).strip()
        opening_hours = str(props.get("opening_hours") or raw_ds.get("opening_hours") or "").strip()
        results.append(
            _format_shelter(
                item_id=place_id,
                name=name,
                category=category,
                address=address,
                lat=place_lat,
                lon=place_lon,
                origin_lat=lat,
                origin_lon=lon,
                source="geoapify",
                phone=phone,
                opening_hours=opening_hours,
            )
        )
    return results


def find_nearest_shelters(
    lat: float,
    lon: float,
    limit: int = 5,
    radius_m: int = 1000,
    timeout: float = 4.0,
) -> list[dict[str, Any]]:
    """Return top `limit` nearest shelters within 1 km first, falling back to 2.5 km or local JSON."""
    api_key = os.environ.get("GEOAPIFY_API_KEY", "").strip()
    shelters: list[dict[str, Any]] = []

    if api_key:
        for search_radius in (radius_m, max(radius_m, 2500)):
            try:
                shelters = _query_geoapify(
                    lat=lat,
                    lon=lon,
                    api_key=api_key,
                    radius_m=search_radius,
                    limit=15,
                    timeout=timeout,
                )
                if shelters:
                    break
            except (urllib.error.URLError, TimeoutError, ValueError, KeyError, OSError):
                shelters = []
                break

    if not shelters:
        fallback_items = _load_fallback_shelters()
        shelters = [
            _format_shelter(
                item_id=str(item["id"]),
                name=str(item["name"]),
                category=str(item.get("category", "safe_haven")),
                address=str(item.get("address", "")),
                lat=float(item["lat"]),
                lon=float(item["lon"]),
                origin_lat=lat,
                origin_lon=lon,
                source="offline_fallback",
                phone=str(item.get("phone", "")),
                opening_hours="24/7" if item.get("open_24_7") else "",
            )
            for item in fallback_items
        ]

    # Prioritize 24/7 & emergency-verified places late at night, then sort by distance
    is_night = datetime.now(IST).hour >= 21 or datetime.now(IST).hour < 6
    if is_night:
        shelters.sort(key=lambda s: (0 if s.get("is_24_7") else 1, s["distance_m"]))
    else:
        shelters.sort(key=lambda s: s["distance_m"])
    return shelters[:limit]
